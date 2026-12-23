/* NOAA Weather Radio stations: joins the transmitter list to the online streams by call sign.
   Pure functions, no page access. Both feeds come from weatherradio.org. */
(function (root) {
  'use strict';
  const STREAM_HOST = 'wxr.gwes-cdn.net';
  const RAD = Math.PI / 180;

  /** Stream address and call sign from one Icecast source, or null if it is not a usable stream. */
  function readStream(source) {
    let url;
    try { url = new URL(source.listenurl); } catch { return null; }
    // The feed sometimes lists http://host:80. The same mounts are served over HTTPS.
    if (url.hostname !== STREAM_HOST || !/^\/[A-Za-z0-9_-]{3,40}$/.test(url.pathname)) return null;
    const mount = url.pathname.slice(1);
    return {
      call: mount.replace(/-alt\d*$/i, '').toUpperCase(),
      alternate: /-alt\d*$/i.test(mount),
      url: 'https://' + STREAM_HOST + url.pathname,
      type: String(source.server_type || ''),
      by: String(source.server_description || '').replace(/^stream provided by\s*/i, '').trim()
    };
  }
  const list = value => Array.isArray(value) ? value : value ? [value] : [];

  function streamsByCall(feed) {
    const found = new Map();
    for (const source of list(feed?.icestats?.source)) {
      const stream = readStream(source);
      // A main stream wins over an alternate for the same station.
      if (stream && (!found.has(stream.call) || (found.get(stream.call).alternate && !stream.alternate))) found.set(stream.call, stream);
    }
    return found;
  }

  function buildStations(transmitters, streams) {
    const stations = [];
    for (const [call, t] of Object.entries(transmitters?.transmitters || {})) {
      const lat = Number(t.LAT), lng = Number(t.LON);
      if (t.LAT === '' || t.LON === '' || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
      const status = String(t.STATUS || '').toUpperCase();
      stations.push({
        call, lat, lng,
        name: [t.SITENAME, t.SITESTATE].filter(Boolean).join(', '),
        site: t.SITELOC && t.SITELOC !== t.SITENAME ? t.SITELOC : '',
        freq: String(t.FREQ || ''), watts: Number(t.PWR) || 0,
        status: status === 'OUT OF SERVICE' ? 'out' : status === 'DEGRADED' ? 'degraded' : 'normal',
        office: String(t.WFO || '').replace(/\s*\(.*\)$/, '').replace('|', ', '),
        counties: list(t.COUNTY).map(String),
        stream: streams.get(call) || null
      });
    }
    return stations;
  }

  function miles(a, b) {
    const h = Math.sin((b.lat - a.lat) * RAD / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin((b.lng - a.lng) * RAD / 2) ** 2;
    return 7917.6 * Math.asin(Math.sqrt(h));
  }
  const nearest = (stations, place, count) => stations.map(station => ({ station, miles: miles(place, station) })).sort((a, b) => a.miles - b.miles).slice(0, count);

  root.AWWeatherRadioModel = { readStream, streamsByCall, buildStations, nearest, miles, STREAM_HOST };
})(window);
