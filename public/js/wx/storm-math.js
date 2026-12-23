/* Storm motion, forecast cone and arrival times from marked radar frames.
   Pure functions with no map or DOM access, so tests can run them directly.
   Distances are miles and times are minutes after the newest mark unless noted. */
(function (root) {
  'use strict';
  const RAD = Math.PI / 180, EARTH_MI = 3958.8;

  // Smallest believable marking error per axis: about one 1 km MRMS cell.
  const MARK_ERROR_MI = 0.6;
  // Storms turn, grow and decay, so a straight line gets worse with time even from perfect marks.
  // Cell trackers in the Sydney 2000 forecast project averaged 15-30 km of location error at one
  // hour (Ebert et al. 2004). The low end, 15 km, is 7.4 mi per axis.
  const EVOLUTION_MI_PER_MIN = 7.4 / 60;
  const MIN_SPEED_MPH = 4;      // Below this the heading is mostly marking noise.
  const FIT_WINDOW_MIN = 45;    // Older marks describe a different stage of the storm.
  const HORIZON_MIN = 180;      // No arrival is reported further out than this.

  const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const compass = deg => COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
  const cross = (a, b) => a.x * b.y - a.y * b.x;
  const bearing = v => ((Math.atan2(v.x, v.y) / RAD) + 360) % 360;

  /** Flat local grid in miles, centered on `origin`. */
  function plane(origin) {
    const ky = EARTH_MI * RAD, kx = ky * Math.cos(origin.lat * RAD);
    return {
      to: p => ({ x: (p.lng - origin.lng) * kx, y: (p.lat - origin.lat) * ky }),
      from: q => ({ lat: origin.lat + q.y / ky, lng: origin.lng + q.x / kx })
    };
  }

  /** Least-squares straight-line motion through marks of {ms, lat, lng}. Null with fewer than two times. */
  function fitTrack(marks) {
    const sorted = [...marks].sort((a, b) => a.ms - b.ms);
    if (!sorted.length) return null;
    const last = sorted[sorted.length - 1];
    const used = sorted.filter(m => last.ms - m.ms <= FIT_WINDOW_MIN * 60000);
    if (used.length < 2 || used[0].ms === last.ms) return null;
    const grid = plane(last);
    const pts = used.map(m => ({ t: (m.ms - last.ms) / 60000, ...grid.to(m) }));
    const n = pts.length, mean = key => pts.reduce((sum, p) => sum + p[key], 0) / n;
    const tm = mean('t'), xm = mean('x'), ym = mean('y');
    let stt = 0, stx = 0, sty = 0;
    for (const p of pts) { stt += (p.t - tm) ** 2; stx += (p.t - tm) * (p.x - xm); sty += (p.t - tm) * (p.y - ym); }
    const v = { x: stx / stt, y: sty / stt };
    let sse = 0;
    for (const p of pts) sse += (p.x - xm - v.x * (p.t - tm)) ** 2 + (p.y - ym - v.y * (p.t - tm)) ** 2;
    const scatter = n > 2 ? Math.sqrt(sse / (2 * (n - 2))) : 0;
    const markError = Math.max(MARK_ERROR_MI, scatter);
    const speed = Math.hypot(v.x, v.y);
    return {
      last, grid, v, speed, scatter, markError,
      count: n, spanMin: (last.ms - used[0].ms) / 60000,
      mph: speed * 60, heading: bearing(v), compass: compass(bearing(v)),
      velocityError: markError / Math.sqrt(stt),
      steady: speed * 60 >= MIN_SPEED_MPH
    };
  }

  /** Radius in miles that holds the storm about two times in three on each axis, t minutes ahead. */
  function radiusAt(track, t) {
    return Math.hypot(track.markError, track.velocityError * t, EVOLUTION_MI_PER_MIN * t);
  }
  const centerAt = (track, t) => ({ x: track.v.x * t, y: track.v.y * t });

  // Sine of the angle at which the edge of the growing circles leaves the track.
  function flare(track, t) {
    const growth = (track.velocityError ** 2 + EVOLUTION_MI_PER_MIN ** 2) * t / radiusAt(track, t);
    return Math.min(0.9, growth / track.speed);
  }

  /** Outline of every likely position from now to `minutes` ahead, as [{lat,lng}]. */
  function conePolygon(track, minutes, steps = 24) {
    const u = { x: track.v.x / track.speed, y: track.v.y / track.speed }, n = { x: -u.y, y: u.x };
    const left = [], right = [], cap = [];
    for (let i = 0; i <= steps; i++) {
      const t = minutes * i / steps, c = centerAt(track, t), r = radiusAt(track, t), s = flare(track, t), k = Math.sqrt(1 - s * s);
      left.push({ x: c.x - r * s * u.x + r * k * n.x, y: c.y - r * s * u.y + r * k * n.y });
      right.push({ x: c.x - r * s * u.x - r * k * n.x, y: c.y - r * s * u.y - r * k * n.y });
    }
    const c = centerAt(track, minutes), r = radiusAt(track, minutes), open = Math.PI / 2 + Math.asin(flare(track, minutes));
    for (let i = 1; i < 32; i++) {
      const a = open - (2 * open * i) / 32;
      cap.push({ x: c.x + r * (Math.cos(a) * u.x + Math.sin(a) * n.x), y: c.y + r * (Math.cos(a) * u.y + Math.sin(a) * n.y) });
    }
    return [...left, ...cap, ...right.reverse()].map(track.grid.from);
  }

  /** Line across the cone where the storm should be t minutes ahead. */
  function crossLine(track, t) {
    const u = { x: track.v.x / track.speed, y: track.v.y / track.speed }, c = centerAt(track, t);
    const half = radiusAt(track, t) / Math.sqrt(1 - flare(track, t) ** 2);
    return {
      center: track.grid.from(c),
      left: track.grid.from({ x: c.x - u.y * half, y: c.y + u.x * half }),
      right: track.grid.from({ x: c.x + u.y * half, y: c.y - u.x * half })
    };
  }
  const positionAt = (track, t) => track.grid.from(centerAt(track, t));

  function insideRings(p, rings) {
    let inside = false;
    for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }

  /** First t where `test` turns true on [lo, hi], or null. Expects one change of sign. */
  function firstTrue(test, lo, hi) {
    if (test(lo)) return lo;
    if (!test(hi)) return null;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (test(mid)) hi = mid; else lo = mid; }
    return hi;
  }

  /**
   * When the storm reaches a target.
   * target: {type:'line', points:[{lat,lng}...]} or {type:'area', rings:[[{lat,lng}...]...]}
   * status:
   *   hit    the center track crosses it: eta, early, late (late is null when it is open ended)
   *   edge   only the side of the cone reaches it: early, closest
   *   miss   the cone stays clear of it: closest
   *   away   the storm is moving away from it
   *   inside the newest mark is already in the area
   *   far    the crossing is beyond the horizon
   */
  function arrival(track, target) {
    const rings = (target.type === 'area' ? target.rings : [target.points]).map(ring => ring.map(track.grid.to));
    const segments = [];
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i++) segments.push([ring[i - 1], ring[i]]);
      if (target.type === 'area' && ring.length > 2) segments.push([ring[ring.length - 1], ring[0]]);
    }
    if (!segments.length || !track.steady) return { status: 'none' };
    const area = target.type === 'area';
    if (area && insideRings({ x: 0, y: 0 }, rings)) return { status: 'inside' };

    let eta = Infinity, hitSegment = null;
    for (const [a, b] of segments) {
      const d = { x: b.x - a.x, y: b.y - a.y }, den = cross(track.v, d);
      if (Math.abs(den) < 1e-12) continue;
      const t = cross(a, d) / den, s = cross(a, track.v) / den;
      if (t >= 0 && t < eta && s >= 0 && s <= 1) { eta = t; hitSegment = d; }
    }
    if (hitSegment) {
      if (eta > HORIZON_MIN) return { status: 'far' };
      // A line crossed at a shallow angle is reached over a wider span of times. City limits are
      // full of small jogs, so an area uses the distance along the track instead.
      const approach = area ? track.speed : Math.abs(cross(track.v, hitSegment)) / Math.hypot(hitSegment.x, hitSegment.y);
      const distance = approach * eta;
      return {
        status: 'hit', eta,
        early: firstTrue(t => approach * t + radiusAt(track, t) >= distance, 0, eta),
        late: firstTrue(t => approach * t - radiusAt(track, t) >= distance, eta, HORIZON_MIN * 2),
        point: positionAt(track, eta)
      };
    }

    const nearest = t => {
      const p = centerAt(track, t);
      if (area && insideRings(p, rings)) return { miles: 0, point: p };
      let best = { miles: Infinity, point: null };
      for (const [a, b] of segments) {
        const d = { x: b.x - a.x, y: b.y - a.y }, len = d.x * d.x + d.y * d.y;
        const s = len ? Math.max(0, Math.min(1, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / len)) : 0;
        const q = { x: a.x + s * d.x, y: a.y + s * d.y }, miles = Math.hypot(p.x - q.x, p.y - q.y);
        if (miles < best.miles) best = { miles, point: q };
      }
      return best;
    };
    let closestT = 0, closest = nearest(0);
    for (let t = 1; t <= HORIZON_MIN; t++) { const near = nearest(t); if (near.miles < closest.miles) { closest = near; closestT = t; } }
    if (closestT < 1) return { status: 'away' };
    const at = centerAt(track, closestT);
    const pass = { t: closestT, miles: closest.miles, side: compass(bearing({ x: at.x - closest.point.x, y: at.y - closest.point.y })) };
    // Step forward by the distance still open so no contact is skipped.
    const closing = track.speed + Math.hypot(track.velocityError, EVOLUTION_MI_PER_MIN);
    for (let t = 0; t <= HORIZON_MIN;) {
      const gap = nearest(t).miles - radiusAt(track, t);
      if (gap <= 0.02) return { status: 'edge', early: t, closest: pass };
      t += Math.max(0.05, gap / closing);
    }
    return { status: 'miss', closest: pass };
  }

  root.AWStormMath = { fitTrack, radiusAt, conePolygon, crossLine, positionAt, arrival, compass, plane, HORIZON_MIN };
})(typeof window === 'undefined' ? globalThis : window);
