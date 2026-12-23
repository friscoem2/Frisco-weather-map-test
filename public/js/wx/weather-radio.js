/* NOAA Weather Radio layer: transmitter pins, a nearby list, and one shared live player. */
(function () {
  'use strict';
  const AW = window.AW, AWX = window.AWX, U = AWX?.util, M = window.AWWeatherRadioModel, L = window.L;
  if (!AW?.map || !U || !M || !window.AWPointDensity) return;
  const map = AW.map, $ = id => document.getElementById(id), esc = U.esc;

  const TRANSMITTERS_URL = 'https://transmitters.weatherradio.org/';
  const STREAMS_URL = 'https://icestats.weatherradio.org/';
  const SAVED_URL = './stations/weather-radio.json';
  const STREAMS_MAX_AGE = 5 * 60000;
  const CONNECT_MS = 15000;
  const HEALTHY_MS = 30000;                    // Playing this long clears the retry count.
  const RETRY_MS = [2000, 5000, 10000];        // Streams run on volunteers' equipment and drop now and then.
  const COLORS = { live: '#9ae4c1', plain: '#8799ad', trouble: '#ffb454' };
  const ICON = {
    play: '<svg class="k-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7V5Z" fill="currentColor"/></svg>',
    stop: '<svg class="k-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor"/></svg>',
    close: '<svg class="k-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>'
  };

  let active = false, loading = null, layer = null, popup = null, popupStation = null;
  let transmitters = null, transmittersSaved = '', streams = new Map(), streamsAt = 0, streamsSaved = false;
  let stations = [], show = U.store.get('radio.show', 'all') === 'live' ? 'live' : 'all';

  // ── Data ───────────────────────────────────────────────────────────────────
  async function getJSON(url, valid) {
    const response = await window.AWRequests.fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    if (!valid(data)) throw new Error('Unexpected station data');
    return data;
  }
  const hasStations = data => data?.transmitters && Object.keys(data.transmitters).length > 0;
  let savedPromise = null;
  const saved = () => savedPromise ||= getJSON(SAVED_URL, hasStations).catch(error => { savedPromise = null; throw error; });

  async function loadTransmitters() {
    if (transmitters && !transmittersSaved) return;
    try { transmitters = await getJSON(TRANSMITTERS_URL, hasStations); transmittersSaved = ''; }
    catch (error) {
      if (transmitters) return;
      transmitters = await saved(); transmittersSaved = transmitters.saved;
    }
  }
  async function loadStreams() {
    try { streams = M.streamsByCall(await getJSON(STREAMS_URL, data => data?.icestats)); streamsAt = Date.now(); streamsSaved = false; }
    catch (error) {
      if (streamsAt) return;                    // Keep the last live list over the older saved one.
      streams = M.streamsByCall(await saved()); streamsSaved = true;
    }
  }
  function load() {
    return loading ||= Promise.all([loadTransmitters(), loadStreams()])
      .then(() => { stations = M.buildStations(transmitters, streams); drawPins(); render(); })
      .catch(error => { console.warn('Weather radio stations failed:', error); if (!stations.length) U.setStatus($('wr-status'), 'Stations didn’t load. Turn the layer off and on to try again.', 'err'); })
      .finally(() => { loading = null; });
  }

  // ── Player ─────────────────────────────────────────────────────────────────
  const audio = new Audio();
  audio.preload = 'none';
  let current = null, state = 'idle', attempt = 0, timer = 0;   // idle, connecting, playing, retrying, failed
  let playingSince = 0;
  let linked = false;                          // One connection can report its failure several ways. Count it once.
  const busy = () => state !== 'idle' && state !== 'failed';

  function connect() {
    clearTimeout(timer);
    const station = current;
    linked = true;
    audio.src = station.stream.url;
    timer = setTimeout(dropped, CONNECT_MS);
    audio.play().catch(error => {
      if (station !== current || error.name === 'AbortError') return;
      if (error.name === 'NotSupportedError' || error.name === 'NotAllowedError') dropped(error);
    });
  }
  function listen(station) {
    if (!station?.stream) return;
    release();
    current = station; attempt = 0; playingSince = 0;
    if (!audio.canPlayType(/ogg/.test(station.stream.type) ? 'audio/ogg' : /aac/.test(station.stream.type) ? 'audio/aac' : 'audio/mpeg')) { setState('failed'); return; }
    setState('connecting'); connect();
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: station.name + ' weather radio', artist: station.call + ' · ' + station.freq + ' MHz' });
      for (const action of ['pause', 'stop']) try { navigator.mediaSession.setActionHandler(action, stop); } catch { /* not supported */ }
    }
  }
  /** Drop the connection too, so a stopped stream uses no data and restarts live. */
  function release() {
    clearTimeout(timer); linked = false;
    audio.pause(); audio.removeAttribute('src'); audio.load();
  }
  function stop() { state = 'idle'; release(); current = null; setState('idle'); }
  function dropped(error) {
    if (!busy() || !linked) return;
    release();
    if (playingSince && Date.now() - playingSince > HEALTHY_MS) attempt = 0;
    playingSince = 0;
    if (error?.name === 'NotAllowedError' || attempt >= RETRY_MS.length) { setState('failed'); return; }
    setState('retrying');
    timer = setTimeout(() => { if (state === 'retrying') connect(); }, RETRY_MS[attempt++]);
  }
  function setState(next) { state = next; renderPlayer(); syncButtons(); }
  audio.addEventListener('playing', () => { if (!current) return; clearTimeout(timer); playingSince ||= Date.now(); setState('playing'); });
  audio.addEventListener('waiting', () => { if (state === 'playing') { setState('connecting'); clearTimeout(timer); timer = setTimeout(dropped, CONNECT_MS); } });
  audio.addEventListener('error', () => { if (current && audio.hasAttribute('src')) dropped(); });
  // Unplugged headphones or a phone call pause it. Stop fully rather than fall behind the broadcast.
  audio.addEventListener('pause', () => { if (state === 'playing' && linked && !audio.ended) stop(); });
  audio.addEventListener('ended', () => { if (current) dropped(); });

  const bar = document.createElement('section');
  bar.id = 'wr-player'; bar.className = 'wr-player'; bar.hidden = true; bar.setAttribute('aria-label', 'Weather radio player');
  bar.innerHTML = '<button type="button" id="wr-bar-toggle"></button><div><strong id="wr-bar-name"></strong><small id="wr-bar-status" role="status"></small></div><button type="button" id="wr-bar-close" aria-label="Close weather radio">' + ICON.close + '</button>';
  document.body.appendChild(bar);
  $('wr-bar-toggle').addEventListener('click', () => { if (state === 'failed') listen(current); else stop(); });
  $('wr-bar-close').addEventListener('click', stop);

  function renderPlayer() {
    bar.hidden = !current;
    document.body.classList.toggle('radio-on', !!current);
    if (!current) return;
    bar.dataset.state = state;
    $('wr-bar-name').textContent = current.name + ' · ' + current.call;
    $('wr-bar-status').textContent = { connecting: 'Connecting…', playing: 'Live · ' + current.freq + ' MHz', retrying: 'No signal. Trying again…', failed: 'This stream isn’t playing right now.' }[state] || '';
    const toggle = $('wr-bar-toggle');
    toggle.innerHTML = state === 'failed' ? ICON.play : ICON.stop;
    toggle.setAttribute('aria-label', state === 'failed' ? 'Try again' : 'Stop weather radio');
  }

  // One button style for the popup and the list. It shows Stop while that station is playing.
  const button = station => '<button type="button" class="wr-listen" data-wr="' + esc(station.call) + '"></button>';
  function syncButtons() {
    document.querySelectorAll('.wr-listen').forEach(node => {
      const on = busy() && current?.call === node.dataset.wr;
      if (node.dataset.on === String(on)) return;
      node.dataset.on = String(on);
      node.classList.toggle('on', on);
      node.innerHTML = (on ? ICON.stop : ICON.play) + '<span>' + (on ? 'Stop' : 'Listen') + '</span>';
      const station = stations.find(s => s.call === node.dataset.wr);
      node.setAttribute('aria-label', (on ? 'Stop ' : 'Listen to ') + (station?.name || node.dataset.wr));
    });
  }
  function onListen(event) {
    const node = event.target.closest?.('.wr-listen');
    if (!node) return;
    event.preventDefault(); event.stopPropagation();
    if (busy() && current?.call === node.dataset.wr) stop();
    else {
      listen(stations.find(station => station.call === node.dataset.wr));
      // The player bar takes over from here. A phone has no room for both.
      if (AW.isPhone?.() && popup) map.closePopup(popup);
    }
  }

  // ── Map ────────────────────────────────────────────────────────────────────
  const visible = () => show === 'live' ? stations.filter(station => station.stream) : stations;
  function drawPins() {
    if (!active) return;
    layer ||= window.AWPointDensity.createLayer(map, {
      noun: 'radio stations', label: station => station.name + ' · ' + station.call + (station.stream ? ' · online' : ''),
      onSelect: (station, latlng) => openPopup(station, latlng)
    });
    layer.setData(visible().map(station => {
      const kind = station.stream ? 'live' : station.status === 'normal' ? 'plain' : 'trouble';
      return { id: station.call, lat: station.lat, lng: station.lng, record: station, color: COLORS[kind], priority: { live: 2, trouble: 1, plain: 0 }[kind] };
    }));
    if (!map.hasLayer(layer)) layer.addTo(map);
  }
  function openPopup(station, latlng) {
    const node = document.createElement('div');
    node.className = 'wr-popup';
    const shown = station.counties.slice(0, 14), more = station.counties.length - shown.length;
    const trouble = station.status === 'out' ? 'Out of service' : station.status === 'degraded' ? 'Degraded signal' : '';
    node.innerHTML = '<strong>' + esc(station.name) + '</strong><p>' + esc(station.call) + ' · ' + esc(station.freq) + ' MHz</p>' +
      (trouble ? '<p class="wr-trouble">' + trouble + (transmittersSaved ? ' as of ' + esc(transmittersSaved) : '') + '</p>' : '') +
      (station.stream ? button(station) : '<p class="wr-none">No online stream. ' + (station.status === 'out' ? '' : 'Tune a weather radio to ' + esc(station.freq) + ' MHz.') + '</p>') +
      '<dl>' + (shown.length ? '<dt>Covers</dt><dd>' + esc(shown.join(', ')) + (more > 0 ? ' and ' + more + ' more' : '') + '</dd>' : '') +
      (station.office ? '<dt>NWS office</dt><dd>' + esc(station.office) + '</dd>' : '') +
      (station.watts ? '<dt>Power</dt><dd>' + station.watts.toLocaleString('en-US') + ' watts</dd>' : '') +
      (station.stream?.by ? '<dt>Stream by</dt><dd>' + esc(station.stream.by) + '</dd>' : '') + '</dl>';
    node.addEventListener('click', onListen);
    popupStation = station;
    // Keep Listen clear of the product button and player bar: beside them on a wide map, below on a phone.
    const size = map.getSize(), player = document.getElementById('k-player'), wide = size.x > size.y;
    const room = AW.isPhone?.()
      ? { minWidth: 210, maxHeight: size.y - (wide ? 70 : 250), autoPanPaddingTopLeft: wide ? [player.offsetWidth + 8, 8] : [8, current ? 108 : 60], autoPanPaddingBottomRight: [60, wide ? 20 : player.offsetHeight + 26] }
      : { minWidth: 240, autoPanPaddingTopLeft: size.x > 700 ? [330, 16] : [12, 160], autoPanPaddingBottomRight: [76, 16] };
    popup = L.popup({ maxWidth: 300, ...room }).setLatLng(latlng || [station.lat, station.lng]).setContent(node).openOn(map);
    syncButtons();
  }

  // ── Layers card ────────────────────────────────────────────────────────────
  function render() {
    const options = $('wr-options');
    if (!options) return;
    options.hidden = !active || !stations.length;
    if (!active) { U.setStatus($('wr-status'), 'Off. Turn on to load stations.'); return; }
    if (!stations.length) { U.setStatus($('wr-status'), 'Loading stations…', 'busy'); return; }
    const online = stations.filter(station => station.stream), place = AW.getCityContext?.();
    U.setStatus($('wr-status'), online.length + ' of ' + stations.length.toLocaleString('en-US') + ' stations can be heard online' + (streamsSaved ? ' (saved list, may be out of date).' : '.'), streamsSaved ? '' : 'ok');
    if (!place || !online.length) return;
    $('wr-near-title').textContent = 'Closest to ' + place.city;
    const key = place.lat + ',' + place.lng + '|' + online.map(station => station.call).join();
    if ($('wr-near').dataset.key === key) return;
    $('wr-near').dataset.key = key;
    $('wr-near').innerHTML = M.nearest(online, place, 4).map(({ station, miles }) =>
      '<li><button type="button" class="wr-find" data-find="' + esc(station.call) + '"><strong>' + esc(station.name) + ' <em>' + Math.round(miles) + ' mi</em></strong><small>' + esc(station.call) + ' · ' + esc(station.freq) + ' MHz</small></button>' + button(station) + '</li>').join('');
    syncButtons();
  }
  function setActive(next) {
    active = next;
    $('btn-weatherradio')?.classList.toggle('on', active);
    if (active) { drawPins(); render(); load(); }
    else {
      if (layer) map.removeLayer(layer);
      if (popup && popupStation) map.closePopup(popup);
      popup = popupStation = null;
      render();
    }
    AWX.updateOverlayBadge?.();
  }

  $('btn-weatherradio')?.addEventListener('click', () => setActive(!active));
  U.segmented($('wr-show-row'), show, value => { show = value; U.store.set('radio.show', value); drawPins(); });
  $('hud-weatherradio')?.addEventListener('click', event => {
    onListen(event);
    const find = event.target.closest('.wr-find'), station = find && stations.find(s => s.call === find.dataset.find);
    if (!station) return;
    document.dispatchEvent(new CustomEvent('aw:focus-map'));
    map.setView([station.lat, station.lng], Math.max(map.getZoom(), 9), { animate: false });
    openPopup(station);
  });
  document.addEventListener('click', event => { if (active && event.target.closest?.('[data-k-open]')) render(); }, true);

  const mod = { id: 'weatherradio', isActive: () => active, refresh: force => (force || Date.now() - streamsAt > STREAMS_MAX_AGE ? load() : undefined), listen: call => listen(stations.find(station => station.call === call)), stop, getState: () => ({ state, call: current?.call || null }) };
  AWX.weatherRadio = mod;
  AWX.registerOverlay(mod);
  render();
})();
