/* Follows detected storm patterns from scan to scan, decides which deserve an alert, and words them. No DOM. */
(function (root) {
  'use strict';
  const D2R = Math.PI / 180, MILE = 1609.344, MAX_GAP_MS = 16 * 60000;
  const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const RANK = { debris: 3, rotation: 2, hail: 1 };
  const family = kind => kind === 'hail' ? 'hail' : 'spin';     // A rotation that starts lifting debris is the same storm.

  function miles(a, b) {
    const p = a.lat * D2R, q = b.lat * D2R, h = Math.sin((q - p) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin((b.lng - a.lng) * D2R / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.sqrt(h)) / MILE;
  }
  function bearing(a, b) {
    const p = a.lat * D2R, q = b.lat * D2R, l = (b.lng - a.lng) * D2R;
    return (Math.atan2(Math.sin(l) * Math.cos(q), Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(l)) / D2R + 360) % 360;
  }
  const compass = degrees => COMPASS[Math.round(degrees / 22.5) % 16];

  let nextId = 1;
  /** Match this scan's detections to the tracks from earlier scans. A track not seen in this scan ends. */
  function update(tracks, detections, time) {
    const free = new Set(tracks.filter(track => time - track.time <= MAX_GAP_MS && time > track.time)), out = [];
    for (const found of detections.slice().sort((a, b) => RANK[b.kind] - RANK[a.kind])) {
      let match = null, best = Infinity;
      for (const track of free) {
        if (family(track.kind) !== family(found.kind)) continue;
        const reach = 3 + 75 * (time - track.time) / 3600000, gap = miles(track.center, found.center);
        if (gap <= reach && gap < best) { best = gap; match = track; }
      }
      if (match) free.delete(match);
      out.push({ ...found, time, id: match ? match.id : 's' + nextId++, scans: match ? match.scans + 1 : 1, path: [...(match?.path || []), { ...found.center, time }].slice(-6) });
    }
    return out;
  }

  /** Enough evidence to interrupt someone: debris or strong rotation at once, weaker patterns when a second scan repeats them. */
  function confirmed(track) {
    if (track.kind === 'debris') return true;
    if (track.kind === 'rotation') return track.stats.vrot >= 40 || track.scans >= 2;
    return (track.stats.dbz >= 60 && track.stats.areaKm2 >= 8) || track.scans >= 2;
  }
  /** Confirmed tracks near a place, most serious first, then closest. */
  function events(tracks, place, radius = 150) {
    return tracks.filter(confirmed).map(track => ({ ...track, miles: miles(place, track.center), toward: compass(bearing(place, track.center)) }))
      .filter(track => track.miles <= radius).sort((a, b) => RANK[b.kind] - RANK[a.kind] || a.miles - b.miles);
  }
  function motion(track) {
    const a = track.path[0], b = track.path.at(-1), hours = (b.time - a.time) / 3600000;
    if (track.kind === 'hail' || track.path.length < 2 || hours < 0.03) return null;
    const mph = miles(a, b) / hours;
    return mph >= 8 && mph <= 90 ? { mph: Math.round(mph / 5) * 5, toward: compass(bearing(a, b)) } : null;
  }

  const where = (event, city) => event.miles < 4 ? 'In or near ' + city : Math.round(event.miles) + ' mi ' + event.toward + ' of ' + city;
  const signed = v => (Math.abs(v) < 0.05 ? 0 : v).toFixed(1).replace('-', '−');
  function describe(track) {
    const s = track.stats;
    if (track.kind === 'debris') return {
      title: 'Possible tornado debris', short: 'Debris',
      facts: 'CC ' + s.cc.toFixed(2) + ' · Rotation ' + Math.round(s.vrot) + ' kt · ' + Math.round(s.dbz) + ' dBZ',
      why: 'Something other than rain or hail is in the air right where the wind reverses. A tornado lifting debris looks like this.',
      act: 'If you’re nearby, treat it as a tornado on the ground and take shelter now.', views: [['RHO', 'See CC'], ['VEL', 'See velocity']]
    };
    if (track.kind === 'rotation') return {
      title: s.vrot >= 40 ? 'Strong rotation' : 'Rotation', short: 'Rotation',
      facts: 'Rotation ' + Math.round(s.vrot) + ' kt · ' + (s.widthKm * 0.621371).toFixed(1) + ' mi across',
      why: 'Wind blows toward the radar on one side and away on the other. Some storms like this make a tornado and many never do.',
      act: 'Check for an NWS warning if it’s heading your way.', views: [['VEL', 'See velocity'], ['REF', 'See reflectivity']]
    };
    const large = s.dbz >= 65 && s.zdr <= 1;
    return {
      title: large ? 'Possible large hail' : 'Possible hail', short: 'Hail',
      facts: Math.round(s.dbz) + ' dBZ · ZDR ' + signed(s.zdr) + ' dB · CC ' + s.cc.toFixed(2),
      why: 'Very strong echo with ZDR near zero. Tumbling hail looks round to the radar, while big raindrops look flat.',
      act: 'Get people and vehicles under cover if it’s heading your way.', views: [['ZDR', 'See ZDR'], ['REF', 'See reflectivity']]
    };
  }

  const api = { update, confirmed, events, motion, describe, where, miles, bearing, compass, RANK };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AWStormScanModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
