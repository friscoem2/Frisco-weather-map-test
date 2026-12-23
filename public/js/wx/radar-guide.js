/* "How to read it" guides in the Radar panel, plus the threshold scales that replace the plain legends.
   Every picture is painted with the same color tables as the Level II map. */
(function () {
  'use strict';
  const AW = window.AW, G = window.AWRadarGuideModel, R = window.Level2Render;
  const body = document.querySelector('#hud-radar .hud-body');
  if (!AW?.map || !G || !R || !body) return;
  const $ = id => document.getElementById(id);
  const GUIDE_FOR = { reflectivity: 'REF', srbref: 'REF', composite: 'REF', velocity: 'VEL', echotops: 'ETOP' };
  const SHORT = { REF: 'REF', VEL: 'VEL', RHO: 'CC', ZDR: 'ZDR' };
  const esc = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ── Threshold scale ────────────────────────────────────────────────────────
  const shard = (x, y, turn, w = 9) => '<rect x="' + (x - w / 2) + '" y="' + (y - 1.5) + '" width="' + w + '" height="3" transform="rotate(' + turn + ' ' + x + ' ' + y + ')"/>';
  const drop = (x, y, rx, ry) => '<ellipse cx="' + x + '" cy="' + y + '" rx="' + rx + '" ry="' + ry + '"/>';
  const ice = (x, y, r) => '<circle class="ice" cx="' + x + '" cy="' + y + '" r="' + r + '"/>';
  const ICONS = {
    mist: drop(16, 8, 1.2, 1.2) + drop(28, 15, 1.2, 1.2) + drop(38, 7, 1.2, 1.2),
    rain: drop(12, 8, 2.8, 2.5) + drop(27, 15, 2.8, 2.5) + drop(41, 8, 2.8, 2.5),
    heavy: [[8, 7], [19, 15], [27, 6], [37, 15], [46, 7]].map(([x, y]) => drop(x, y, 4, 3.1)).join(''),
    hail: ice(12, 11, 5.5) + ice(27, 12, 7.5) + ice(42, 10, 5),
    toward: '<path class="line" d="M42 11H12m7-6-7 6 7 6"/>', calm: '<path class="line" d="M14 11h26" stroke-dasharray="3 5"/>', away: '<path class="line" d="M12 11h30m-7-6 7 6-7 6"/>',
    debris: shard(11, 9, 35, 11) + shard(26, 13, -50, 13) + shard(41, 8, 12, 10) + shard(34, 17, 70, 7) + shard(18, 17, -10, 6),
    bighail: ice(15, 11, 7.5) + ice(33, 11, 9),
    mix: ice(13, 9, 5.5) + drop(26, 15, 3.4, 2.7) + ice(37, 9, 5) + drop(46, 16, 3, 2.4),
    tumble: ice(14, 11, 6.5) + shard(31, 9, 40, 12) + shard(42, 15, -35, 9),
    flat: drop(14, 11, 7.5, 3.6) + drop(38, 11, 8.5, 3.9)
  };
  const icon = name => '<svg viewBox="0 0 54 22" aria-hidden="true">' + ICONS[name] + '</svg>';
  const css = rgb => 'rgb(' + rgb.map(Math.round).join(',') + ')';

  function scaleHtml(product) {
    const scale = G.SCALES[product], pct = v => (G.place(product, v) * 100).toFixed(2) + '%';
    const sign = v => product === 'VEL' && v > 0 ? '+' + v : product === 'RHO' ? v.toFixed(2) : String(v);
    return '<div class="rg-bar"><canvas data-scale="' + product + '"></canvas>' +
      scale.ticks.map(v => '<i style="left:' + pct(v) + '"></i>').join('') + '</div><div class="rg-ticks">' +
      scale.ticks.map((v, i) => '<span style="left:' + pct(v) + '">' + sign(v) + (i === scale.ticks.length - 1 && scale.unit ? ' ' + scale.unit : '') + '</span>').join('') +
      '</div><div class="rg-zones" style="grid-template-columns:' + scale.zones.map(([a, b]) => ((G.place(product, b) - G.place(product, a)) * 100).toFixed(2) + 'fr').join(' ') + '">' +
      scale.zones.map(([, , label, art]) => '<div class="rg-zone ' + art + '">' + icon(art) + '<span>' + label + '</span></div>').join('') + '</div>';
  }

  // Drawn as a picture, not a CSS gradient: browsers that force their own dark mode recolor
  // CSS but leave pictures alone, and these colors have to match the map.
  function paintScales(root) {
    root.querySelectorAll('canvas[data-scale]').forEach(canvas => {
      const product = canvas.dataset.scale, stops = R.PRODUCTS[product].stops;
      canvas.width = 1200; canvas.height = 1;
      const ctx = canvas.getContext('2d'), fill = ctx.createLinearGradient(0, 0, canvas.width, 0);
      for (let i = 0; i <= 80; i++) fill.addColorStop(i / 80, css(R.colorAt(stops, G.valueAt(product, i / 80))));
      ctx.fillStyle = fill; ctx.fillRect(0, 0, canvas.width, 1);
    });
  }

  // ── Pictures ───────────────────────────────────────────────────────────────
  // One canvas pixel per radar gate, enlarged without smoothing, so it looks like the map and costs little.
  function paint(canvas, view, stops, valueOf) {
    const step = view.step || 0.25, w = Math.round((view.x1 - view.x0) / step), h = Math.round((view.y1 - view.y0) / step);
    canvas.width = w; canvas.height = h;
    const image = new ImageData(w, h);
    for (let j = 0, o = 0; j < h; j++) for (let i = 0; i < w; i++, o += 4) {
      const value = valueOf(view.x0 + (i + 0.5) * step, view.y1 - (j + 0.5) * step);
      if (value === null) continue;
      const c = R.colorAt(stops, value);
      image.data[o] = c[0]; image.data[o + 1] = c[1]; image.data[o + 2] = c[2]; image.data[o + 3] = 255;
    }
    canvas.getContext('2d').putImageData(image, 0, 0);
  }
  const STORM = { x0: -10, x1: 27, y0: -6, y1: 15 };
  const toPct = (view, x, y) => [(x - view.x0) / (view.x1 - view.x0) * 100, (view.y1 - y) / (view.y1 - view.y0) * 100];
  /** Label chip with a leader line to the feature, and a ring around it when it is a spot. */
  function callouts(view, items) {
    const lines = [], chips = [];
    for (const { text, at, from, ring } of items) {
      const [x, y] = toPct(view, ...at), [cx, cy] = toPct(view, ...from);
      if (ring) {
        const rx = ring / (view.x1 - view.x0) * 100, ry = ring / (view.y1 - view.y0) * 100;
        lines.push('<ellipse cx="' + x + '" cy="' + y + '" rx="' + rx + '" ry="' + ry + '"/>');
      }
      const dx = cx - x, dy = cy - y, length = Math.hypot(dx, dy) || 1;
      const trim = ring ? 1 / Math.hypot(dx / length / (ring / (view.x1 - view.x0) * 100), dy / length / (ring / (view.y1 - view.y0) * 100)) : 0;
      if (length > trim) lines.push('<path d="M' + (x + dx / length * trim) + ' ' + (y + dy / length * trim) + 'L' + cx + ' ' + cy + '"/>');
      chips.push('<span class="rg-chip" style="left:' + cx + '%;top:' + cy + '%">' + text + '</span>');
    }
    const art = lines.join('');
    return '<svg class="rg-marks" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><g class="casing">' + art + '</g><g>' + art + '</g></svg>' + chips.join('');
  }
  const stormPicture = (product, label, items) => '<figure class="rg-picture" role="img" aria-label="' + esc(label) + '"><canvas data-storm="' + product + '"></canvas>' + callouts(STORM, items) + '</figure>';

  // Debris and hail side by side in all four products: the answer to "how sure can I be?"
  const PRINTS = {
    debris: { name: 'Tornado debris', center: G.TORNADO, REF: 'over 30 dBZ', VEL: 'tight green and red pair', RHO: 'under 0.80', ZDR: 'about 0 dB' },
    hail: { name: 'Hail over 2 inches', center: G.HAIL, REF: 'over 55 dBZ', VEL: 'not needed', RHO: 'under 0.90', ZDR: '0 dB or less' }
  };
  function prints(current) {
    const heads = Object.keys(SHORT).map(p => '<button type="button" data-go="' + p + '" class="' + (p === current ? 'on' : '') + '" aria-pressed="' + (p === current) + '">' + SHORT[p] + '</button>').join('');
    const rows = Object.entries(PRINTS).map(([key, print]) => '<h3>' + print.name + '</h3>' + Object.keys(SHORT).map(p =>
      '<div class="rg-print' + (p === current ? ' on' : '') + '"><canvas data-print="' + key + '" data-product="' + p + '"></canvas><small>' + print[p] + '</small></div>').join('')).join('');
    return '<div class="rg-prints">' + heads + rows + '</div>';
  }
  const steps = items => '<ol class="rg-steps">' + items.map(item => '<li>' + item + '</li>').join('') + '</ol>';
  const next = (product, text) => '<button type="button" class="rg-next" data-go="' + product + '"><span>' + text + '</span><svg class="k-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button>';
  const tiles = items => '<div class="rg-tiles">' + items.map(({ kind, title, text }) => '<div><canvas data-pattern="' + kind + '"></canvas><strong>' + title + '</strong><small>' + text + '</small></div>').join('') + '</div>';

  function place() {
    const radar = AW.getSelectedStation?.(), city = AW.getCityContext?.();
    if (!radar || !city || !Number.isFinite(radar.lat) || !Number.isFinite(city.lat)) return null;
    return { radar: String(radar.name || radar.id).toUpperCase(), city: city.city, ...G.lookAngle(radar, city) };
  }
  const feet = value => (Math.round(value / 100) * 100).toLocaleString('en-US');

  const GUIDES = {
    REF: () => ({
      what: 'How much energy bounces back. Bigger, denser or icier targets return more.',
      html: stormPicture('REF', 'Reflectivity of a tornadic storm with a hook, debris ball, hail core and rain', [
        { text: 'Hook: rotation', at: [-3.4, 3.6], from: [-5.2, 9.6] },
        { text: 'Debris ball', at: [0, 0], from: [4.2, -4], ring: 2 },
        { text: 'Hail core 60+', at: [6.6, 7.2], from: [7, 13], ring: 2.8 },
        { text: 'Rain', at: [19, 10.6], from: [20.5, 4] }]) +
        steps(['<b>Find the core.</b> Over 55 dBZ, hail is possible. Over 65, large hail is likely.',
          '<b>Look for a hook</b> on the back edge, usually the southwest side. Rain is being wrapped around rotation.',
          '<b>A small bright ball at the hook’s tip</b> can be debris. Reflectivity alone can’t tell it from hail or heavy rain.']) +
        next('VEL', 'See a hook? Check velocity at the same spot')
    }),
    VEL: () => {
      const here = place(), bearing = here ? Math.round(here.bearing / 15) * 15 % 360 : 45;
      const far = here && here.miles > 80;
      return {
        what: 'Wind speed toward the radar (green) or away from it (red). Wind blowing across the beam reads near zero.',
        html: '<h3>Rotation: green on the left, red on the right, as seen from the radar</h3>' +
          '<figure class="rg-picture rg-velocity" role="img" aria-label="Velocity couplet as seen from the radar"><canvas id="rg-spin"></canvas><div id="rg-spin-marks"></div></figure>' +
          '<label class="rg-slider"><span id="rg-spin-text"></span><input type="range" id="rg-bearing" min="0" max="345" step="15" value="' + bearing + '" aria-label="Direction of the storm from the radar"></label>' +
          (here ? '<p class="rg-here"><b>' + esc(here.radar) + ' to ' + esc(here.city) + ':</b> over the city, green should be on the <b>' + G.direction(here.bearing - 90) + '</b> side and red on the <b>' + G.direction(here.bearing + 90) + '</b> side. ' +
            'The lowest beam is about ' + feet(here.beamFeet) + ' feet up there, ' + Math.round(here.miles) + ' miles out' + (far ? '. That is too far to judge low-level rotation, so pick a closer radar.' : '.') + '</p>' : '') +
          '<h3>Same colors, different wind (radar is below each picture)</h3>' +
          tiles([{ kind: 'spin', title: 'Side by side', text: 'Rotation. Possible tornado.' }, { kind: 'spread', title: 'Green near, red far', text: 'Air spreading out. Downburst.' }, { kind: 'converge', title: 'Red near, green far', text: 'Air rushing together.' }]) +
          '<h3>How strong is it?</h3>' +
          '<div class="rg-sum"><span class="in">−44</span><i>and</i><span class="out">+52</span><i>add, then halve</i><b>48 kt</b></div>' +
          '<dl class="rg-levels"><div><dt>30 kt</dt><dd>Enough for a tornado warning when conditions favor one</dd></div><div><dt>50 kt</dt><dd>Strong tornado threat. With debris, 40 is enough.</dd></div><div><dt>70 kt</dt><dd>Extreme. With confirmed debris, possible tornado emergency.</dd></div></dl>' +
          '<p class="rg-note">The two peaks should touch or nearly touch, sit in 20 dBZ or more, and show up in more than one scan. These numbers weaken past about 80 miles.</p>' +
          next('RHO', 'Tight pair? Check CC at the same spot')
      };
    },
    RHO: () => ({
      what: 'How alike everything in the beam is. Rain matches itself and reads near 1. A jumble reads low.',
      html: stormPicture('RHO', 'Correlation coefficient of the same storm: rain near 0.99, big hail near 0.86, tornado debris near 0.55', [
        { text: 'Debris 0.55', at: [0, 0], from: [5.4, -4], ring: 2 },
        { text: 'Big hail 0.86', at: [6.6, 7.2], from: [7, 13], ring: 2.6 },
        { text: 'Rain 0.99', at: [18, 10.4], from: [20.5, 4] }]) +
        '<h3>Match the spot in all four. Tap one to switch.</h3>' + prints('RHO') + certainty('RHO')
    }),
    ZDR: () => ({
      what: 'The shape of what’s falling. Flat raindrops read high. Anything round or tumbling reads near zero.',
      html: stormPicture('ZDR', 'Differential reflectivity of the same storm: rain 1 to 3, big drops above 4, hail and debris near zero', [
        { text: 'Debris 0', at: [0, 0], from: [5, -4], ring: 2 },
        { text: 'Big hail 0 or less', at: [6.6, 7.2], from: [7, 13], ring: 2.6 },
        { text: 'Big drops 4+', at: [15.5, 5.8], from: [19.5, 1] },
        { text: 'Rain 1 to 3', at: [20, 11.4], from: [21.5, 14] }]) +
        '<p class="rg-note"><b>Look for a hole.</b> Hail and debris show as a gray or blue gap inside the green and yellow rain.</p>' +
        '<h3>Match the spot in all four. Tap one to switch.</h3>' + prints('ZDR') + certainty('ZDR')
    }),
    ETOP: () => ({
      what: 'The highest point where the storm still returns 18 dBZ, in thousands of feet. The cloud itself is a bit taller.',
      html: '<div class="rg-tops">' + topPicture('flat', 'Flat top', 'Even color. The updraft stops at the anvil.') + topPicture('overshoot', 'Overshooting top', 'Small bullseye, about 5,000 feet or more above the rest.') + '</div>' +
        steps(['<b>Find the storm’s flat top.</b> The wide, even color is the anvil, where rising air normally stops.',
          '<b>Look for a small spot of higher color.</b> The updraft was strong enough to punch through. Compare it with its own storm, since normal height changes by season.',
          '<b>Watch the next few scans.</b> Climbing means the updraft is strengthening. Falling means it is weakening.']) +
        '<p class="rg-note">An overshooting top means the updraft is strong enough for severe weather. It doesn’t show a tornado by itself, so check what’s under it.</p>' +
        next('VEL', 'Found one? Check velocity under it')
    })
  };

  function certainty(product) {
    const here = place();
    const small = product === 'RHO'
      ? '<b>Smaller hail,</b> around 1 inch, reads 0.93 to 0.97.'
      : '<b>Hail mixed with rain</b> can read above 1 dB, so ZDR alone can miss it.';
    return '<h3>How sure can I be?</h3><ul class="rg-steps plain"><li><b>No single number proves it.</b> Find the rotation first. Then CC and reflectivity have to match in that same spot, for more than one scan. ZDR near 0 adds confidence.</li>' +
      '<li><b>NWS forecasters start checking at CC under 0.90.</b> Inside tight rotation, under 0.80 is the usual sign of debris. Without rotation, it’s more likely birds, bugs, dust or very big hail.</li><li>' + small + '</li>' +
      '<li><b>No debris doesn’t mean no tornado.</b> It has to be lofted into the beam' + (here ? ', about ' + feet(here.beamFeet) + ' feet up over ' + esc(here.city) + ' from ' + esc(here.radar) : '') + '.</li></ul>';
  }
  function topPicture(kind, title, text) {
    const lines = [20, 30, 40, 50].map(k => '<i style="bottom:' + k / 62 * 100 + '%"><em>' + k + '</em></i>').join('');
    return '<div><strong>' + title + '</strong><figure class="rg-side" role="img" aria-label="' + title + ' seen from the side"><canvas data-side="' + kind + '"></canvas>' + lines + '<span class="rg-tag">Side view, kft</span></figure>' +
      '<figure class="rg-map" role="img" aria-label="' + title + ' on the echo tops map"><canvas data-top="' + kind + '"></canvas><span class="rg-tag">Map view</span></figure><small>' + text + '</small></div>';
  }

  // ── Rendering ──────────────────────────────────────────────────────────────
  const guide = document.createElement('section');
  guide.id = 'radar-guide'; guide.setAttribute('aria-label', 'How to read this radar product'); guide.hidden = true;
  body.appendChild(guide);
  const levelScale = $('l2-scale');
  const stopsFor = product => R.PRODUCTS[product].stops;

  function paintAll() {
    paintScales(guide);
    guide.querySelectorAll('canvas[data-storm]').forEach(c => paint(c, STORM, stopsFor(c.dataset.storm), (x, y) => G.sample(c.dataset.storm, x, y)));
    guide.querySelectorAll('canvas[data-print]').forEach(c => {
      const { x, y } = PRINTS[c.dataset.print].center, p = c.dataset.product;
      paint(c, { x0: x - 4, x1: x + 4, y0: y - 3, y1: y + 3 }, stopsFor(p), (a, b) => G.sample(p, a, b));
    });
    guide.querySelectorAll('canvas[data-pattern]').forEach(c => paint(c, { x0: -5.5, x1: 5.5, y0: -4, y1: 4 }, stopsFor('VEL'), (x, y) => G.pattern(c.dataset.pattern, x, y)));
    guide.querySelectorAll('canvas[data-top]').forEach(c => paint(c, { x0: -1.1, x1: 1.1, y0: -0.95, y1: 0.95, step: 0.035 }, G.ETOP_STOPS, (x, y) => G.echoTop(c.dataset.top, x, y)));
    guide.querySelectorAll('canvas[data-side]').forEach(paintSide);
    if ($('rg-spin')) spin();
  }
  /** The storm from the side: every height carries the color the map would use for that height. */
  function paintSide(canvas) {
    const w = 110, h = 93, tall = 62, kind = canvas.dataset.side;
    canvas.width = w; canvas.height = h;
    const image = new ImageData(w, h);
    for (let j = 0, o = 0; j < h; j++) for (let i = 0; i < w; i++, o += 4) {
      const x = (i + 0.5) / w * 2.2 - 1.1, height = (1 - (j + 0.5) / h) * tall;
      const top = G.echoTop(kind, x, 0);
      if (top === null || height > top) continue;
      // Narrow rain shaft below a spreading anvil.
      const reach = height < 30 ? 0.4 + 0.05 * Math.sin(height / 3) : 0.4 + 0.62 * Math.min(1, ((height - 30) / 12) ** 1.6);
      if (Math.abs(x + 0.12) > reach) continue;
      const c = R.colorAt(G.ETOP_STOPS, height);
      image.data[o] = c[0]; image.data[o + 1] = c[1]; image.data[o + 2] = c[2]; image.data[o + 3] = 255;
    }
    canvas.getContext('2d').putImageData(image, 0, 0);
  }
  function spin() {
    const bearing = Number($('rg-bearing').value), view = { x0: -11, x1: 11, y0: -6.5, y1: 6.5 }, rad = bearing * Math.PI / 180;
    paint($('rg-spin'), view, stopsFor('VEL'), (x, y) => G.sample('VEL', x, y, bearing));
    const out = [Math.sin(rad), Math.cos(rad)], reach = 1 / Math.hypot(out[0] / 9.6, out[1] / 5.4);
    const radar = [-out[0] * reach, -out[1] * reach], left = [-out[1], out[0]];
    const side = (sign, gap) => [left[0] * sign * gap * 1.25, left[1] * sign * gap * 0.95];
    const [rx, ry] = toPct(view, ...radar), [tx, ty] = toPct(view, -out[0] * 2.3, -out[1] * 2.3);
    const beam = '<path d="M' + rx + ' ' + ry + 'L' + tx + ' ' + ty + '" stroke-dasharray="5 5"/><ellipse cx="50" cy="50" rx="' + 2.3 / 22 * 100 + '" ry="' + 2.3 / 13 * 100 + '"/>';
    const chip = (point, text, kind) => { const [x, y] = toPct(view, ...point); return '<span class="rg-chip ' + kind + '" style="left:' + x + '%;top:' + y + '%">' + text + '</span>'; };
    $('rg-spin-marks').innerHTML = '<svg class="rg-marks" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><g class="casing">' + beam + '</g><g>' + beam + '</g></svg>' +
      chip(radar, 'Radar', 'radar') + chip(side(1, 4.6), 'Toward', 'in') + chip(side(-1, 4.6), 'Away', 'out');
    $('rg-spin-text').textContent = 'Storm is ' + G.direction(bearing) + ' of the radar. Slide to move it.';
  }

  let shown = '';
  const current = () => { const type = AW.radarPanes.type(); return type === 'level2' ? window.AWX?.level2?.getMoment?.() || 'REF' : GUIDE_FOR[type] || ''; };
  function render() {
    const product = current(), live = AW.radarPanes.type() !== 'level2', here = place();
    const key = [product, live, here?.radar, here?.city].join('|');
    if (levelScale && !live && levelScale.dataset.product !== product) { levelScale.dataset.product = product; levelScale.innerHTML = scaleHtml(product); paintScales(levelScale); }
    if (key === shown) return;
    shown = key;
    guide.hidden = !product;
    if (!product) { guide.innerHTML = ''; return; }
    const { what, html } = GUIDES[product]();
    guide.innerHTML = '<h2>How to read ' + { REF: 'reflectivity', VEL: 'velocity', RHO: 'CC', ZDR: 'ZDR', ETOP: 'echo tops' }[product] + '</h2><p class="rg-what">' + what + '</p>' +
      (live && product !== 'ETOP' ? '<div class="rg-scale">' + scaleHtml(product) + '</div>' : '') + html +
      '<p class="rg-source">Pictures are a simulated storm.' + (live && product !== 'ETOP' ? ' Live map shades can differ slightly.' : '') + ' Thresholds follow NWS training guides. Follow NWS warnings.</p>';
    paintAll();
  }
  guide.addEventListener('input', event => { if (event.target.id === 'rg-bearing') spin(); });
  guide.addEventListener('click', event => {
    const go = event.target.closest('[data-go]');
    if (!go || !window.AWX?.level2) return;
    window.AWX.level2.setMoment(go.dataset.go);
    if (AW.radarPanes.type() !== 'level2') AW.radarPanes.setType('level2');
    render();
    // Stay on the comparison when moving between CC and ZDR; otherwise start the new guide at its top.
    if (!go.closest('.rg-prints')) $('k-sheet-body')?.scrollTo?.({ top: 0 });
  });
  document.addEventListener('aw:radar-product', render);
  // City and station can change while the panel is closed, so check again whenever it opens.
  document.addEventListener('click', event => { if (event.target.closest?.('[data-k-open], .k-product')) render(); }, true);
  render();
  window.AWX.radarGuide = { render };
})();
