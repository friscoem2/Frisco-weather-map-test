/*
 * level2.js — main-thread controller for the LEVEL II radar mode.
 * Decoding and rasterising happen in level2-worker.js; this file manages the map image,
 * the radar panel controls, auto-update, and the cursor readout.
 * Split view can show it on both maps. They share one downloaded volume and differ only by product.
 */
(function () {
  'use strict';

  const AW = window.AW;
  const AWX = window.AWX;
  const U = AWX && AWX.util;
  const R = window.Level2Render;
  if (!AW || !AW.map || !U || !R) return;

  const MOMENTS = ['REF', 'VEL', 'RHO', 'ZDR'];
  const MAX_PIXELS = 3200000;

  let worker = null;
  let reqSeq = 0;
  const pending = new Map();
  const active = () => Object.values(views).some(v => v.on);
  let site = null;
  let meta = null;
  let loadedKey = null;
  let gen = 0;
  let busyGen = -1;
  let pinned = null;                    // { site, key } while a past storm is being replayed.
  let lastSampleAt = 0;
  let sampleBusy = false;
  let statusText = '', statusKind = '';

  const storeKey = id => id === 'right' ? 'l2.moment.right' : 'l2.moment';
  function makeView(id, fallback) {
    const saved = U.store.get(storeKey(id), fallback);
    const v = { id, map: null, on: false, moment: MOMENTS.includes(saved) ? saved : fallback, canvas: null, overlay: null, inFlight: false, dirty: false, timer: null, readout: null };
    v.onMove = () => { clearTimeout(v.timer); v.timer = setTimeout(() => requestRender(v), 90); };
    v.onHover = e => hover(e.latlng);
    v.onLeave = hideReadouts;
    v.onTap = e => tap(v, e);
    return v;
  }
  const views = { left: makeView('left', 'REF'), right: makeView('right', 'VEL') };
  const shown = () => Object.values(views).filter(v => v.on);
  // The Radar panel is shared: it always describes the map it is changing.
  const panelView = () => views[AW.radarPanes?.control?.() === 'right' ? 'right' : 'left'];

  const $ = id => document.getElementById(id);

  function setStatus(text, kind) { statusText = text; statusKind = kind; U.setStatus($('l2-status'), text, kind); }

  function setProgress(pct, text) {
    const wrap = $('l2-progress');
    const bar = $('l2-progress-bar');
    if (wrap) wrap.classList.add('active');
    if (bar) bar.style.width = Math.max(2, Math.min(100, pct)) + '%';
    if (text) setStatus(text, 'busy');
  }
  function hideProgress() {
    const wrap = $('l2-progress');
    if (wrap) wrap.classList.remove('active');
  }

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker('./js/wx/level2-worker.js');
    worker.onmessage = e => handleMessage(e.data || {});
    worker.onerror = e => {
      setStatus('Level II worker failed: ' + (e.message || 'unknown error'), 'err');
      hideProgress();
    };
    worker.postMessage({ type: 'config', proxyBase: U.proxyBase() });
    return worker;
  }

  function call(type, payload) {
    const id = ++reqSeq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ensureWorker().postMessage(Object.assign({ type, id }, payload || {}));
    });
  }

  function handleMessage(msg) {
    if (msg.type === 'progress') {
      const total = msg.total || 0;
      const mb = (msg.bytes / 1048576).toFixed(1);
      const pct = total ? Math.min(95, (msg.bytes / Math.max(total * 0.45, 1)) * 100) : Math.min(90, msg.records * 7);
      setProgress(pct, 'Streaming volume · ' + mb + ' MB · ' + msg.records + ' records · tilt ' + (msg.maxElev || 1));
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.type === 'error') p.reject(new Error(msg.message));
    else if (msg.type === 'aborted') { const e = new Error('aborted'); e.name = 'AbortError'; p.reject(e); }
    else p.resolve(msg);
  }

  function stationLabel() {
    const el = $('l2-site');
    if (!el) return;
    el.textContent = site ? (site.name + ' · ' + (site.label || 'NEXRAD')) : 'No station selected';
  }

  function drawLegend() {
    const prod = R.PRODUCTS[panelView().moment];
    const name = $('l2-product-name');
    if (name) name.textContent = prod.label.toUpperCase();
    // radar-guide.js draws the threshold scale and the reading guide for this product.
    document.dispatchEvent(new CustomEvent('aw:radar-product'));
  }

  function syncMomentButtons() {
    document.querySelectorAll('#l2-moment-row [data-val]').forEach(b => b.classList.toggle('on', b.getAttribute('data-val') === panelView().moment));
  }

  function removeOverlay(v) {
    if (!v.overlay) return;
    try { v.map.removeLayer(v.overlay); } catch (e) { /* ignore */ }
    v.overlay = null;
  }

  function viewportRequest(map) {
    const size = map.getSize();
    const zoom = map.getZoom();
    const pb = map.getPixelBounds();
    const padX = size.x * 0.2, padY = size.y * 0.2;
    const nw = map.unproject([pb.min.x - padX, pb.min.y - padY], zoom);
    const se = map.unproject([pb.max.x + padX, pb.max.y + padY], zoom);
    const w = size.x + padX * 2, h = size.y + padY * 2;
    let scale = Math.min(2, window.devicePixelRatio || 1);
    if (w * h * scale * scale > MAX_PIXELS) scale = Math.sqrt(MAX_PIXELS / (w * h));
    return {
      width: Math.max(1, Math.round(w * scale)),
      height: Math.max(1, Math.round(h * scale)),
      bounds: {
        north: Math.min(85, nw.lat), south: Math.max(-85, se.lat),
        west: nw.lng, east: se.lng
      }
    };
  }

  function requestRender(v) {
    if (!v.on || !meta) return;
    if (v.inFlight) { v.dirty = true; return; }
    v.inFlight = true;
    const myGen = gen, moment = v.moment;
    call('render', Object.assign({ moment }, viewportRequest(v.map)))
      .then(msg => { if (v.on && myGen === gen && moment === v.moment) paint(v, msg); })
      .catch(err => { if (err.name !== 'AbortError') console.warn('Level II render failed', err); })
      .finally(() => {
        v.inFlight = false;
        if (v.dirty) { v.dirty = false; requestRender(v); }
      });
  }

  function paint(v, msg) {
    if (!v.canvas) {
      v.canvas = document.createElement('canvas');
      v.canvas.className = 'l2-canvas';
    }
    v.canvas.width = msg.width;
    v.canvas.height = msg.height;
    const ctx = v.canvas.getContext('2d');
    ctx.putImageData(new ImageData(new Uint8ClampedArray(msg.buffer), msg.width, msg.height), 0, 0);
    const bounds = L.latLngBounds([msg.bounds.south, msg.bounds.west], [msg.bounds.north, msg.bounds.east]);
    if (!v.overlay) {
      v.overlay = new AWX.CanvasOverlay(v.canvas, bounds, { pane: 'l2Pane', opacity: 0.92, interactive: false });
      v.overlay.addTo(v.map);
    } else {
      v.overlay.setBounds(bounds);
    }
    if (msg.missing && v === panelView()) setStatus(R.PRODUCTS[v.moment].label + ' is not in this volume.', 'err');
  }

  function formatSample(s, moment) {
    if (!s) return null;
    const dist = (s.rangeKm * 0.621371).toFixed(1) + ' mi · ' + Math.round(s.az) + '°';
    if (s.value == null) return (s.flag ? s.flag.toUpperCase() : 'NO DATA') + ' · ' + dist;
    const prod = R.PRODUCTS[moment];
    const v = s.value.toFixed(prod.decimals);
    let extra = '';
    if (moment === 'VEL') extra = s.value < 0 ? ' INBOUND' : ' OUTBOUND';
    return v + ' ' + prod.unit + extra + ' · ' + dist;
  }

  function showReadout(v, text, latlng) {
    if (!v.readout) {
      v.readout = document.createElement('div');
      v.readout.className = 'l2-readout';
      document.body.appendChild(v.readout);
    }
    const box = v.map.getContainer().getBoundingClientRect(), point = v.map.latLngToContainerPoint(latlng);
    v.readout.textContent = text;
    v.readout.classList.add('show');
    // Stay inside this map, so the value never reads as if it belongs to the other one.
    v.readout.style.left = Math.max(box.left + 4, Math.min(box.left + point.x + 14, box.right - v.readout.offsetWidth - 4)) + 'px';
    v.readout.style.top = Math.min(box.top + point.y + 14, box.bottom - v.readout.offsetHeight - 4) + 'px';
  }
  function hideReadouts() {
    Object.values(views).forEach(v => v.readout?.classList.remove('show'));
  }

  // With Level II on both maps, hovering one also reads the same spot on the other.
  function hover(latlng) {
    // A tap sends a mouse move too, which left a value stuck on touchscreens. They read values by tapping.
    if (!meta || sampleBusy || window.matchMedia('(pointer: coarse)').matches) return;
    const now = performance.now();
    if (now - lastSampleAt < 80) return;
    lastSampleAt = now;
    sampleBusy = true;
    Promise.all(shown().map(v => {
      const moment = v.moment;
      return call('sample', { moment, lat: latlng.lat, lng: latlng.lng })
        .then(msg => { const t = formatSample(msg.sample, moment); if (t && v.on) showReadout(v, t, latlng); });
    })).catch(() => {}).finally(() => { sampleBusy = false; });
  }

  function tap(v, e) {
    if (!meta) return;
    const target = e.originalEvent && e.originalEvent.target;
    if (target && target.closest && target.closest('.leaflet-interactive, .leaflet-marker-icon')) return;
    if (!window.matchMedia('(pointer: coarse)').matches) return;
    const moment = v.moment;
    call('sample', { moment, lat: e.latlng.lat, lng: e.latlng.lng }).then(msg => {
      const t = formatSample(msg.sample, moment);
      if (t && v.on) L.popup({ className: 'l2-popup' }).setLatLng(e.latlng).setContent(U.esc(t)).openOn(v.map);
    }).catch(() => {});
  }

  function bindMap(v, method) {
    v.map[method]('moveend zoomend resize', v.onMove);
    v.map[method]('mousemove', v.onHover);
    // Leaflet's own mouseout is not sent when the pointer leaves over a canvas layer.
    v.map.getContainer()[method === 'on' ? 'addEventListener' : 'removeEventListener']('mouseleave', v.onLeave);
    v.map[method]('click', v.onTap);
  }

  function updateMetaStatus() {
    if (!meta) return;
    const moment = panelView().moment;
    const m = meta.moments[moment] || meta.moments.REF;
    const t = meta.volumeTime;
    const parts = [
      (meta.icao || (site && site.name) || 'RADAR'),
      meta.vcp ? 'VCP ' + meta.vcp : null,
      m ? m.elevAngle.toFixed(1) + '°' : null,
      U.fmtTime(t) + ' (' + U.ago(t) + ')'
    ].filter(Boolean);
    const mb = (meta.bytes / 1048576).toFixed(1);
    const tot = meta.totalBytes ? ' of ' + (meta.totalBytes / 1048576).toFixed(1) + ' MB' : ' MB';
    setStatus(parts.join(' · ') + ' · read ' + mb + tot, 'ok');
    const rt = $('radar-time');
    if (rt) rt.textContent = U.fmtTime(t) + ' · LEVEL II';
    const rf = $('radar-frames');
    if (rf) rf.textContent = (meta.icao || '') + ' ' + (R.PRODUCTS[moment].label || '').toUpperCase();
  }

  async function checkLatest(force) {
    if (!active() || !site) return;
    const myGen = ++gen;
    busyGen = myGen;
    const name = site.name;
    if (!loadedKey) setProgress(2, 'Finding newest ' + name + ' Level II volume…');
    try {
      const res = pinned?.site === name ? { key: pinned.key } : await call('latest', { site: name });
      if (!active() || myGen !== gen) return;
      if (!res.key) {
        hideProgress();
        setStatus('No Level II volumes found for ' + name + ' in the last day.', 'err');
        return;
      }
      if (res.key === loadedKey && !force) {
        hideProgress();
        updateMetaStatus();
        return;
      }
      setProgress(4, 'Streaming ' + res.key.split('/').pop() + '…');
      const shared = await AWX.stormScan?.exportVolume(res.key);
      if (!active() || myGen !== gen) return;
      const loaded = await (shared ? call('import', { volume: shared }) : call('load', { key: res.key }));
      if (!active() || myGen !== gen) return;
      meta = loaded.meta;
      loadedKey = res.key;
      hideProgress();
      updateMetaStatus();
      document.dispatchEvent(new CustomEvent('aw:radar-product'));
      shown().forEach(requestRender);
    } catch (err) {
      if (err.name === 'AbortError' || myGen !== gen) return;
      hideProgress();
      setStatus('Level II unavailable: ' + err.message, 'err');
    } finally {
      if (busyGen === myGen) busyGen = -1;
    }
  }

  function activate(station, id = 'left', map = AW.map) {
    const v = views[id];
    const stationName = station ? String(station.name || station.id || '').toUpperCase() : '';
    const sameStation = active() && site && site.name === stationName;
    if (v.on && sameStation) return;
    if (!v.on) {
      v.map = map;
      if (!map.getPane('l2Pane')) {
        const pane = map.createPane('l2Pane');
        pane.style.zIndex = '260'; pane.style.pointerEvents = 'none';
      }
      v.on = true;
      bindMap(v, 'on');
    }
    // The other map already has this station's volume, or is loading it.
    if (sameStation) { syncPanel(); requestRender(v); return; }
    site = station ? { id: station.id, name: stationName, label: station.label, tdwr: !!station.tdwr } : null;
    meta = null;
    loadedKey = null;
    Object.values(views).forEach(removeOverlay);
    syncPanel();
    if (!site || site.tdwr || !/^K[A-Z]{3}$/.test(site.name)) {
      setStatus('Level II covers WSR-88D sites (K***). Pick a NEXRAD station marker.', 'err');
      return;
    }
    checkLatest(true);
  }

  function deactivate(id = 'left') {
    const v = views[id];
    if (!v.on) return;
    v.on = false;
    bindMap(v, 'off');
    removeOverlay(v);
    hideReadouts();
    clearTimeout(v.timer);
    v.dirty = false;
    if (active()) return;
    gen++;
    hideProgress();
    if (worker) {
      worker.terminate();
      worker = null;
    }
    pending.forEach(p => { const e = new Error('aborted'); e.name = 'AbortError'; p.reject(e); });
    pending.clear();
    meta = null;
    loadedKey = null;
    site = null;
  }

  function refresh(force) {
    if (!active() || busyGen !== -1) return;
    checkLatest(!!force);
  }

  /** Redraw the panel's controls for the map it is now changing. */
  function syncPanel() {
    stationLabel();
    syncMomentButtons();
    drawLegend();
    if (meta) updateMetaStatus();
    else U.setStatus($('l2-status'), statusText, statusKind);
  }

  function setMoment(m, id = panelView().id) {
    if (!MOMENTS.includes(m)) return;
    const v = views[id];
    v.moment = m;
    U.store.set(storeKey(id), m);
    syncMomentButtons();
    drawLegend();
    hideReadouts();
    if (meta) {
      updateMetaStatus();
      requestRender(v);
    }
  }

  // Controls
  document.querySelectorAll('#l2-moment-row [data-val]').forEach(btn => {
    btn.addEventListener('click', () => setMoment(btn.getAttribute('data-val')));
  });
  $('l2-reload')?.addEventListener('click', () => { if (active()) { busyGen = -1; checkLatest(!loadedKey); } });
  syncMomentButtons();

  /** Hand the decoded volume to the storm scanner so the same file isn't downloaded twice. */
  async function exportVolume(key) {
    if (!worker || loadedKey !== key) return null;
    try { return (await call('export', { key })).volume; } catch (err) { return null; }
  }
  /** Hold one archived volume for a site in place of the newest one. Pass null to go back to live. */
  function pin(next) {
    pinned = next;
    loadedKey = null;
    if (active()) { busyGen = -1; checkLatest(true); }
  }

  AWX.level2 = { exportVolume, pin, activate, deactivate, refresh, setMoment, syncPanel, getMoment: id => (id ? views[id] : panelView()).moment, getTime: () => meta?.volumeTime ?? null, isActive: active };
})();
