/* NWS alert requests, shapes, ordering and wording. No DOM. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AlertsModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LIST = 'https://api.weather.gov/alerts/active';
  const ZONES = 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/WWA/watch_warn_adv/MapServer/1/query';

  // Asking only for the types the app shows keeps the list small. Without a state it is nationwide.
  function listUrl(types, state) {
    return LIST + '?' + new URLSearchParams({ status: 'actual', ...(state ? { area: state } : {}), event: types.join(',') });
  }

  // Winter, hurricane and watch products list zones instead of a polygon. The NWS map service has their shapes.
  function shapesUrl(types) {
    const names = [...new Set(types)].sort().map(type => "'" + type.replace(/'/g, "''") + "'").join(',');
    return ZONES + '?' + new URLSearchParams({ where: 'prod_type IN (' + names + ')', outFields: 'cap_id', returnGeometry: 'true', outSR: '4326', geometryPrecision: '3', maxAllowableOffset: '0.01', f: 'geojson' });
  }

  const capId = alert => String(alert?.properties?.id || alert?.id || '').replace(/^.*\/alerts\//, '');

  // The map service returns one row per zone; an alert is all of its zones together.
  function groupShapes(data) {
    const parts = new Map();
    for (const { geometry, properties } of data?.features || []) {
      const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
      if (!polygons.length || !properties?.cap_id) continue;
      parts.set(properties.cap_id, [...(parts.get(properties.cap_id) || []), ...polygons]);
    }
    return new Map([...parts].map(([id, coordinates]) => [id, { type: 'MultiPolygon', coordinates }]));
  }

  const withShapes = (alerts, shapes) => alerts.map(alert => {
    const geometry = alert.geometry || shapes.get(capId(alert));
    return geometry && geometry !== alert.geometry ? { ...alert, geometry } : alert;
  });

  const rank = (event, types) => {
    const at = types.findIndex(type => String(event || '').toLowerCase().startsWith(type.toLowerCase()));
    return at < 0 ? types.length : at;
  };
  // Types are listed most serious first; newest first within a type.
  const bySeverity = (alerts, types) => [...alerts].sort((a, b) =>
    rank(a.properties?.event, types) - rank(b.properties?.event, types) || Date.parse(b.properties?.sent) - Date.parse(a.properties?.sent) || 0);

  const day = (date, zone) => date.toLocaleDateString('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' });
  // "11:15 PM CST", with the day added when it isn't today.
  function clock(value, now = Date.now(), zone = 'America/Chicago') {
    const date = new Date(value ?? NaN);
    if (!Number.isFinite(date.getTime())) return '—';
    const time = date.toLocaleTimeString('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    const named = day(date, zone);
    return named === day(new Date(now), zone) ? time : named + ', ' + time;
  }
  // `expires` is when the message lapses; `ends` is when the hazard does.
  const active = ({ properties }, now = Date.now()) => !(Date.parse(properties?.ends || properties?.expires) < now);
  const until = (properties, now) => clock(properties?.ends || properties?.expires, now);

  // The map palette includes dark maroon, green and purple. Brighten those, same hue, until they read as text on the
  // dark panel.
  function readable(hex) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    const hue = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    const start = (max + min) / 2, sat = d && d / (1 - Math.abs(2 * start - 1));
    const at = l => { const a = sat * Math.min(l, 1 - l); return [0, 8, 4].map(n => { const k = (n + hue * 2) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }); };
    const luminance = c => c.map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    let l = start;
    while (l < 0.98 && luminance(at(l)) < 0.26) l += 0.01;
    return l === start ? hex : '#' + at(l).map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  }

  const count = (n, word) => n + ' ' + word + (n === 1 ? '' : word === 'watch' ? 'es' : 's');
  const tally = ({ warnings, watches }) => count(warnings, 'warning') + ' and ' + count(watches, 'watch');

  function status({ phase, updatedAt, scope, place, radius, tracking, warnings, watches, national, unplaced }, now = Date.now()) {
    if (phase === 'unavailable') return 'The alert feed isn’t loading. Try Refresh weather in More. Anything listed may be out of date.';
    if (!updatedAt) return 'Checking warnings and watches…';
    const near = (warnings + watches ? tally({ warnings, watches }) : 'No warnings or watches') + ' within ' + radius + ' miles of ' + place + (tracking ? ' or your location' : '') + '.';
    const wide = scope === 'national'
      ? ' Nationwide: ' + tally(national) + '.'
      : ' The national list isn’t loading, so this covers ' + scope + ' only. It keeps retrying.';
    const lost = unplaced ? ' ' + unplaced + (unplaced === 1 ? ' alert has' : ' alerts have') + ' no mapped area yet and can’t be placed near a city.' : '';
    return near + wide + lost + ' ' + (phase === 'loading' ? 'Refreshing…' : 'Checked ' + clock(updatedAt, now) + '.');
  }

  return { listUrl, shapesUrl, capId, groupShapes, withShapes, bySeverity, active, clock, until, readable, status };
});
