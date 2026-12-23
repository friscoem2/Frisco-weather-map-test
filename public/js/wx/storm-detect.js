/*
 * storm-detect.js
 * Looks for three patterns in the lowest tilt of one NEXRAD Level II scan and outlines the gates that show them:
 *   hail      very strong echo with near-zero ZDR and lowered CC
 *   rotation  a tight velocity couplet, measured as rotational velocity (Vrot)
 *   debris    low CC in strong echo at a velocity couplet, the tornado debris signature
 * Thresholds follow NWS Warning Decision Training Division guides (see README). These are patterns, not confirmed
 * hail or tornadoes. Runs in level2-worker.js and in the tests; no DOM.
 */
(function (root) {
  'use strict';
  const D2R = Math.PI / 180, R2D = 180 / Math.PI, EARTH_R = 6371008.8, KT = 1.943844;

  const RULES = {
    minKm: 10,                      // Ground clutter and side lobes crowd the first few miles.
    rotationMaxKm: 125,             // Past about 70 nautical miles the beam is too wide and high to judge low-level rotation.
    hailMaxKm: 150,
    rotation: { vrot: 30, strong: 40, shear: 0.007, minDbz: 20, maxWidthKm: 4 },
    // The 5 km around a couplet. Real ones sit in solid rain; terrain, birds and noise leave gaps, still gates and low CC.
    quality: { filled: 0.85, still: 0.25, dbz: 28, rain: 0.55 },
    debris: { cc: 0.80, dbz: 35, zdrLow: -1.5, zdr: 1.0, withinKm: 2.5, areaKm2: 0.75, vrot: 30 },
    hail: { dbz: 55, strong: 60, zdrLow: -1, zdrHigh: 1, zdrHighStrong: 2, ccLow: 0.80, ccHigh: 0.97, areaKm2: 4 }
  };

  // ── Polar helpers ─────────────────────────────────────────────────────────
  /** Decode one packed moment to floats out to maxKm. NaN where the radar has no value. */
  function field(packed, maxKm) {
    const ng = Math.min(packed.ng, Math.ceil((maxKm * 1000 - packed.first) / packed.interval)), n = packed.nRad;
    const out = new Float32Array(n * ng), table = new Float32Array(packed.wordSize === 16 ? 65536 : 256);
    for (let raw = 0; raw < table.length; raw++) table[raw] = raw < 2 ? NaN : (raw - packed.offset) / packed.scale;
    for (let i = 0; i < n; i++) for (let g = 0; g < ng; g++) out[i * ng + g] = table[packed.data[i * packed.ng + g]];
    return { v: out, n, ng, first: packed.first, interval: packed.interval, az: packed.az, azLut: packed.azLut, cosElev: Math.cos((packed.elevAngle || 0.5) * D2R) };
  }
  const radialAt = (f, az) => f.azLut[Math.min(3599, Math.max(0, (az * 10) | 0))];
  const gateAt = (f, slant) => Math.round((slant - f.first) / f.interval);
  /** Average along each radial. Dual-pol moments are noisy gate to gate. */
  function smoothRange(f, half) {
    const out = new Float32Array(f.v.length).fill(NaN);
    for (let i = 0; i < f.n; i++) for (let g = 0; g < f.ng; g++) {
      let sum = 0, count = 0;
      for (let k = Math.max(0, g - half); k <= Math.min(f.ng - 1, g + half); k++) { const v = f.v[i * f.ng + k]; if (v === v) { sum += v; count++; } }
      if (count > half) out[i * f.ng + g] = sum / count;
    }
    return { ...f, v: out };
  }
  /** Another moment resampled onto this field's radials and gates. */
  function onto(f, other) {
    const out = new Float32Array(f.n * f.ng).fill(NaN);
    for (let i = 0; i < f.n; i++) {
      const j = radialAt(other, f.az[i]);
      if (j < 0) continue;
      for (let g = 0; g < f.ng; g++) { const k = gateAt(other, f.first + g * f.interval); if (k >= 0 && k < other.ng) out[i * f.ng + g] = other.v[j * other.ng + k]; }
    }
    return out;
  }

  // ── Velocity ──────────────────────────────────────────────────────────────
  /**
   * Undo velocity folding. The radar reports speeds only up to its Nyquist velocity and wraps faster ones to the
   * other sign, which looks like rotation. Gates are grouped into regions of similar speed, then regions are joined
   * across their longest shared edges, shifting each by whole Nyquist intervals until the edge is smooth.
   */
  function dealias(f, nyquist) {
    const { v, n, ng } = f, size = v.length, out = Float32Array.from(v);
    if (!(nyquist > 5)) return out;
    const third = nyquist * 2 / 3, band = new Int8Array(size).fill(-1), label = new Int32Array(size).fill(-1), stack = [];
    for (let i = 0; i < size; i++) if (v[i] === v[i]) band[i] = Math.max(0, Math.min(2, Math.floor((v[i] + nyquist) / third)));
    let regions = 0;
    const count = [];
    for (let s = 0; s < size; s++) {
      if (band[s] < 0 || label[s] >= 0) continue;
      const b = band[s]; let members = 0;
      label[s] = regions; stack.push(s);
      while (stack.length) {
        const c = stack.pop(), g = c % ng, r = (c - g) / ng; members++;
        const near = [g ? c - 1 : -1, g < ng - 1 ? c + 1 : -1, (r ? r - 1 : n - 1) * ng + g, (r < n - 1 ? r + 1 : 0) * ng + g];
        for (const k of near) if (k >= 0 && band[k] === b && label[k] < 0) { label[k] = regions; stack.push(k); }
      }
      count.push(members); regions++;
    }
    // Shared edges: how many gate pairs touch, and the summed jump from the lower-numbered region to the higher.
    const edges = Array.from({ length: regions }, () => null);
    const touch = (a, b, jump) => {
      const [lo, hi, d] = a < b ? [a, b, jump] : [b, a, -jump];
      const m1 = edges[lo] ||= new Map(), m2 = edges[hi] ||= new Map();
      const e = m1.get(hi);
      if (e) { e[0]++; e[1] += d; } else { m1.set(hi, [1, d]); if (!m2.has(lo)) m2.set(lo, null); }
    };
    for (let i = 0; i < size; i++) {
      const a = label[i];
      if (a < 0) continue;
      const g = i % ng, r = (i - g) / ng;
      if (g < ng - 1 && label[i + 1] >= 0 && label[i + 1] !== a) touch(a, label[i + 1], v[i + 1] - v[i]);
      const k = (r < n - 1 ? r + 1 : 0) * ng + g;
      if (label[k] >= 0 && label[k] !== a) touch(a, label[k], v[k] - v[i]);
    }
    const list = [];
    for (let a = 0; a < regions; a++) edges[a]?.forEach((e, b) => { if (e && b > a) list.push([e[0], a, b]); });
    // Merge across the longest edges first. Edge totals change as regions join, so stale entries are requeued.
    const parent = Int32Array.from({ length: regions }, (_, i) => i), shift = new Int32Array(regions), heap = new Heap(list);
    const find = a => { let s = 0, x = a; while (parent[x] !== x) { s += shift[x]; x = parent[x]; } return [x, s]; };
    const between = (a, b) => { const lo = Math.min(a, b), hi = Math.max(a, b), e = edges[lo]?.get(hi); return e ? [e[0], a < b ? e[1] : -e[1]] : null; };
    const interval = 2 * nyquist;
    let top;
    while ((top = heap.pop())) {
      const [weight, a, b] = top;
      if (parent[a] !== a || parent[b] !== b) continue;
      const e = between(a, b);
      if (!e || e[0] !== weight) continue;
      const [big, small] = count[a] >= count[b] ? [a, b] : [b, a];
      const [pairs, jump] = between(big, small);
      const wraps = -Math.round(jump / pairs / interval);          // Intervals to add to the smaller region.
      parent[small] = big; shift[small] = wraps; count[big] += count[small];
      edges[big].delete(small);
      edges[small]?.forEach((_, other) => {
        if (other === big) return;
        const [p, j] = between(small, other), moved = j - wraps * interval * p;       // Jump from small to other, after the shift.
        const have = between(big, other), total = [p + (have ? have[0] : 0), moved + (have ? have[1] : 0)];
        const lo = Math.min(big, other), hi = Math.max(big, other);
        edges[lo].set(hi, [total[0], big < other ? total[1] : -total[1]]);
        if (!edges[hi].has(lo)) edges[hi].set(lo, null);
        edges[other].delete(small);
        heap.push([total[0], lo, hi]);
      });
      edges[small] = null;
    }
    for (let i = 0; i < size; i++) if (label[i] >= 0) { const [, s] = find(label[i]); if (s) out[i] += s * interval; }
    return out;
  }
  /** Largest weight first. */
  function Heap(items) {
    const h = items.slice();
    const up = i => { while (i) { const p = (i - 1) >> 1; if (h[p][0] >= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } };
    const down = i => { for (;;) { let m = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < h.length && h[c][0] > h[m][0]) m = c; if (m === i) break; [h[m], h[i]] = [h[i], h[m]]; i = m; } };
    for (let i = (h.length >> 1) - 1; i >= 0; i--) down(i);
    this.push = x => { h.push(x); up(h.length - 1); };
    this.pop = () => { if (!h.length) return null; const t = h[0], e = h.pop(); if (h.length) { h[0] = e; down(0); } return t; };
  }
  /** 3 by 3 median, which drops single bad gates without blurring a couplet. */
  function median3(f, v) {
    const out = new Float32Array(v.length).fill(NaN), w = [];
    for (let i = 0; i < f.n; i++) for (let g = 1; g < f.ng - 1; g++) {
      if (v[i * f.ng + g] !== v[i * f.ng + g]) continue;
      w.length = 0;
      for (let di = -1; di <= 1; di++) { const r = ((i + di + f.n) % f.n) * f.ng; for (let dg = -1; dg <= 1; dg++) { const x = v[r + g + dg]; if (x === x) w.push(x); } }
      if (w.length < 5) continue;
      w.sort((a, b) => a - b);
      out[i * f.ng + g] = w[w.length >> 1];
    }
    return out;
  }
  /** Azimuthal shear (per second): the least-squares slope of velocity across the beam. Positive is counterclockwise. */
  function azimuthalShear(f, v) {
    const out = new Float32Array(v.length).fill(NaN), step = 2 * Math.PI / f.n;
    for (let g = 2; g < f.ng - 2; g++) {
      const r = f.first + g * f.interval, arc = r * step, half = Math.max(1, Math.min(12, Math.round(1250 / arc)));
      for (let i = 0; i < f.n; i++) {
        if (v[i * f.ng + g] !== v[i * f.ng + g]) continue;
        let c = 0, sx = 0, sv = 0, sxx = 0, sxv = 0;
        for (let k = -half; k <= half; k++) {
          const row = ((i + k + f.n) % f.n) * f.ng + g;
          for (let d = -1; d <= 1; d++) { const x = v[row + d]; if (x === x) { c++; sx += k; sv += x; sxx += k * k; sxv += k * x; } }
        }
        const spread = c * sxx - sx * sx;
        if (c < (2 * half + 1) * 2 || !spread) continue;
        out[i * f.ng + g] = (c * sxv - sx * sv) / spread / arc;
      }
    }
    return out;
  }

  // ── Outlines ──────────────────────────────────────────────────────────────
  /** Latitude and longitude at a ground distance (m) and bearing from the radar. */
  function place(site, x, y) {
    const d = Math.hypot(x, y) / EARTH_R, b = Math.atan2(x, y), p = site.lat * D2R;
    const lat = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(b));
    const lon = site.lon * D2R + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(lat));
    return { lat: lat * R2D, lng: lon * R2D };
  }
  /** Marching squares over a softened mask, so outlines are smooth instead of stair-stepped. Returns the longest ring, in cells. */
  function outline(mask, w, h) {
    const soft = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const a = x + dx, b = y + dy; if (a >= 0 && b >= 0 && a < w && b < h) s += mask[b * w + a] * (2 - Math.abs(dx)) * (2 - Math.abs(dy)); }
      soft[y * w + x] = s / 16;
    }
    const iso = 0.45, next = new Map(), key = p => p[0].toFixed(3) + ',' + p[1].toFixed(3), at = (x, y) => soft[y * w + x];
    const cut = (x0, y0, x1, y1) => { const a = at(x0, y0), b = at(x1, y1), t = (iso - a) / (b - a); return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]; };
    for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
      const code = (at(x, y) >= iso) | (at(x + 1, y) >= iso) << 1 | (at(x + 1, y + 1) >= iso) << 2 | (at(x, y + 1) >= iso) << 3;
      if (!code || code === 15) continue;
      const T = () => cut(x, y, x + 1, y), R = () => cut(x + 1, y, x + 1, y + 1), B = () => cut(x, y + 1, x + 1, y + 1), Lf = () => cut(x, y, x, y + 1);
      const segments = { 1: [[Lf, T]], 2: [[T, R]], 3: [[Lf, R]], 4: [[R, B]], 5: [[Lf, T], [R, B]], 6: [[T, B]], 7: [[Lf, B]], 8: [[B, Lf]], 9: [[B, T]], 10: [[T, R], [B, Lf]], 11: [[B, R]], 12: [[R, Lf]], 13: [[R, T]], 14: [[T, Lf]] }[code];
      for (const [a, b] of segments) { const p = a(), q = b(); next.set(key(p), [p, q]); }
    }
    let best = [];
    while (next.size) {
      const ring = []; let [k, seg] = next.entries().next().value;
      while (seg) { next.delete(k); ring.push(seg[0]); k = key(seg[1]); seg = next.get(k); }
      if (ring.length > best.length) best = ring;
    }
    return best;
  }
  function simplify(points, tolerance) {
    if (points.length < 9) return points;
    const keep = new Uint8Array(points.length), stack = [[0, points.length - 1]]; keep[0] = keep[points.length - 1] = 1;
    while (stack.length) {
      const [a, b] = stack.pop(), [ax, ay] = points[a], dx = points[b][0] - ax, dy = points[b][1] - ay, len = Math.hypot(dx, dy) || 1;
      let far = 0, at = -1;
      for (let i = a + 1; i < b; i++) { const d = len > 1e-6 ? Math.abs(dy * (points[i][0] - ax) - dx * (points[i][1] - ay)) / len : Math.hypot(points[i][0] - ax, points[i][1] - ay); if (d > far) { far = d; at = i; } }
      if (far > tolerance) { keep[at] = 1; stack.push([a, at], [at, b]); }
    }
    return points.filter((_, i) => keep[i]);
  }
  /** Round the corners that simplifying leaves behind. */
  const round = ring => ring.length < 4 ? ring : ring.flatMap((p, i) => { const q = ring[(i + 1) % ring.length]; return [[p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25], [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75]]; });
  /** Square grid over a box (m, radar at 0,0). `test(slant, az)` says whether a cell belongs. */
  function raster(box, cell, cosElev, test) {
    const w = Math.ceil((box.x1 - box.x0) / cell) + 6, h = Math.ceil((box.y1 - box.y0) / cell) + 6, mask = new Uint8Array(w * h);
    const x0 = box.x0 - 3 * cell, y1 = box.y1 + 3 * cell;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const x = x0 + i * cell, y = y1 - j * cell; let az = Math.atan2(x, y) * R2D; if (az < 0) az += 360;
      if (test(Math.hypot(x, y) / cosElev, az)) mask[j * w + i] = 1;
    }
    return { mask, w, h, cell, toMeters: p => [x0 + p[0] * cell, y1 - p[1] * cell] };
  }
  function dilate({ mask, w, h, ...rest }, grow) {
    let from = mask;
    for (let pass = 0; pass < Math.abs(grow); pass++) {
      const to = new Uint8Array(from);
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x, around = from[i - 1] + from[i + 1] + from[i - w] + from[i + w];
        if (grow > 0 && !from[i] && around) to[i] = 1; else if (grow < 0 && from[i] && around < 4) to[i] = 0;
      }
      from = to;
    }
    return { mask: from, w, h, ...rest };
  }
  const toPolygon = (grid, site) => round(simplify(outline(grid.mask, grid.w, grid.h), 0.4)).map(p => place(site, ...grid.toMeters(p)));

  // ── Detection ─────────────────────────────────────────────────────────────
  function findRotation(vel, dbz, rules) {
    const { n, ng } = vel, unfolded = dealias(vel, vel.nyquist), v = median3(vel, unfolded), shear = azimuthalShear(vel, v), R = rules.rotation;
    const minGate = gateAt(vel, rules.minKm * 1000), range = g => vel.first + g * vel.interval, arcStep = 2 * Math.PI / n;
    const seen = new Uint8Array(shear.length), found = [];
    for (let s = 0; s < shear.length; s++) {
      if (seen[s] || !(shear[s] >= R.shear) || s % ng < minGate) continue;
      const members = [], stack = [s]; seen[s] = 1; let peak = s, strongEcho = 0;
      while (stack.length) {
        const c = stack.pop(), g = c % ng, r = (c - g) / ng; members.push(c);
        if (shear[c] > shear[peak]) peak = c;
        if (dbz[c] >= R.minDbz) strongEcho++;
        for (let di = -1; di <= 1; di++) for (let dg = -1; dg <= 1; dg++) {
          const k = ((r + di + n) % n) * ng + g + dg;
          if (g + dg >= minGate && g + dg < ng && !seen[k] && shear[k] >= R.shear) { seen[k] = 1; stack.push(k); }
        }
      }
      if (strongEcho < members.length * 0.5) continue;
      // Rotational velocity: half the difference between the fastest outbound and inbound sides of the couplet.
      const pg = peak % ng, pr = (peak - pg) / ng, arc = range(pg) * arcStep, reach = Math.max(2, Math.round(R.maxWidthKm * 500 / arc));
      let vrot = 0, width = 0, out = 0, inn = 0;
      for (let g = Math.max(minGate, pg - 3); g <= Math.min(ng - 1, pg + 3); g++) {
        let hi = -Infinity, lo = Infinity, hiAt = 0, loAt = 0;
        for (let k = -reach; k <= reach; k++) { const i = ((pr + k + n) % n) * ng + g, x = v[i]; if (x !== x || !(dbz[i] >= R.minDbz)) continue; if (k >= 0 && x > hi) { hi = x; hiAt = k; } if (k <= 0 && x < lo) { lo = x; loAt = k; } }
        const half = (hi - lo) / 2;
        if (half > vrot && half < 80) { vrot = half; width = (hiAt - loAt) * arc; out = hi; inn = lo; }
      }
      found.push({ peak, pr, pg, shear: shear[peak], vrot: vrot * KT, outKt: out * KT, inKt: inn * KT, widthKm: width / 1000, members, az: vel.az[pr], slant: range(pg) });
    }
    // One circulation often splits into neighboring pieces. Keep the strongest within 5 km.
    found.sort((a, b) => b.vrot - a.vrot);
    const kept = [];
    for (const f of found) {
      const x = f.slant * Math.sin(f.az * D2R), y = f.slant * Math.cos(f.az * D2R);
      if (kept.some(k => Math.hypot(k.x - x, k.y - y) < 5000)) continue;
      kept.push({ ...f, x, y });
    }
    return { found: kept, v, shear };
  }

  function detect({ packed, site, rules = RULES }) {
    const results = [], started = Date.now();
    if (!packed?.REF || !site) return { detections: results, ms: 0 };
    const ref = field(packed.REF, rules.hailMaxKm), rho = packed.RHO && smoothRange(field(packed.RHO, rules.hailMaxKm), 1), zdr = packed.ZDR && smoothRange(field(packed.ZDR, rules.hailMaxKm), 2);
    const value = (f, slant, az) => { const r = f ? radialAt(f, az) : -1, g = f ? gateAt(f, slant) : -1; return r < 0 || g < 0 || g >= f.ng ? NaN : f.v[r * f.ng + g]; };

    if (packed.VEL && packed.VEL.nyquist > 5) {
      const vel = { ...field(packed.VEL, rules.rotationMaxKm), nyquist: packed.VEL.nyquist }, dbz = onto(vel, ref), R = rules.rotation, D = rules.debris;
      for (let i = 0; i < vel.v.length; i++) if (!(dbz[i] >= 5)) vel.v[i] = NaN;       // Clear-air noise only slows the unfolding down.
      const { found } = findRotation(vel, dbz, rules);
      const quality = f => {
        const around = Math.max(2, Math.round(2500 / (f.slant * 2 * Math.PI / vel.n))); let cells = 0, filled = 0, still = 0, rain = 0, z = 0;
        for (let k = -around; k <= around; k++) for (let g = Math.max(0, f.pg - 10); g <= Math.min(vel.ng - 1, f.pg + 10); g++) {
          const r = (f.pr + k + vel.n) % vel.n, i = r * vel.ng + g; cells++;
          if (vel.v[i] !== vel.v[i]) continue;
          filled++; z += dbz[i];
          if (Math.abs(vel.v[i]) < 2) still++;
          if (value(rho, vel.first + g * vel.interval, vel.az[r]) >= 0.9) rain++;
        }
        const n = Math.max(1, filled);
        return { filled: filled / Math.max(1, cells), still: still / n, rain: rain / n, dbz: z / n };
      };
      for (const f of found) {
        if (f.vrot < Math.min(R.vrot, D.vrot) || f.widthKm > R.maxWidthKm || f.widthKm <= 0) continue;
        const base = { vrot: f.vrot, outKt: f.outKt, inKt: f.inKt, widthKm: f.widthKm, shear: f.shear, rangeKm: f.slant * vel.cosElev / 1000 };
        const gx = f.x * vel.cosElev, gy = f.y * vel.cosElev;
        const q = quality(f), Q = rules.quality;
        if (q.filled < Q.filled || q.still > Q.still || q.dbz < Q.dbz) continue;
        // Debris: low CC inside strong echo, right at the couplet.
        if (rho && f.vrot >= D.vrot) {
          const reach = D.withinKm * 1000, cell = 250;
          let grid = raster({ x0: gx - reach, x1: gx + reach, y0: gy - reach, y1: gy + reach }, cell, ref.cosElev, (slant, az) => {
            if (Math.hypot(slant * vel.cosElev * Math.sin(az * D2R) - gx, slant * vel.cosElev * Math.cos(az * D2R) - gy) > reach) return false;
            const c = value(rho, slant, az), z = value(ref, slant, az), d = value(zdr, slant, az);
            return c < D.cc && z >= D.dbz && d <= D.zdr && d >= D.zdrLow;
          });
          const parts = components(grid), part = parts[0];
          if (part && part.cells.length * cell * cell / 1e6 >= D.areaKm2) {
            const stats = { ...base, cc: Infinity, dbz: -Infinity, zdr: 0 }; let zn = 0;
            const only = new Uint8Array(grid.w * grid.h);
            for (const i of part.cells) {
              only[i] = 1; const [x, y] = grid.toMeters([i % grid.w, Math.floor(i / grid.w)]); let az = Math.atan2(x, y) * R2D; if (az < 0) az += 360; const slant = Math.hypot(x, y) / ref.cosElev;
              const c = value(rho, slant, az), z = value(ref, slant, az), d = value(zdr, slant, az);
              if (c < stats.cc) stats.cc = c; if (z > stats.dbz) stats.dbz = z; if (d === d) { stats.zdr += d; zn++; }
            }
            stats.zdr = zn ? stats.zdr / zn : null; stats.areaKm2 = part.cells.length * cell * cell / 1e6;
            const grown = dilate({ ...grid, mask: only }, 1);
            results.push({ kind: 'debris', center: centerOf(part, grid, site), polygon: toPolygon(grown, site), stats });
            continue;
          }
        }
        if (f.vrot < R.vrot || q.rain < Q.rain) continue;
        // Rotation: a circle's worth of the couplet, sized to the distance between its fastest sides.
        const radius = Math.max(1500, f.widthKm * 500 + 750);
        const ring = Array.from({ length: 28 }, (_, i) => place(site, gx + radius * Math.sin(i * Math.PI / 14), gy + radius * Math.cos(i * Math.PI / 14)));
        results.push({ kind: 'rotation', center: place(site, gx, gy), polygon: ring, stats: base });
      }
    }

    if (rho && zdr) {
      const H = rules.hail, cell = 500, reach = rules.hailMaxKm * 1000, box = strongEchoBox(ref, H.dbz, rules.minKm * 1000);
      if (box) {
        let grid = raster(box, cell, ref.cosElev, (slant, az) => {
          if (slant < rules.minKm * 1000 || slant > reach) return false;
          const z = value(ref, slant, az);
          if (!(z >= H.dbz)) return false;
          const c = value(rho, slant, az), d = value(zdr, slant, az);
          return c >= H.ccLow && c <= H.ccHigh && d >= H.zdrLow && d <= (z >= H.strong ? H.zdrHighStrong : H.zdrHigh);
        });
        const core = grid.mask;
        grid = dilate(dilate(grid, 2), -2);                       // Join pieces of one core that are a gate or two apart.
        for (const part of components(grid)) {
          const cells = part.cells.filter(i => core[i]), area = cells.length * cell * cell / 1e6;
          if (area < H.areaKm2) continue;
          const stats = { dbz: -Infinity, zdr: 0, cc: 0, areaKm2: area }; let near = Infinity;
          for (const i of cells) {
            const [x, y] = grid.toMeters([i % grid.w, Math.floor(i / grid.w)]); let az = Math.atan2(x, y) * R2D; if (az < 0) az += 360; const slant = Math.hypot(x, y) / ref.cosElev;
            stats.dbz = Math.max(stats.dbz, value(ref, slant, az)); stats.zdr += value(zdr, slant, az) / cells.length; stats.cc += value(rho, slant, az) / cells.length; near = Math.min(near, slant);
          }
          stats.rangeKm = near / 1000;
          const only = new Uint8Array(grid.w * grid.h); for (const i of part.cells) only[i] = 1;
          results.push({ kind: 'hail', center: centerOf(part, grid, site), polygon: toPolygon({ ...grid, mask: only }, site), stats });
        }
      }
    }
    return { detections: results.filter(d => d.polygon.length >= 4), ms: Date.now() - started };
  }
  function strongEchoBox(ref, dbz, minSlant) {
    const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    for (let i = 0; i < ref.n; i++) { const s = Math.sin(ref.az[i] * D2R), c = Math.cos(ref.az[i] * D2R); for (let g = 0; g < ref.ng; g++) if (ref.v[i * ref.ng + g] >= dbz) { const r = ref.first + g * ref.interval; if (r < minSlant) continue; const x = r * s, y = r * c; if (x < box.x0) box.x0 = x; if (x > box.x1) box.x1 = x; if (y < box.y0) box.y0 = y; if (y > box.y1) box.y1 = y; } }
    return box.x1 >= box.x0 ? box : null;
  }
  /** Connected pieces of a mask, largest first. */
  function components({ mask, w, h }) {
    const seen = new Uint8Array(w * h), parts = [];
    for (let s = 0; s < mask.length; s++) {
      if (!mask[s] || seen[s]) continue;
      const cells = [], stack = [s]; seen[s] = 1;
      while (stack.length) { const c = stack.pop(), x = c % w; cells.push(c); for (const k of [x ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) if (k >= 0 && k < mask.length && mask[k] && !seen[k]) { seen[k] = 1; stack.push(k); } }
      parts.push({ cells });
    }
    return parts.sort((a, b) => b.cells.length - a.cells.length);
  }
  function centerOf(part, grid, site) {
    let x = 0, y = 0;
    for (const i of part.cells) { x += i % grid.w; y += Math.floor(i / grid.w); }
    return place(site, ...grid.toMeters([x / part.cells.length, y / part.cells.length]));
  }

  const api = { RULES, detect, dealias, field, azimuthalShear, median3, findRotation, onto, place };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StormDetect = api;
})(typeof self !== 'undefined' ? self : this);
