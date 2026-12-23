/* Storm tracker: mark one storm in each loaded radar frame, then project a cone and arrival times.
   The math lives in storm-math.js. This file owns the panel, the taps and the map drawing. */
(function () {
  'use strict';
  const AW = window.AW, L = window.L, M = window.AWStormMath;
  const player = document.getElementById('k-player');
  if (!AW?.map || !AW.radarLoop || !L || !M || !player) return;
  const map = AW.map, loop = AW.radarLoop;

  const MIN_SPAN_MS = 20 * 60000;       // Shorter loops give a poor heading, so load wider spacing.
  const SAME_FRAME_MS = 60000;
  const STALE_MS = 20 * 60000;
  const TAP_SLOP_PX = 12;               // A finger rarely lifts exactly where it landed.
  const RELOAD_DELAY_MS = 900;
  const DOUBLE_TAP_MS = 250;

  const marks = [];                     // {ms, lat, lng}, in the order they were placed
  let line = null;                      // [{lat,lng},{lat,lng}]
  let lineDraft = null;                 // null, or the points tapped so far while drawing
  let coneMinutes = 60;
  let tracking = false;
  let status = 'idle';                  // idle, loading, ready, error
  let loadToken = 0, reloadTimer = 0, wantedMs = null, cityLayerSeen = null;
  let track = null, arrivals = [];

  // ── Panel ──────────────────────────────────────────────────────────────────
  const root = document.createElement('section');
  root.id = 'storm-tracker';
  root.setAttribute('aria-label', 'Storm tracker');
  root.innerHTML = `
    <div class="st-panel" id="st-panel" hidden>
      <div class="st-head"><p class="st-prompt" id="st-prompt" role="status"></p><button type="button" id="st-done">Done</button></div>
      <div class="st-step" id="st-step">
        <button type="button" id="st-prev" aria-label="Previous frame"><svg class="k-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button>
        <div class="st-frame"><span id="st-frame"></span><div class="k-dots" id="st-dots" aria-hidden="true"></div></div>
        <button type="button" id="st-next" aria-label="Next frame"><svg class="k-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button>
      </div>
      <button type="button" class="st-retry" id="st-retry" hidden>Try again</button>
    </div>
    <div class="st-result" id="st-result" hidden>
      <div class="st-top"><div class="st-motion" id="st-motion"></div>
        <select class="st-cone" id="st-cone" aria-label="Cone length">
          <option value="30">30 min cone</option><option value="60" selected>1 hour cone</option><option value="90">90 min cone</option><option value="120">2 hour cone</option>
        </select></div>
      <div class="st-arrivals" id="st-arrivals"></div>
      <p class="st-note" id="st-note"></p>
      <button type="button" class="st-more" id="st-more" aria-expanded="false" aria-label="Track details"><svg class="k-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 15 7-7 7 7"/></svg></button>
    </div>
    <div class="st-actions" id="st-edit-actions" hidden>
      <button type="button" id="st-undo">Undo</button>
      <button type="button" id="st-line">Draw line</button>
      <button type="button" id="st-reset">Clear</button>
    </div>
    <div class="st-actions" id="st-view-actions" hidden>
      <button type="button" id="st-edit">Edit</button>
      <button type="button" id="st-fit">Zoom to fit</button>
      <button type="button" id="st-clear">Clear</button>
    </div>
    <button type="button" class="st-open" id="st-open" aria-label="Track a storm"><svg class="k-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="18" r="2"/><path d="M8 16 20 9M8 16 15 4M20 9 15 4"/></svg><span>Track<b> a storm</b></span><svg class="k-icon st-go" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button>`;
  player.prepend(root);
  const $ = id => document.getElementById(id);
  const setText = (id, value) => { const node = $(id); if (node.textContent !== value) node.textContent = value; };
  const esc = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ── Formatting ─────────────────────────────────────────────────────────────
  const clock = ms => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' });
  const clockRange = (a, b) => {
    const from = clock(a), to = clock(b);
    return (from.slice(-2) === to.slice(-2) ? from.slice(0, -3) : from) + '–' + to;
  };
  const span = minutes => minutes < 60 ? Math.round(minutes) + ' min' : Math.floor(minutes / 60) + ' h ' + Math.round(minutes % 60) + ' min';
  const relative = ms => {
    const minutes = (ms - Date.now()) / 60000;
    return Math.abs(minutes) < 0.5 ? 'now' : minutes > 0 ? 'in ' + span(minutes) : span(-minutes) + ' ago';
  };
  const miles = value => value < 10 ? value.toFixed(1) + ' mi' : Math.round(value) + ' mi';

  // ── Frames ─────────────────────────────────────────────────────────────────
  const markFor = ms => marks.find(mark => Math.abs(mark.ms - ms) <= SAME_FRAME_MS);
  const currentFrame = () => loop.ready() ? loop.frames()[loop.index()] : null;

  function showFrame(index) {
    const frames = loop.frames();
    if (!frames.length) return;
    const next = Math.max(0, Math.min(frames.length - 1, index));
    wantedMs = frames[next].ms;
    loop.show(next);
    render();
  }
  function firstUnmarked() {
    const frames = loop.frames(), index = frames.findIndex(frame => !markFor(frame.ms));
    return index < 0 ? frames.length - 1 : index;
  }
  async function load() {
    clearTimeout(reloadTimer);
    if (!tracking) return;
    if (!loop.available()) { finish(); return; }
    const token = ++loadToken, type = AW.getRadarType();
    status = 'loading'; render();
    const ok = await loop.load(wantedMs ?? undefined);
    if (token !== loadToken || !tracking) return;
    if (!ok && AW.getRadarType() !== type) { queueLoad(); return; }
    status = ok ? 'ready' : 'error';
    if (ok && wantedMs === null) showFrame(firstUnmarked()); else render();
  }
  // Radar images belong to one view, so moving the map drops them. Marks are positions and stay.
  function queueLoad() {
    loadToken++; status = 'loading'; render();
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(load, RELOAD_DELAY_MS);
  }

  function open() {
    if (tracking) return;
    if (document.body.classList.contains('hydro-inspect')) $('hydro-inspect-btn')?.click();
    tracking = true; wantedMs = null; lineDraft = null;
    document.body.classList.add('storm-tracking');
    map.closePopup();
    map.doubleClickZoom.disable();
    setDragSlop(TAP_SLOP_PX);
    const frames = loop.ready() ? loop.frames() : [];
    if (frames.length > 1 && frames[frames.length - 1].ms - frames[0].ms >= MIN_SPAN_MS) {
      status = 'ready'; showFrame(firstUnmarked());
    } else load();
    $('st-done').focus({ preventScroll: true });
  }
  function finish() {
    if (!tracking) return;
    const wasLoading = status === 'loading';
    tracking = false; status = 'idle'; lineDraft = null; loadToken++;
    clearTimeout(reloadTimer);
    document.body.classList.remove('storm-tracking');
    map.doubleClickZoom.enable();
    setDragSlop(3);
    if (wasLoading && loop.available()) loop.stop();
    render();
    ($('st-open').hidden ? $('st-edit') : $('st-open')).focus({ preventScroll: true });
  }
  function setDragSlop(pixels) {
    const draggable = map.dragging?._draggable;
    if (draggable) draggable.options.clickTolerance = pixels;
  }

  // ── Taps ───────────────────────────────────────────────────────────────────
  let press = null, lastTap = 0;
  const box = map.getContainer();
  box.addEventListener('pointerdown', event => { press = { x: event.clientX, y: event.clientY }; }, true);
  // Capture phase: a tap on a station or siren under the storm marks the storm instead of opening a popup.
  box.addEventListener('click', event => {
    if (!tracking || event.target.closest?.('.leaflet-control, .st-handle')) return;
    event.stopPropagation(); event.preventDefault();
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP_PX) return;
    // The frame advances after a tap, so a double tap would mark the next frame in the wrong place.
    if (event.timeStamp - lastTap < DOUBLE_TAP_MS) return;
    lastTap = event.timeStamp;
    const point = map.mouseEventToLatLng(event);
    if (lineDraft) placeLinePoint(point); else placeMark(point);
  }, true);

  function placeMark(point) {
    const frame = status === 'ready' ? currentFrame() : null;
    if (!frame) return;
    const previous = markFor(frame.ms);
    if (previous) marks.splice(marks.indexOf(previous), 1);
    marks.push({ ms: frame.ms, lat: point.lat, lng: point.lng });
    recalculate();
    const index = loop.index();
    if (index < loop.frames().length - 1) showFrame(index + 1); else render();
  }
  function placeLinePoint(point) {
    lineDraft.push({ lat: point.lat, lng: point.lng });
    if (lineDraft.length === 2) { line = lineDraft; lineDraft = null; recalculate(); }
    render();
  }
  function undo() {
    if (lineDraft) { if (!lineDraft.pop()) lineDraft = null; render(); return; }
    const removed = marks.pop();
    if (!removed) return;
    recalculate();
    const index = loop.ready() ? loop.frames().findIndex(frame => Math.abs(frame.ms - removed.ms) <= SAME_FRAME_MS) : -1;
    if (index >= 0) showFrame(index); else render();
  }
  function clearAll() {
    marks.length = 0; line = null; lineDraft = null;
    recalculate(); render();
  }

  // ── Results ────────────────────────────────────────────────────────────────
  function cityTarget() {
    const layer = AW.getCityLimitLayer();
    cityLayerSeen = layer;
    if (!layer?.toGeoJSON) return null;
    const data = layer.toGeoJSON(), rings = [];
    for (const feature of data.features || [data]) {
      const g = feature.geometry;
      const polygons = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
      polygons.forEach(polygon => polygon.forEach(ring => rings.push(ring.map(([lng, lat]) => ({ lat, lng })))));
    }
    return rings.length ? { type: 'area', rings } : null;
  }
  function recalculate() {
    track = M.fitTrack(marks);
    arrivals = [];
    if (!track?.steady) return;
    if (line) arrivals.push({ name: 'Your line', kind: 'line', ...M.arrival(track, { type: 'line', points: line }) });
    const city = cityTarget();
    if (city) arrivals.push({ name: (AW.getCityContext()?.city || 'City') + ' city limits', kind: 'city', ...M.arrival(track, city) });
  }
  const at = minutes => track.last.ms + minutes * 60000;

  // Each card reads: what is timed, the answer, and two short supporting facts on the right.
  function describe(item) {
    const pass = item.closest && ['Passes ' + miles(item.closest.miles) + ' to the ' + item.closest.side, 'at ' + clock(at(item.closest.t))];
    switch (item.status) {
      case 'hit': return [clock(at(item.eta)), relative(at(item.eta)), item.late === null ? 'likely after ' + clock(at(item.early)) : 'likely ' + clockRange(at(item.early), at(item.late))];
      case 'edge': return [...pass, 'cone reaches it ' + clock(at(item.early))];
      case 'miss': return [...pass, 'outside the cone'];
      case 'away': return ['Moving away', '', ''];
      case 'inside': return ['Already inside', '', ''];
      case 'far': return ['Over 3 hours away', '', ''];
      default: return ['—', '', ''];
    }
  }
  function note() {
    if (!track) return '';
    if (!track.steady) return 'No reliable heading. Check that every mark is on the same storm.';
    if (track.mph > 90) return 'Unusually fast. Check that every mark is on the same storm.';
    if (track.scatter > 1.5) return 'The marks don’t line up, so the cone is wider. Check each one.';
    if (track.count < 3 || track.spanMin < 10) return 'Mark 3 or more frames for a narrower cone.';
    if (tracking) return '';
    if (Date.now() - track.last.ms > STALE_MS) return 'Newest mark is ' + span((Date.now() - track.last.ms) / 60000) + ' old. Edit to add a newer one.';
    return 'Estimate only. NWS warnings take priority.';
  }

  // Phones show the result on one line. Tapping it opens the likely range, cone length and actions.
  function expand(open) {
    root.classList.toggle('open', open);
    $('st-more').setAttribute('aria-expanded', String(open));
  }

  function render() {
    const frames = loop.ready() ? loop.frames() : [], index = loop.index();
    const hasTrack = !!track, started = marks.length > 0 || !!line;
    $('st-panel').hidden = !tracking;
    $('st-edit-actions').hidden = !tracking;
    // Marking needs recent frames on the main map, which Level II and Forecast don't have.
    $('st-open').hidden = tracking || started || !loop.available();
    $('st-edit').disabled = !loop.available();
    $('st-view-actions').hidden = tracking || !started;
    $('st-result').hidden = !hasTrack && (tracking || !started);
    $('st-cone').hidden = !track?.steady;
    if (tracking || !started) expand(false);
    player.classList.toggle('has-track', started);
    document.body.classList.toggle('storm-tracked', started);
    $('st-retry').hidden = status !== 'error';
    $('st-step').hidden = status !== 'ready';
    if (tracking) {
      const all = frames.length > 0 && frames.every(frame => markFor(frame.ms));
      setText('st-prompt', lineDraft ? (lineDraft.length ? 'Tap where the line ends.' : 'Tap where the line starts.')
        : status === 'loading' ? 'Loading radar frames…'
        : status === 'error' ? 'Radar frames didn’t load.' + (marks.length ? ' Your marks are kept.' : '')
        : all ? 'Every frame is marked. Tap again to move this frame’s mark.'
        : marks.length ? 'Tap the same spot on the storm in this frame.'
        : 'Tap the storm’s leading edge. Use the same spot in every frame.');
      if (frames.length) {
        setText('st-frame', 'Frame ' + (index + 1) + ' of ' + frames.length + ' · ' + clock(frames[index].ms));
        $('st-dots').innerHTML = frames.map((frame, i) => '<i class="' + (markFor(frame.ms) ? 'marked' : '') + (i === index ? ' now' : '') + '"></i>').join('');
        $('st-prev').disabled = index === 0;
        $('st-next').disabled = index === frames.length - 1;
      }
      $('st-undo').disabled = !marks.length && !lineDraft;
      $('st-reset').disabled = !marks.length && !line;
      setText('st-line', lineDraft ? 'Cancel line' : line ? 'Remove line' : 'Draw line');
    }
    if (hasTrack) {
      const marked = track.count + ' marks, ' + Math.round(track.spanMin) + ' min';
      $('st-motion').innerHTML = track.steady
        ? arrow(track.heading) + '<div><strong>' + track.compass + ' at ' + Math.round(track.mph) + ' mph</strong><small>' + Math.round(track.heading) + '° · ' + marked + '</small></div>'
        : '<div><strong>Nearly stationary</strong><small>' + marked + '</small></div>';
      $('st-arrivals').innerHTML = arrivals.map(item => {
        const [big, when, range] = describe(item);
        return '<div class="st-arrival ' + item.kind + '"><div><span>' + esc(item.name) + '</span><small>' + esc(range) + '</small></div><div><strong>' + esc(big) + '</strong><small>' + esc(when) + '</small></div></div>';
      }).join('');
    } else if (started) {
      $('st-motion').innerHTML = marks.length
        ? '<div><strong>1 mark placed</strong><small>Mark another frame to see its path</small></div>'
        : '<div><strong>Line placed</strong><small>Mark a storm to time its arrival</small></div>';
      $('st-arrivals').innerHTML = '';
    }
    setText('st-note', note());
    $('st-note').hidden = !$('st-note').textContent;
    draw();
  }

  // ── Map drawing ────────────────────────────────────────────────────────────
  // Own panes keep the cone above radar images, which reorder themselves on every frame.
  const surfaces = new Map();
  function surface(target) {
    if (!surfaces.has(target)) {
      const cone = target.createPane('stormConePane'), label = target.createPane('stormLabelPane');
      cone.style.zIndex = 590; label.style.zIndex = 645;
      cone.style.pointerEvents = 'none'; label.style.pointerEvents = 'none';
      surfaces.set(target, { group: L.layerGroup().addTo(target), renderer: L.svg({ pane: 'stormConePane', padding: 0.5 }) });
    }
    return surfaces.get(target);
  }
  function draw() {
    const compare = AW.getCompareMap();
    surface(map);
    if (compare) surface(compare);
    surfaces.forEach(({ group, renderer }, target) => {
      group.clearLayers();
      if (target === map || target === compare) drawOn(target, group, renderer, target === map);
    });
  }
  const FONTS = { tick: '500 12px system-ui, sans-serif', heading: '600 13px system-ui, sans-serif', eta: '750 15px system-ui, sans-serif' };
  const ruler = document.createElement('canvas').getContext('2d');
  const arrow = degrees => '<svg viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(' + degrees.toFixed(0) + 'deg)"><path d="M12 2 19 21 12 17 5 21Z"/></svg>';

  function drawOn(target, group, renderer, editable) {
    const base = { renderer, pane: 'stormConePane', interactive: false, lineCap: 'round', lineJoin: 'round' };
    // Every stroke gets a dark casing so it reads over radar colors and either basemap.
    const stroke = (points, options, casing = 3) => {
      L.polyline(points, { ...base, color: '#07101c', opacity: 0.75, weight: options.weight + casing, className: 'st-casing' }).addTo(group);
      L.polyline(points, { ...base, ...options }).addTo(group);
    };
    // Labels are placed in screen space, most important first, and never on top of each other.
    const pixel = point => target.latLngToLayerPoint(point);
    const taken = [];
    const reserve = (center, w, h) => taken.push({ x: center.x, y: center.y, w, h });
    const label = (kind, text, spots, { icon = '', className = '' } = {}) => {
      ruler.font = FONTS[kind];
      const w = Math.ceil(ruler.measureText(text).width) + (kind === 'tick' ? 12 : 18) + (icon ? 19 : 0), h = kind === 'eta' ? 28 : 22;
      for (const { from, toward, gap } of spots) {
        const reach = gap + Math.abs(toward.x) * w / 2 + Math.abs(toward.y) * h / 2;
        const center = L.point(from.x + toward.x * reach, from.y + toward.y * reach);
        if (taken.some(box => Math.abs(box.x - center.x) < (box.w + w) / 2 + 2 && Math.abs(box.y - center.y) < (box.h + h) / 2 + 2)) continue;
        reserve(center, w, h);
        L.marker(target.layerPointToLatLng(center), {
          pane: 'stormLabelPane', interactive: false, keyboard: false,
          icon: L.divIcon({ className: 'st-label', iconSize: [0, 0], html: '<div class="st-chip ' + kind + ' ' + className + '">' + icon + esc(text) + '</div>' })
        }).addTo(group);
        return;
      }
    };
    // Both edges of the cone at time t: `low` is nearer the bottom of the screen.
    const edges = t => {
      const cut = M.crossLine(track, t), center = pixel(cut.center);
      const sides = [cut.left, cut.right].map(edge => {
        const from = pixel(edge), length = Math.max(1, Math.hypot(from.x - center.x, from.y - center.y));
        return { from, toward: { x: (from.x - center.x) / length, y: (from.y - center.y) / length } };
      }).sort((p, q) => p.from.y - q.from.y);
      return { high: sides[0], low: sides[1] };
    };
    marks.forEach(mark => reserve(pixel(mark), 16, 16));
    (line || lineDraft || []).forEach(end => reserve(pixel(end), 20, 20));

    if (track?.steady) {
      const outline = M.conePolygon(track, coneMinutes);
      L.polygon(outline, { ...base, stroke: false, fillColor: '#8395ad', fillOpacity: 0.28 }).addTo(group);
      stroke([...outline, outline[0]], { color: '#ffffff', weight: 2 });
      const reach = Math.max(coneMinutes, ...arrivals.filter(item => item.status === 'hit').map(item => item.eta));
      stroke([track.last, M.positionAt(track, reach)], { color: '#ffffff', weight: 2, dashArray: '2 7' }, 2);
      const step = coneMinutes === 30 ? 10 : coneMinutes === 60 ? 15 : 30;
      arrivals.filter(item => item.status === 'hit').forEach(item => {
        const { high, low } = edges(item.eta);
        L.circleMarker(item.point, { ...base, radius: 6, color: '#07101c', weight: 2, fillColor: item.kind === 'line' ? '#9ae4c1' : '#7fe0ff', fillOpacity: 1 }).addTo(group);
        label('eta', clock(at(item.eta)), [6, 38, 70].flatMap(gap => [{ ...high, gap }, { ...low, gap }]), { className: item.kind });
      });
      const end = pixel(M.positionAt(track, coneMinutes)), start = pixel(track.last), length = Math.max(1, Math.hypot(end.x - start.x, end.y - start.y));
      const toward = { x: (end.x - start.x) / length, y: (end.y - start.y) / length };
      const cap = Math.hypot(edges(coneMinutes).low.from.x - end.x, edges(coneMinutes).low.from.y - end.y);
      // A phone shows the heading in the panel, where it is always in view.
      if (target.getSize().x >= 600) label('heading', track.compass + ' ' + Math.round(track.mph) + ' mph', [{ from: end, toward, gap: cap + 6 }, { from: end, toward, gap: cap + 40 }], { icon: arrow(track.heading) });
      for (let t = step; t <= coneMinutes; t += step) {
        const cut = M.crossLine(track, t);
        if (t < coneMinutes) stroke([cut.left, cut.right], { color: '#ffffff', weight: 1.5, opacity: 0.9 }, 2);
      }
      // The far end matters most when there is no room for every time.
      for (let t = coneMinutes; t >= step; t -= step) label('tick', clock(at(t)), [{ ...edges(t).low, gap: 5 }]);
    }

    const ends = line || lineDraft || [];
    if (ends.length === 2) stroke(ends, { color: '#9ae4c1', weight: 4 }, 4);
    ends.forEach((end, i) => {
      const handle = L.marker(end, {
        pane: 'stormLabelPane', draggable: editable && !!line, interactive: editable && !!line, keyboard: false,
        icon: L.divIcon({ className: 'st-handle', iconSize: [36, 36], iconAnchor: [18, 18], html: '<i></i>' })
      }).addTo(group);
      if (editable && line) handle.on('dragend', () => {
        const point = handle.getLatLng();
        line = line.map((old, j) => j === i ? { lat: point.lat, lng: point.lng } : old);
        recalculate(); render();
      });
    });

    const ordered = [...marks].sort((a, b) => a.ms - b.ms);
    if (ordered.length > 1) stroke(ordered, { color: '#ffd166', weight: 2 }, 2);
    const shown = currentFrame();
    ordered.forEach(mark => {
      const now = shown && Math.abs(mark.ms - shown.ms) <= SAME_FRAME_MS;
      L.marker(mark, {
        pane: 'stormLabelPane', interactive: false, keyboard: false, zIndexOffset: now ? 100 : 0,
        icon: L.divIcon({ className: 'st-mark' + (now ? ' now' : ''), iconSize: [28, 28], iconAnchor: [14, 14], html: '<i></i>' })
      }).addTo(group);
    });
  }

  // ── Wiring ─────────────────────────────────────────────────────────────────
  $('st-open').addEventListener('click', open);
  $('st-edit').addEventListener('click', open);
  $('st-done').addEventListener('click', finish);
  $('st-retry').addEventListener('click', load);
  $('st-prev').addEventListener('click', () => showFrame(loop.index() - 1));
  $('st-next').addEventListener('click', () => showFrame(loop.index() + 1));
  $('st-undo').addEventListener('click', undo);
  $('st-clear').addEventListener('click', clearAll);
  $('st-reset').addEventListener('click', () => { clearAll(); if (status === 'ready') showFrame(0); });
  $('st-line').addEventListener('click', () => {
    if (lineDraft) lineDraft = null;
    else if (line) { line = null; recalculate(); }
    else lineDraft = [];
    render();
  });
  $('st-result').addEventListener('click', event => {
    if (tracking || !AW.isPhone?.() || event.target.closest('select')) return;
    expand(!root.classList.contains('open'));
  });
  $('st-cone').addEventListener('change', event => { coneMinutes = Number(event.target.value); render(); });
  $('st-fit').addEventListener('click', () => {
    const points = [...marks, ...(line || []), ...(track?.steady ? M.conePolygon(track, coneMinutes) : [])];
    if (!points.length) return;
    if (AW.isPhone?.()) expand(false);          // Show the map it just framed.
    // Keep the result clear of the player: beside it on a wide map, above it on a phone.
    const card = player.getBoundingClientRect(), area = box.getBoundingClientRect();
    const beside = card.right < area.width * 0.6;
    map.fitBounds(L.latLngBounds(points), {
      animate: false, maxZoom: 11,
      paddingTopLeft: [beside ? card.right + 24 : 24, 90],
      paddingBottomRight: [beside ? 180 : 76, beside || card.height > area.height * 0.6 ? 48 : card.height + 36]
    });
  });
  document.addEventListener('aw:radar-loop', () => {
    // The product changes just after the loop stops, so look once that has settled.
    setTimeout(() => {
      if (tracking && !loop.available()) { finish(); return; }
      if (tracking && status === 'ready' && !loop.ready()) queueLoad();
      else if (!tracking && marks.length) draw();
    }, 0);
  });
  document.addEventListener('aw:radar-product', () => { if (!tracking) render(); });
  map.on('movestart', () => { if (tracking) { loadToken++; clearTimeout(reloadTimer); status = 'loading'; } });
  map.on('zoomend', () => { if (marks.length || line) draw(); });
  map.on('moveend', () => { if (tracking && !loop.ready()) queueLoad(); });
  document.addEventListener('keydown', event => {
    if (tracking && event.key === 'Escape' && !document.body.classList.contains('k-sheet-open')) finish();
  });
  // Keep "in 12 min" honest, and pick up a new city boundary after a location change.
  setInterval(() => {
    if (document.hidden || !track) return;
    if (AW.getCityLimitLayer() !== cityLayerSeen) recalculate();
    if (!box.querySelector('.leaflet-drag-target')) render();
  }, 15000);
  render();
})();
