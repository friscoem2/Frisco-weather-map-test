/*
 * storm-scan.js
 * Checks each new Level II scan from the selected radar in a background worker, outlines possible hail, rotation and
 * tornado debris on the map, and raises a card with a button that zooms to the pattern and the data behind it.
 */
(function () {
  'use strict';
  const AW = window.AW, AWX = window.AWX, U = AWX?.util, M = window.AWStormScanModel, L = window.L;
  if (!AW?.map || !U || !M || !L) return;
  const map = AW.map, $ = id => document.getElementById(id), esc = U.esc;

  const CHECK_MS = 75000;                      // Asks only for the newest file name. The scan itself downloads when it changes.
  const STALE_MS = 20 * 60000;                 // Storms move about a mile a minute. Older outlines would mislead.
  const COLORS = { debris: '#ff4fc3', rotation: '#ff9d2e', hail: '#c9b6ff' };
  const EXAMPLE = ['KDMX20220305_231630', 'KDMX20220305_232324'];      // Winterset, Iowa EF4 with a second tornado to the south.

  let on = U.store.get('scan.on', false) === true, tracks = [], site = null, scanKey = null, scanTime = null, center = null;
  let gen = 0, busy = false, problem = '', replay = null, shownPopup = null;
  const dismissed = new Set();

  // ── Worker ─────────────────────────────────────────────────────────────────
  let worker = null, seq = 0;
  const pending = new Map();
  function call(type, payload, transfer) {
    if (!worker) {
      worker = new Worker('./js/wx/level2-worker.js');
      worker.onmessage = ({ data }) => {
        const wait = pending.get(data?.id);
        if (!wait || data.type === 'progress') return;
        pending.delete(data.id);
        if (data.type === 'error' || data.type === 'aborted') wait.reject(new Error(data.message || 'stopped')); else wait.resolve(data);
      };
      worker.onerror = event => { pending.forEach(wait => wait.reject(new Error(event.message || 'worker failed'))); pending.clear(); };
      worker.postMessage({ type: 'config', proxyBase: U.proxyBase() });
    }
    const id = ++seq;
    return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); worker.postMessage({ type, id, ...payload }, transfer || []); });
  }
  function closeWorker() {
    worker?.terminate(); worker = null;
    pending.forEach(wait => wait.reject(new Error('stopped'))); pending.clear();
  }

  // ── Scanning ───────────────────────────────────────────────────────────────
  const stationName = () => { const s = AW.getSelectedStation?.(), name = String(s?.name || '').toUpperCase(); return s && !s.tdwr && /^K[A-Z]{3}$/.test(name) ? name : null; };
  function clear() { gen++; busy = false; tracks = []; scanKey = scanTime = center = null; problem = ''; }

  async function analyze(key) {
    // The map may already have this file open. Borrow it rather than download it twice.
    const shared = await AWX.level2?.exportVolume?.(key);
    if (shared) await call('import', { volume: shared }, [...new Set(Object.values(shared.packed).flatMap(p => [p.data.buffer, p.az.buffer, p.azLut.buffer]))]);
    else await call('load', { key });
    return call('detect');
  }
  async function scan() {
    if (!on || replay || busy || document.hidden) return;
    const name = stationName();
    if (name !== site) { clear(); site = name; render(); }
    if (!site) return;
    const mine = gen; busy = true; renderStatus();
    try {
      const { key } = await call('latest', { site });
      if (mine !== gen) return;
      if (!key) throw new Error('no recent scans');
      if (key !== scanKey) {
        const found = await analyze(key);
        if (mine !== gen) return;
        tracks = M.update(tracks, found.detections, found.time); scanKey = key; scanTime = found.time; center = found.site;
      }
      problem = '';
    } catch (error) {
      if (mine !== gen) return;
      console.warn('Storm scan failed:', error); problem = error.message === 'no recent scans' ? 'No recent scans from the ' + site + ' radar.' : 'Couldn’t check the ' + site + ' radar. Trying again shortly.';
    } finally {
      if (mine === gen) { busy = false; render(); }
    }
  }
  function setOn(next) {
    on = next; U.store.set('scan.on', on);
    if (replay) { endReplay(); return; }
    clear(); site = null;
    if (on) scan(); else closeWorker();
    render();
  }

  // ── Past storms ────────────────────────────────────────────────────────────
  const filePath = name => [name.slice(4, 8), name.slice(8, 10), name.slice(10, 12), name.slice(0, 4), name + '_V06'].join('/');
  async function startReplay(names) {
    if (replay) return;
    const pane = AW.radarPanes, name = names[0].slice(0, 4);
    replay = { site: name, date: new Date(Date.UTC(+names[0].slice(4, 8), +names[0].slice(8, 10) - 1, +names[0].slice(10, 12), +names[0].slice(13, 15), +names[0].slice(15, 17))), loading: true,
      back: { station: AW.getSelectedStation()?.id, type: pane.type('left'), moment: AWX.level2?.getMoment('left'), center: map.getCenter(), zoom: map.getZoom() } };
    clear(); site = name; const mine = gen; render();
    try {
      for (const file of names) {
        const found = await analyze(filePath(file));
        if (mine !== gen) return;
        tracks = M.update(tracks, found.detections, found.time); scanKey = filePath(file); scanTime = found.time; center = found.site;
      }
      replay.loading = false;
      // Put the same scan on the map, so the outlines sit on the data that produced them.
      AWX.level2?.pin({ site: name, key: scanKey });
      pane.setType('level2', 'left');
      document.dispatchEvent(new CustomEvent('selectVelStation', { detail: name.toLowerCase() }));
      render();
      const top = current()[0];
      if (top) focus(top); else map.setView([center.lat, center.lon], 8, { animate: false });
    } catch (error) {
      if (mine !== gen) return;
      console.warn('Storm replay failed:', error); replay.loading = false; problem = 'The past scan didn’t load.'; render();
    }
  }
  function endReplay() {
    const { back } = replay;
    replay = null; clear(); site = null; closePopup();
    AWX.level2?.pin(null);
    if (back.moment) AWX.level2?.setMoment(back.moment, 'left');
    if (back.station) document.dispatchEvent(new CustomEvent('selectVelStation', { detail: back.station }));
    AW.radarPanes.setType(back.type, 'left');
    map.setView(back.center, back.zoom, { animate: false });
    if (on) scan(); else closeWorker();
    render();
  }

  // ── What to show ───────────────────────────────────────────────────────────
  const live = () => !!scanTime && (!!replay || Date.now() - scanTime < STALE_MS);
  function current() {
    if (!live()) return [];
    const city = AW.getCityContext?.();
    if (replay) return M.events(tracks, { lat: center.lat, lng: center.lon }, Infinity);
    return city ? M.events(tracks, city, AW.webapp?.getAlerts?.().radius || 150) : [];
  }
  const place = event => M.where(event, replay ? 'the ' + site + ' radar' : AW.getCityContext()?.city || 'your city');
  const clock = ms => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' });
  const day = date => date.toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'long', day: 'numeric', year: 'numeric' });

  const surfaces = new Map();
  function draw() {
    const targets = [map, AW.getCompareMap?.()].filter(Boolean), shown = live() ? tracks : [], events = new Set(current().map(event => event.id));
    surfaces.forEach(({ group }) => group.clearLayers());
    for (const target of targets) {
      if (!surfaces.has(target)) {
        const pane = target.createPane('scanPane'); pane.style.zIndex = 585;
        surfaces.set(target, { group: L.layerGroup().addTo(target), renderer: L.svg({ pane: 'scanPane', padding: 0.5 }) });
      }
      const { group, renderer } = surfaces.get(target), taken = [];
      for (const track of shown.slice().sort((a, b) => M.RANK[b.kind] - M.RANK[a.kind])) {
        const sure = events.has(track.id), color = COLORS[track.kind], base = { renderer, pane: 'scanPane', lineJoin: 'round' };
        // A dark edge keeps the outline readable over every radar color. Dashed means only one scan has shown it so far.
        L.polygon(track.polygon, { ...base, interactive: false, color: '#07101c', weight: sure ? 6 : 4, opacity: 0.8, fill: false }).addTo(group);
        const shape = L.polygon(track.polygon, { ...base, color, weight: sure ? 3 : 1.5, dashArray: sure ? null : '5 5', fillColor: color, fillOpacity: 0.07, bubblingMouseEvents: false }).addTo(group);
        shape.on('click', () => { if (!document.body.classList.contains('storm-tracking')) details(track, target); });
        if (!sure) continue;
        const top = track.polygon.reduce((a, b) => b.lat > a.lat ? b : a), at = target.latLngToLayerPoint(top);
        if (taken.some(p => Math.abs(p.x - at.x) < 72 && Math.abs(p.y - at.y) < 24)) continue;
        taken.push(at);
        L.marker(top, { pane: 'scanPane', interactive: false, keyboard: false, icon: L.divIcon({ className: 'st-label', iconSize: [0, 0], html: '<div class="scan-chip" style="--scan:' + color + '">' + M.describe(track).short + '</div>' }) }).addTo(group);
      }
    }
  }

  function closePopup() { if (shownPopup) { shownPopup.owner.closePopup(shownPopup); shownPopup = null; } }
  function details(track, target = map) {
    const text = M.describe(track), move = M.motion(track), node = document.createElement('div'), event = { ...track, ...current().find(item => item.id === track.id) };
    const seen = track.scans > 1 ? 'Seen in ' + track.scans + ' scans' : 'Seen in 1 scan so far';
    node.className = 'scan-popup'; node.style.setProperty('--scan', COLORS[track.kind]);
    node.innerHTML = '<strong>' + esc(text.title) + '</strong><p class="scan-facts">' + esc(text.facts) + '</p><p>' + esc(text.why) + '</p>' + (replay ? '' : '<p class="scan-act">' + esc(text.act) + '</p>') +
      '<div class="scan-views">' + text.views.map(([moment, label]) => '<button type="button" data-view="' + moment + '">' + label + '</button>').join('') + '</div>' +
      '<small>' + esc([seen, move && 'moving ' + move.toward + ' about ' + move.mph + ' mph'].filter(Boolean).join(', ')) + '. Where it was at ' + clock(track.time) + (replay ? ' on ' + day(replay.date) : '') + (event.miles != null ? ', ' + esc(place(event).replace(/^In/, 'in')) : '') + '. Automatic match on the ' + esc(site) + ' radar, not a warning.</small>';
    node.addEventListener('click', click => {
      const view = click.target.closest('[data-view]')?.dataset.view;
      if (!view) return;
      closePopup();
      AWX.level2?.setMoment(view, 'left'); AW.radarPanes.setType('level2', 'left');
      map.fitBounds(L.latLngBounds(track.polygon).pad(1.2), { animate: false, maxZoom: 12 });
    });
    closePopup();
    const top = track.polygon.reduce((a, b) => b.lat > a.lat ? b : a);
    shownPopup = L.popup({ maxWidth: 300, ...U.popupRoom(target) }).setLatLng(top).setContent(node); shownPopup.owner = target;
    shownPopup.on('remove', () => document.body.classList.remove('scan-open'));
    shownPopup.openOn(target); document.body.classList.add('scan-open');
  }
  function focus(event) {
    document.dispatchEvent(new CustomEvent('aw:focus-map'));
    map.fitBounds(L.latLngBounds(event.polygon).pad(1.5), { animate: false, maxZoom: 11 });
    details(event);
  }

  // ── Card and Layers entry ──────────────────────────────────────────────────
  const card = document.createElement('section');
  card.id = 'scan-card'; card.className = 'scan-card'; card.hidden = true; card.setAttribute('aria-label', 'Storm scan');
  card.innerHTML = '<div class="scan-text" role="status"><strong id="scan-title"></strong><small id="scan-where"></small></div><button type="button" id="scan-show">Show</button><button type="button" id="scan-close"><svg class="k-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button>';
  document.body.appendChild(card);
  const alertKey = event => event.id + event.kind;
  function renderCard() {
    const events = current(), waiting = replay ? events : events.filter(event => !dismissed.has(alertKey(event))), top = waiting[0];
    card.hidden = !top && !replay;
    document.body.classList.toggle('scan-alert', !card.hidden);
    if (card.hidden) return;
    const more = events.length - 1, extra = top && more > 0 ? ' · ' + more + ' more' : '';
    card.style.setProperty('--scan', top ? COLORS[top.kind] : '#8799ad');
    $('scan-title').textContent = top ? M.describe(top).title : problem || (replay.loading ? 'Loading a past storm…' : 'Nothing matched in this scan');
    $('scan-where').textContent = replay ? 'Example, not live · ' + day(replay.date) + extra : place(top) + ' · ' + clock(top.time) + extra;
    $('scan-show').hidden = !top; card.dataset.id = top?.id || '';
    $('scan-close').setAttribute('aria-label', replay ? 'Exit the example' : 'Dismiss');
  }
  $('scan-show').addEventListener('click', () => { const event = current().find(item => item.id === card.dataset.id); if (event) focus(event); });
  $('scan-close').addEventListener('click', () => {
    if (replay) { endReplay(); return; }
    current().forEach(event => dismissed.add(alertKey(event))); renderCard();
  });

  function renderStatus() {
    const events = current(), example = $('scan-example'), status = $('scan-status');
    if (example) example.textContent = replay ? 'Exit the example' : 'Try it on a past tornado';
    if (replay) { U.setStatus(status, replay.loading ? 'Loading a past storm…' : problem || 'Showing an example from ' + day(replay.date) + '. Live scanning is paused.', replay.loading ? 'busy' : ''); return; }
    if (!on) { U.setStatus(status, 'Off. Turn on to check each new radar scan.'); return; }
    if (!site) { U.setStatus(status, 'Pick a NEXRAD station on the map to scan.', 'err'); return; }
    if (problem) { U.setStatus(status, problem, 'err'); return; }
    if (!scanTime) { U.setStatus(status, 'Checking the ' + site + ' radar…', 'busy'); return; }
    if (!live()) { U.setStatus(status, 'The newest ' + site + ' scan is from ' + clock(scanTime) + '. Too old to outline storms.', 'err'); return; }
    U.setStatus(status, (events.length ? events.length + (events.length === 1 ? ' pattern' : ' patterns') + ' found' : 'Nothing found') + ' in the ' + clock(scanTime) + ' ' + site + ' scan.', 'ok');
  }
  function renderList() {
    const list = $('scan-list');
    if (!list) return;
    list.innerHTML = current().slice(0, 8).map(event => '<li><button type="button" class="wr-find" data-scan="' + event.id + '" style="--scan:' + COLORS[event.kind] + '"><strong>' + esc(M.describe(event).title) + '</strong><small>' + esc(place(event)) + ' · ' + esc(M.describe(event).facts) + '</small></button></li>').join('');
  }
  function render() {
    if (shownPopup && !tracks.length) closePopup();
    renderStatus(); renderList(); renderCard(); draw();
    $('btn-stormscan')?.classList.toggle('on', on);
    AWX.updateOverlayBadge?.();
  }

  $('btn-stormscan')?.addEventListener('click', () => setOn(!on));
  $('scan-example')?.addEventListener('click', () => { if (replay) endReplay(); else startReplay(EXAMPLE); });
  $('scan-list')?.addEventListener('click', event => { const id = event.target.closest('[data-scan]')?.dataset.scan, found = current().find(item => item.id === id); if (found) focus(found); });
  document.addEventListener('selectVelStation', () => setTimeout(() => { if (on && !replay && stationName() !== site) { gen++; busy = false; scan(); } }, 0));
  document.addEventListener('aw:radar-product', () => { const compare = AW.getCompareMap?.(); if (compare && !surfaces.has(compare) && tracks.length) draw(); });
  map.on('zoomend', () => { if (tracks.length) draw(); });
  U.onVisibilityChange(visible => { if (visible) { render(); scan(); } });
  setInterval(() => { if (!on || replay || document.hidden) return; scan(); if (!busy) render(); }, CHECK_MS);

  AWX.stormScan = {
    id: 'stormscan', isActive: () => on, refresh: scan,
    /** Hand the decoded file to the Level II view so it isn't downloaded twice. */
    exportVolume: async key => { if (!worker || busy || scanKey !== key) return null; try { return (await call('export', { key })).volume; } catch { return null; } },
    getState: () => ({ on, site, scanKey, scanTime, replay: !!replay, events: current().map(({ id, kind, scans, center: c, stats }) => ({ id, kind, scans, center: c, stats })), tracks: tracks.length })
  };
  AWX.registerOverlay(AWX.stormScan);
  render();
  // ?replay=KFWS20191021_020710,KFWS20191021_021306 replays any archived scans, oldest first.
  const asked = (new URLSearchParams(location.search).get('replay') || '').split(',').filter(name => /^K[A-Z]{3}\d{8}_\d{6}$/.test(name)).slice(0, 4);
  if (asked.length) startReplay(asked); else if (on) setTimeout(scan, 4000);      // Let the map load first.
})();
