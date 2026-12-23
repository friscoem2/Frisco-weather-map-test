/* A made-up supercell with a tornado and large hail, used to draw the "how to read it" pictures.
   Pure functions with no page access, so tests can check that each picture shows what its label says.
   Positions are in kilometers: x east, y north, tornado at 0,0. */
(function (root) {
  'use strict';
  const RAD = Math.PI / 180;
  const TORNADO = { x: 0, y: 0 }, HAIL = { x: 6.6, y: 7.2 };

  // Threshold scales. `at` maps a value to its place on the bar (0 to 1) so the ranges that matter
  // get enough room; ticks and zone edges use the same map, so numbers always sit on their color.
  const SCALES = {
    REF: { unit: 'dBZ', at: [[5, 0], [75, 1]], ticks: [20, 40, 55, 65],
      zones: [[5, 20, 'Mist, bugs', 'mist'], [20, 40, 'Rain', 'rain'], [40, 55, 'Heavy rain', 'heavy'], [55, 75, 'Hail possible', 'hail']] },
    VEL: { unit: 'kt', at: [[-80, 0], [80, 1]], ticks: [-70, -50, -30, 0, 30, 50, 70],
      zones: [[-80, -30, 'Toward the radar', 'toward'], [-30, 30, 'Ordinary wind', 'calm'], [30, 80, 'Away from the radar', 'away']] },
    RHO: { unit: '', at: [[0.2, 0], [0.8, 0.27], [0.9, 0.51], [0.97, 0.77], [1.05, 1]], ticks: [0.8, 0.9, 0.97],
      zones: [[0.2, 0.8, 'Debris, birds, bugs', 'debris'], [0.8, 0.9, 'Big hail, or debris', 'bighail'], [0.9, 0.97, 'Hail and rain mix', 'mix'], [0.97, 1.05, 'Rain or snow', 'rain']] },
    ZDR: { unit: 'dB', at: [[-4, 0], [-0.5, 0.12], [1, 0.4], [3, 0.7], [8, 1]], ticks: [0, 1, 3],
      zones: [[-4, 1, 'Hail, debris, snow', 'tumble'], [1, 3, 'Rain', 'rain'], [3, 8, 'Big flat drops, melting hail', 'flat']] }
  };
  function place(product, value) {
    const map = SCALES[product].at;
    if (value <= map[0][0]) return 0;
    for (let i = 1; i < map.length; i++) {
      const [v0, p0] = map[i - 1], [v1, p1] = map[i];
      if (value <= v1) return p0 + (p1 - p0) * (value - v0) / (v1 - v0);
    }
    return 1;
  }
  function valueAt(product, position) {
    const map = SCALES[product].at;
    for (let i = 1; i < map.length; i++) {
      const [v0, p0] = map[i - 1], [v1, p1] = map[i];
      if (position <= p1) return v0 + (v1 - v0) * (position - p0) / (p1 - p0);
    }
    return map[map.length - 1][0];
  }

  // Repeatable speckle, so the pictures look like radar gates and never change between visits.
  function speckle(x, y, seed) {
    const s = Math.sin(Math.round(x * 4) * 127.1 + Math.round(y * 4) * 311.7 + seed * 74.7) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  }
  const blob = (x, y, cx, cy, sx, sy, turn = 0) => {
    const c = Math.cos(turn * RAD), s = Math.sin(turn * RAD), dx = x - cx, dy = y - cy;
    const u = dx * c + dy * s, v = -dx * s + dy * c;
    return Math.exp(-0.5 * ((u / sx) ** 2 + (v / sy) ** 2));
  };
  const HOOK = [[3.4, 6.4], [0.6, 6.5], [-1.9, 5.5], [-3.2, 3.6], [-3.2, 1.6], [-2.1, 0.2], [-0.7, -0.3], [0.3, 0.1]];
  function hookDistance(x, y) {
    let best = Infinity;
    for (let i = 1; i < HOOK.length; i++) {
      const [ax, ay] = HOOK[i - 1], [bx, by] = HOOK[i], dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
      best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
    return best;
  }
  const debrisShare = (x, y) => Math.min(1, 1.35 * blob(x, y, TORNADO.x, TORNADO.y, 0.85, 0.85));
  const hailShare = (x, y) => Math.min(1, 1.25 * blob(x, y, HAIL.x, HAIL.y, 1.7, 1.35, 15));
  const hailMix = (x, y) => Math.min(1, 1.2 * blob(x, y, HAIL.x, HAIL.y, 3.2, 2.3, 15));

  function reflectivity(x, y) {
    const rain = 47 * blob(x, y, 15, 9.4, 9.5, 3.7, 16);
    const core = 63 * blob(x, y, HAIL.x - 0.2, HAIL.y + 0.2, 4.6, 3.1, 15);
    const hook = 46 * Math.exp(-0.5 * (hookDistance(x, y) / 1.05) ** 2);
    const ball = 58 * blob(x, y, 0, 0, 1.05, 1.05);
    return Math.max(rain, core, hook, ball) + 0.18 * Math.min(rain, core) + 2.2 * speckle(x, y, 1);
  }

  /** Wind toward (-) or away from (+) a radar that sees the storm in compass direction `bearing`. */
  function velocity(x, y, bearing) {
    const spin = (cx, cy, radius, peak) => {
      const dx = x - cx, dy = y - cy, r = Math.max(0.05, Math.hypot(dx, dy));
      const speed = peak * (r < radius ? r / radius : radius / r);
      return [-speed * dy / r, speed * dx / r];            // counterclockwise, as seen from above
    };
    const wide = spin(0.2, 0.3, 3.2, 24), tight = spin(0, 0, 1, 52);
    const u = 6 + wide[0] + tight[0], v = 4 + wide[1] + tight[1];
    return u * Math.sin(bearing * RAD) + v * Math.cos(bearing * RAD) + 3 * speckle(x, y, 2);
  }

  function correlation(x, y) {
    let cc = 0.987 + 0.006 * speckle(x, y, 3);
    cc += (0.935 - cc) * hailMix(x, y);
    cc += (0.862 + 0.012 * speckle(x, y, 4) - cc) * hailShare(x, y);
    return cc + (0.55 + 0.1 * speckle(x, y, 5) - cc) * debrisShare(x, y);
  }

  function differential(x, y) {
    const z = reflectivity(x, y);
    let zdr = 0.8 + 1.5 * Math.max(0, Math.min(1, (z - 18) / 28)) + 0.25 * speckle(x, y, 6);
    zdr += 2.6 * blob(x, y, 14, 5.2, 7, 1.15, 16);          // big drops along the storm's inflow side
    zdr += (0.7 - zdr) * hailMix(x, y);
    zdr += (-0.35 + 0.15 * speckle(x, y, 7) - zdr) * hailShare(x, y);
    return zdr + (0.05 + 0.5 * speckle(x, y, 8) - zdr) * debrisShare(x, y);
  }

  /** Value a product shows at one place, or null where the radar would show nothing. */
  function sample(product, x, y, bearing = 45) {
    const z = reflectivity(x, y);
    if (product === 'REF') return z < 7 ? null : z;
    if (product === 'VEL') return z < 7 && Math.hypot(x, y) > 5.5 + 0.8 * speckle(x, y, 9) ? null : velocity(x, y, bearing);
    if (z < 12) return null;
    return product === 'RHO' ? correlation(x, y) : differential(x, y);
  }

  /** Simple flow patterns for the small velocity pictures. The radar is below each one. */
  function pattern(kind, x, y) {
    const r = Math.max(0.05, Math.hypot(x, y)), speed = 58 * (r < 1.5 ? r / 1.5 : 1.5 / r);
    if (r > 5 + 0.5 * speckle(x, y, 9)) return null;
    const along = { spin: x / r, spread: y / r, converge: -y / r }[kind];
    return speed * along + 3 * speckle(x, y, 2);
  }

  /** Echo top heights in thousands of feet. `x` and `y` run -1 to 1 across the storm. */
  function echoTop(kind, x, y) {
    const r = Math.hypot(x / 0.92, y / 0.8), edge = 1 + 0.05 * speckle(x * 3, y * 3, 11);
    if (r > edge) return null;
    const flat = 44 - 34 * Math.max(0, (r - 0.72) / 0.28) ** 1.5;
    const dome = kind === 'overshoot' ? 12.5 * Math.exp(-((Math.hypot(x + 0.14, y / 0.95) / 0.2) ** 4)) : 0;
    return flat + dome + 0.5 * speckle(x * 12, y * 12, 12);
  }
  // Colors read from the National Weather Service echo top legend. Each step runs dark to bright.
  const ETOP_STOPS = [[0, '#818181'], [19.9, '#91f3f7'], [20, '#13007f'], [29.9, '#2600df'], [30, '#4c8a19'], [39.9, '#83e731'],
    [40, '#87872f'], [49.9, '#e0e136'], [50, '#700b09'], [59.9, '#d4191a'], [60, '#d3d3d3'], [69.9, '#e8e8e8'], [70, '#a400bf'], [75, '#b500d1']];

  /** Direction and distance from a radar to a place, and how high its lowest beam is there. */
  function lookAngle(radar, target) {
    const a = radar.lat * RAD, b = target.lat * RAD, d = (target.lng - radar.lon) * RAD;
    const bearing = (Math.atan2(Math.sin(d) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d)) / RAD + 360) % 360;
    const arc = 2 * Math.asin(Math.sqrt(Math.sin((b - a) / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(d / 2) ** 2));
    const km = arc * 6371, bent = 6371 * 4 / 3;            // standard 4/3-earth beam bending
    const height = km * Math.sin(0.5 * RAD) + km * km / (2 * bent);
    return { bearing, miles: km / 1.609344, beamFeet: height * 3280.84 };
  }
  const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  const direction = deg => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

  const api = { SCALES, place, valueAt, sample, pattern, echoTop, ETOP_STOPS, lookAngle, direction, TORNADO, HAIL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AWRadarGuideModel = api;
})(typeof window === 'undefined' ? globalThis : window);
