/* Touchscreen shell. Existing DOM controls are moved, never duplicated, so the
   original weather modules retain ownership of data and layer state. */
(function () {
  'use strict';
  if (!document.documentElement.classList.contains('webapp-mode')) return;

  const paths = {
    radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12 18.4 5.6M12 3v2M3 12h2M12 19v2M19 12h2"/><circle cx="12" cy="12" r="1"/>',
    map: '<path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2V5ZM9 3v16M15 5v16"/>',
    layers: '<path d="m12 3 10 6-10 6L2 9l10-6ZM3 13l9 5 9-5M3 17l9 5 9-5"/>',
    weather: '<path d="M7 18a4 4 0 1 1 .4-8 6 6 0 0 1 11.4 1A3.5 3.5 0 0 1 18.5 18H7Z"/><path d="M6 3v2M2 7l2 1M11 2l-1 2"/>',
    alerts: '<path d="m12 3 10 18H2L12 3ZM12 9v5M12 17h.01"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    home: '<path d="m3 10 9-7 9 7M5 9v12h14V9M9 21v-7h6v7"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    chevron: '<path d="m9 5 7 7-7 7"/>',
    location: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
    settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="16" cy="17" r="3"/>',
    refresh: '<path d="M20 8a8 8 0 1 0 .5 7M20 3v5h-5"/>',
    split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
    play: '<path d="m8 5 11 7-11 7V5Z"/>',
    pause: '<path d="M8 5v14M16 5v14"/>'
  };
  const icon = name => '<svg class="k-icon" viewBox="0 0 24 24" aria-hidden="true">' + paths[name] + '</svg>';
  const root = document.createElement('div');
  root.id = 'webapp-shell';
  root.className = 'webapp-ui';
  root.innerHTML = `
    <header class="k-header">
      <div class="k-brand">${icon('radar')}<div class="k-wordmark">AW<span> WEATHER</span><small>WEATHER MAP</small></div></div>
      <button class="k-place" id="k-place" type="button" aria-label="Change weather location">
        <span><strong id="k-city">Frisco, TX</strong><small>Local weather & radar</small></span>${icon('chevron')}
      </button>
      <button class="k-header-weather" id="k-header-weather" type="button" aria-label="Open current conditions">
        ${icon('weather')}<span class="k-temp" id="k-temperature">—</span><span class="k-weather-caption" id="k-weather-caption">Loading conditions</span>
      </button>
      <div class="k-clock"><strong id="k-clock-time"></strong><small id="k-clock-date"></small></div>
    </header>
    <button class="k-product" id="k-product" type="button" aria-label="Choose radar product">
      ${icon('radar')}<span><strong id="k-product-name">Base reflectivity</strong><small id="k-product-source">NWS radar</small></span>${icon('chevron')}
    </button>
    <button class="k-product right" id="k-product-right" type="button" aria-label="Choose radar product for the second map" hidden>
      ${icon('radar')}<span><strong id="k-product-right-name"></strong><small id="k-product-right-source"></small></span>${icon('chevron')}
    </button>
    <div class="k-map-actions" role="group" aria-label="Map navigation">
      <button class="k-square" id="k-zoom-in" type="button" aria-label="Zoom in">${icon('plus')}</button>
      <button class="k-square" id="k-zoom-out" type="button" aria-label="Zoom out">${icon('minus')}</button>
      <button class="k-square" id="k-home" type="button" aria-label="Return to selected city">${icon('home')}</button>
    </div>
    <section class="k-player" id="k-player" aria-label="Radar animation"></section>
    <button class="k-backdrop" id="k-backdrop" type="button" tabindex="-1" aria-label="Close panel"></button>
    <section class="k-sheet" id="webapp-sheet" role="dialog" aria-modal="false" aria-labelledby="k-sheet-title" aria-describedby="k-sheet-subtitle" aria-hidden="true" inert>
      <div class="k-sheet-head">
        <div><h1 id="k-sheet-title">Radar</h1><p id="k-sheet-subtitle">Choose what appears on the map</p></div>
        <button class="k-square k-sheet-close" id="k-sheet-close" type="button" aria-label="Close panel">${icon('close')}</button>
      </div>
      <div class="k-sheet-body" id="k-sheet-body">
        <div class="k-page" data-k-page="radar" hidden><div class="k-pane-switch" id="k-pane-switch" role="group" aria-label="Map to change" hidden><button type="button" data-k-pane="left"><span id="k-pane-left"></span><small id="k-pane-left-product"></small></button><button type="button" data-k-pane="right"><span id="k-pane-right"></span><small id="k-pane-right-product"></small></button></div><p class="k-note" id="k-radar-explanation">Choose a product here. Play and Live stay on the map.</p></div>
        <div class="k-page" data-k-page="layers" hidden><p class="k-note">Tap a group to expand it. Highlighted buttons are on.</p></div>
        <div class="k-page" data-k-page="weather" hidden></div>
        <div class="k-page" data-k-page="alerts" hidden>
          <div class="k-alert-status" id="k-alert-status" role="status">Checking warnings and watches…</div>
          <div class="k-section-title">Show polygons on the map</div><div class="k-alert-options" id="k-alert-options"></div>
          <div class="wx-seg k-alert-scope" id="k-alert-scope" role="group" aria-label="Alerts to list"><button type="button" class="on" data-alert-scope="near"></button><button type="button" data-alert-scope="national">Nationwide</button></div>
        </div>
        <div class="k-page" data-k-page="more" hidden>
          <div class="k-menu-grid">
            <button class="k-menu-tile" type="button" data-k-open="location">${icon('location')}Change location</button>
            <button class="k-menu-tile" type="button" data-k-open="settings">${icon('settings')}Map settings</button>
            <button class="k-menu-tile" type="button" id="k-compare">${icon('split')}<span id="k-compare-label">Compare radar</span></button>
            <button class="k-menu-tile" type="button" id="k-refresh">${icon('refresh')}<span id="k-refresh-label">Refresh weather</span></button>
          </div>
          <div class="k-section-title">About this view</div>
          <p class="k-note">Built for the touchscreen. Drag the map to pan, pinch to zoom<span class="k-zoom-hint">, or use the + and − buttons</span>. All secondary controls are in these panels.</p>
          <p class="k-note" id="k-network-note">Weather feeds require an internet connection.</p>
        </div>
        <div class="k-page" data-k-page="location" hidden><p class="k-note">Search a city, or use device location if your browser allows it. Save a startup city in Map settings.</p></div>
        <div class="k-page" data-k-page="settings" hidden></div>
      </div>
    </section>
    <nav class="k-nav" aria-label="Weather map navigation">
      ${[['map','Map'],['radar','Radar'],['layers','Layers'],['weather','Weather'],['alerts','Alerts'],['more','More']].map(([name,label]) =>
        '<button type="button" data-k-open="' + name + '" aria-pressed="' + (name === 'map') + '"' + (name === 'map' ? '' : ' aria-haspopup="dialog" aria-controls="webapp-sheet"') + '>' + icon(name) + '<span>' + label + '</span>' + (name === 'alerts' ? '<span class="k-nav-count" id="k-alert-count"></span>' : '') + '</button>'
      ).join('')}
    </nav>`;
  document.body.appendChild(root);

  const byId = id => document.getElementById(id);
  const pageNode = name => root.querySelector('[data-k-page="' + name + '"]');
  const move = (id, parent) => { const node = byId(id); if (node) parent.appendChild(node); };
  move('hud-radar', pageNode('radar'));
  move('right-stack', pageNode('layers'));
  move('hud-cond', pageNode('weather'));
  move('hud-alerts', pageNode('alerts'));
  move('location-panel', pageNode('location'));
  move('settings-panel', pageNode('settings'));
  move('btn-warnings', byId('k-alert-options'));
  move('btn-watches', byId('k-alert-options'));
  move('refl-loop-row', byId('k-player'));
  move('refl-loop-loader', byId('k-player'));
  // One readable status beside Play. The original label stays in the page as the detailed source.
  const loopStatus = document.createElement('div');
  loopStatus.className = 'k-loop-status';
  loopStatus.innerHTML = '<strong id="k-loop-title"></strong><small id="k-loop-note"></small><div class="k-dots" id="k-loop-dots" role="img"></div>';
  byId('refl-loop-play')?.after(loopStatus);
  if (byId('refl-loop-live')) byId('refl-loop-live').innerHTML = '<i aria-hidden="true"></i>Live';
  const radarStatus = document.querySelector('#hud-radar .radar-status');
  if (radarStatus) byId('k-player').appendChild(radarStatus);

  const labels = {
    'rmode-live':'Live', 'rmode-level2':'Level II', 'rmode-hrrr':'Forecast',
    'rtype-refl':'Base reflectivity', 'rtype-srbref':'Super-resolution',
    'rtype-comp':'Composite', 'rtype-vel':'Velocity', 'rtype-hydro':'Hydro class',
    'rtype-etop':'Echo tops', 'rtype-ptype':'Precipitation type'
  };
  Object.entries(labels).forEach(([id,label]) => { if (byId(id)) byId(id).textContent = label; });
  const settingsLabels = [['#settings-panel .setting-row:first-of-type > span','Dark basemap'],['label[for="settings-alert-radius"]','Nearby alert radius'],['label[for="set-my-city-input"]','Startup city']];
  settingsLabels.forEach(([selector,label]) => { const node=document.querySelector(selector); if(node)node.textContent=label; });
  const aircraftNote=document.querySelector('#hud-aircraft .city-layer-note');
  if(aircraftNote)aircraftNote.textContent='Live aircraft uses the hosted OpenSky connection. Updates pause when the browser tab is hidden.';
  // HUD headings remain real accordion controls, with keyboard access added.
  root.querySelectorAll('#right-stack .hud-head').forEach(head => {
    head.setAttribute('role','button'); head.tabIndex = 0;
    head.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); head.click(); }
    });
    const card = head.closest('.hud');
    const syncExpanded = () => head.setAttribute('aria-expanded', String(!card.classList.contains('collapsed')));
    new MutationObserver(syncExpanded).observe(card,{attributes:true,attributeFilter:['class']});
    syncExpanded();
  });

  const metadata = {
    radar:['Radar','Choose what appears on the map'],
    layers:['Overlays & tools','Turn layers on, then refresh them here'],
    weather:['Current conditions','Latest available NWS observation'],
    alerts:['Alerts','NWS warnings and watches near your city and nationwide'],
    more:['More','Location, display preferences, and refresh'],
    location:['Change location','Search another city'],
    settings:['Map settings','Make the map work for you']
  };
  // One media query decides what counts as a phone: the one on the stylesheet link in index.html.
  const phone = window.matchMedia(byId('phone-css')?.media || 'not all');
  if (window.AW) window.AW.isPhone = () => phone.matches;
  let activePage = 'map';
  let lastTrigger = null;
  let syncing = false;
  const sheet = byId('webapp-sheet');
  const nav = root.querySelector('.k-nav');
  const mapControls = [root.querySelector('.k-map-actions'), byId('k-product'), byId('k-product-right'), byId('k-player'), root.querySelector('.k-header')];
  ['city-search-input','set-my-city-input','cam-search'].forEach(id => {
    const field=byId(id); if(field)field.setAttribute('aria-label',{'city-search-input':'City and state','set-my-city-input':'Startup city and state','cam-search':'Search cameras'}[id]);
  });

  // Split view: each map has its own radar product, and the Radar panel changes one map at a time.
  const panes = window.AW?.radarPanes;
  const stacked = window.matchMedia('(max-aspect-ratio: 1/1)');
  const paneName = pane => (stacked.matches ? {left:'Top map',right:'Bottom map'} : {left:'Left map',right:'Right map'})[pane];
  const products={reflectivity:'Base reflectivity',srbref:'Super-resolution',composite:'Composite reflectivity',velocity:'Velocity',hclass:'Hydro class',echotops:'Echo tops',ptype:'Precipitation type',level2:'Level II radar',hrrr:'Forecast radar'};
  const level2Products={REF:'Reflectivity',VEL:'Velocity',RHO:'Correlation coefficient',ZDR:'Differential reflectivity'};
  const loopTypes=['reflectivity','srbref','composite','velocity','hclass','echotops','ptype'];
  function describePane(pane) {
    const type=panes?.type(pane) || 'reflectivity', site=window.AW?.getSelectedStation()?.id?.toUpperCase();
    // Level II and Forecast are not on the player's clock, so their button carries the time.
    const scan=type==='level2'?window.AWX?.level2?.getTime():null, hour=type==='hrrr'?window.AWX?.hrrr?.getFrame(pane):null;
    return {
      name:type==='level2' ? level2Products[window.AWX?.level2?.getMoment(pane)] || products.level2 : products[type] || 'Radar',
      source:type==='hrrr' ? 'HRRR'+(hour?.ms ? ' · '+shortClock(hour.ms) : hour ? ' · '+hour.hour+' h ahead' : '')
        : [type==='level2'?'Level II':'NWS radar',['velocity','hclass','srbref','level2'].includes(type) && site,scan && (Date.now()-scan>43200000?new Date(scan).toLocaleDateString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',year:'numeric'})+', ':'')+shortClock(scan)].filter(Boolean).join(' · ')
    };
  }
  function syncPanes() {
    const split=!!panes?.split(), control=panes?.control() || 'left', radarOpen=activePage==='radar';
    document.body.dataset.kPane=control;
    document.body.classList.toggle('k-radar-open',radarOpen);
    byId('k-product-right').hidden=!split;
    byId('k-pane-switch').hidden=!split;
    for (const pane of ['left','right']) {
      const {name,source}=describePane(pane), id=pane==='left'?'k-product':'k-product-right';
      write(id+'-name',name); write(id+'-source',source);
      write('k-pane-'+pane,paneName(pane)); write('k-pane-'+pane+'-product',name);
      byId(id).setAttribute('aria-label',(split?paneName(pane)+' radar product: ':'Radar product: ')+name+'. Change');
      byId('k-pane-switch').querySelector('[data-k-pane="'+pane+'"]').classList.toggle('on',pane===control);
    }
    if (radarOpen) {
      write('k-sheet-title',split?paneName(control):metadata.radar[0]);
      write('k-sheet-subtitle',split?'Choose the radar for this map':metadata.radar[1]);
    }
  }

  function setPage(name, trigger) {
    if (name !== 'map' && !metadata[name]) return;
    const open = name !== 'map';
    if (open && trigger && !sheet.contains(trigger)) lastTrigger = trigger;
    activePage = name;
    document.body.classList.toggle('k-sheet-open',open);
    sheet.inert = !open;
    sheet.classList.remove('tall');
    sheet.setAttribute('aria-hidden',String(!open));
    mapControls.forEach(node => { if (node) node.inert = open; });
    ['map','compare-map'].forEach(id => { if (byId(id)) byId(id).inert = open; });
    root.querySelectorAll('[data-k-page]').forEach(node => { node.hidden = node.dataset.kPage !== name; });
    nav.querySelectorAll('button').forEach(button => {
      const selected = button.dataset.kOpen === name || (button.dataset.kOpen === 'more' && ['location','settings'].includes(name));
      button.setAttribute('aria-pressed',String(selected));
    });
    if (open) {
      byId('k-sheet-title').textContent = metadata[name][0];
      byId('k-sheet-subtitle').textContent = metadata[name][1];
      byId('k-sheet-body').scrollTop = 0;
      if (name === 'settings') window.AW?.webapp?.syncSettings();
      if (name === 'alerts') window.AW?.webapp?.showAlerts();
      if (name === 'location' || name === 'settings') {
        const panel = byId(name === 'location' ? 'location-panel' : 'settings-panel');
        panel.setAttribute('aria-hidden','false');
      }
      byId('k-sheet-close').focus({preventScroll:true});
    } else {
      ['location-panel','settings-panel'].forEach(id => byId(id)?.setAttribute('aria-hidden','true'));
      if (lastTrigger?.isConnected && !lastTrigger.inert) lastTrigger.focus({preventScroll:true});
      window.AW?.map?.invalidateSize({pan:false});
    }
    syncSummary();
  }

  root.querySelectorAll('[data-k-open]').forEach(button => {
    button.addEventListener('click',event => {
      event.stopPropagation();
      const next = button.dataset.kOpen;
      setPage(next === activePage ? 'map' : next,button);
    });
  });
  byId('k-place').addEventListener('click',event => { event.stopPropagation(); setPage('location',event.currentTarget); });
  byId('k-header-weather').addEventListener('click',event => { event.stopPropagation(); setPage('weather',event.currentTarget); });
  const openPane = pane => event => { event.stopPropagation(); panes?.setControl(pane); setPage('radar',event.currentTarget); };
  byId('k-product').addEventListener('click',openPane('left'));
  byId('k-product-right').addEventListener('click',openPane('right'));
  byId('k-pane-switch').addEventListener('click',event => {
    const button=event.target.closest('[data-k-pane]');
    if (!button) return;
    panes?.setControl(button.dataset.kPane);
    byId('k-sheet-body').scrollTop=0;
    syncSummary();
  });
  byId('k-sheet-close').addEventListener('click',() => setPage('map'));
  // On a phone the Radar panel opens over part of the map, then grows once you scroll into it.
  byId('k-sheet-body').addEventListener('scroll',event => { if (event.currentTarget.scrollTop > 24) sheet.classList.add('tall'); },{passive:true});
  byId('k-backdrop').addEventListener('click',() => setPage('map'));
  byId('k-zoom-in').addEventListener('click',() => window.AW?.map?.zoomIn());
  byId('k-zoom-out').addEventListener('click',() => window.AW?.map?.zoomOut());
  byId('k-home').addEventListener('click',() => {
    const ctx = window.AW?.getCityContext();
    if (ctx) window.AW.map.setView([ctx.lat,ctx.lng],12);
  });
  byId('k-compare').addEventListener('click',event => {
    event.stopPropagation(); byId('btn-split')?.click(); setPage('map');
  });
  byId('k-refresh').addEventListener('click',() => {
    byId('top-refresh-btn')?.click();
    byId('k-refresh-label').textContent = 'Refresh requested';
    setTimeout(() => { byId('k-refresh-label').textContent = 'Refresh weather'; },1800);
  });
  document.addEventListener('keydown',event => {
    if (activePage === 'map') return;
    if (event.key === 'Escape') { event.preventDefault(); setPage('map'); return; }
    // Keep keyboard navigation in the sheet and persistent navigation.
    if (event.key === 'Tab') {
      const focusable = [...sheet.querySelectorAll('button,input,select,a[href],[tabindex="0"]'),...nav.querySelectorAll('button')]
        .filter(node => !node.disabled && !node.closest('[hidden]') && node.getClientRects().length);
      const first = focusable[0], last = focusable[focusable.length-1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  });
  // Reuse map-triggered layer drawers (stations, river gauges, aircraft).
  const oldDrawer = byId('right-drawer');
  new MutationObserver(() => {
    if (oldDrawer.classList.contains('open')) {
      oldDrawer.classList.remove('open'); oldDrawer.setAttribute('aria-hidden','true');
      if (activePage !== 'layers') setPage('layers');
    }
  }).observe(oldDrawer,{attributes:true,attributeFilter:['class']});

  function text(id) { return (byId(id)?.textContent || '').trim(); }
  function write(id,value) { const node=byId(id); if (node && node.textContent !== value) node.textContent=value; }
  function syncPlaybackControls(playback) {
    if(!playback)return;
    const play=byId('refl-loop-play'),live=byId('refl-loop-live');
    const label=playback.starting?'Cancel':playback.playing?'Pause':'Play';
    if(play && (play.dataset.kPlaybackLabel!==label || !play.querySelector('svg'))){
      play.innerHTML=icon(playback.starting?'close':playback.playing?'pause':'play')+'<span>'+label+'</span>';
      play.dataset.kPlaybackLabel=label;
    }
    play?.setAttribute('aria-label',playback.starting?'Cancel radar loading':playback.playing?'Pause radar animation':playback.paused?'Resume radar animation':'Play recent radar');
    const isLive=!playback.playing && !playback.paused && !playback.starting;
    live?.classList.toggle('on',isLive);
    live?.setAttribute('aria-pressed',String(isLive));
  }
  function describePlayback(playback, detail, clock, only = '') {
    if (playback.starting) return {title:'Loading…',note:'',frame:-1};
    if ((playback.playing || playback.paused) && playback.frameMs) return {title:clock(playback.frameMs),note:only,frame:playback.index};
    if (/unavailable|stopped|retained/i.test(detail)) return {title:'Latest radar',note:'Frames didn’t load',frame:-1};
    return {title:'Latest radar',note:playback.updatedAt?'Updated '+clock(playback.updatedAt):'',frame:-1};
  }
  const shortClock = ms => new Date(ms).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'});
  function syncLoopStatus(playback) {
    if (!playback) return;
    const status=describePlayback(playback,text('refl-loop-label'),shortClock,playback.only?paneName(playback.only)+' only':''),dots=byId('k-loop-dots');
    write('k-loop-title',status.title); write('k-loop-note',status.note);
    const key=status.frame<0?'':status.frame+'/'+playback.total;
    if (!dots || dots.dataset.key===key) return;
    dots.dataset.key=key; dots.hidden=!key;
    dots.innerHTML=key?Array.from({length:playback.total},(_,i)=>'<i'+(i===status.frame?' class="now"':'')+'></i>').join(''):'';
    dots.setAttribute('aria-label',key?'Frame '+(status.frame+1)+' of '+playback.total:'');
  }
  function syncSummary() {
    if (syncing) return;
    syncing = true;
    try {
      const ctx = window.AW?.getCityContext();
      if (ctx) write('k-city',[ctx.city,ctx.state].filter(Boolean).join(', '));
      write('k-temperature',text('c-temp').replace(/\s/g,'') || '—');
      const description=text('c-desc').split(' · SRC:')[0];
      const sentence=description.toLowerCase().replace(/(^|[.!?]\s+)[a-z]/g,c=>c.toUpperCase());
      write('k-weather-caption',sentence || 'Conditions unavailable');
      syncPanes();
      const type=panes?.type() || 'reflectivity';
      const explanations={reflectivity:'Precipitation intensity. Play animates recent radar; Live returns to the latest view.',srbref:'A more detailed view from the selected radar station. Tap a station on the map to change it.',composite:'The strongest radar returns across multiple heights. Useful for the broader storm picture.',velocity:'Motion toward and away from the selected radar station. Tap a station on the map to change it.',hclass:'Radar estimates of precipitation and other particles. Use Inspect to identify a color on the map.',echotops:'Estimated height of radar echoes, useful for seeing taller storm cells.',ptype:'Estimated precipitation type. Open the legend below to interpret the colors.',level2:'Detailed NEXRAD data from the selected station. Initial downloads can take longer.',hrrr:'A model forecast, not observed radar. Use the hour slider to look ahead.'};
      write('k-radar-explanation',explanations[type] || 'Choose a radar product.');
      byId('k-player').hidden = !(loopTypes.includes(panes?.type('left') || 'reflectivity') || (panes?.split() && loopTypes.includes(panes.type('right'))));
      const playback=window.AW?.webapp?.getPlayback?.();
      syncPlaybackControls(playback); syncLoopStatus(playback);
      write('k-compare-label',document.body.classList.contains('split-view')?'Close comparison':'Compare radar');
      const alerts=window.AW?.webapp?.getAlerts();
      if (alerts) {
        const count=alerts.warnings+alerts.watches;
        write('k-alert-count',alerts.updatedAt && count>0 ? String(count) : '');
        write('k-alert-status',window.AlertsModel.status(alerts));
        document.querySelectorAll('[data-alert-scope]').forEach(button=>button.classList.toggle('on',button.dataset.alertScope===alerts.listScope));
        document.querySelector('[data-alert-scope="near"]').textContent='Near '+alerts.city;
      }
      root.querySelectorAll('button[aria-pressed]').forEach(button => {
        if (button.closest('.k-nav')) return;
        button.setAttribute('aria-pressed',String(button.classList.contains('on')));
      });
      root.querySelectorAll('.rtype-btn, .city-layer-btn, .menu-toggle-btn, .wx-seg button').forEach(button => {
        const pressed=String(button.classList.contains('on'));
        if(button.getAttribute('aria-pressed')!==pressed) button.setAttribute('aria-pressed',pressed);
      });
    } finally { syncing=false; }
  }
  const watchedIds=['c-temp','c-desc','hud-cond','hud-radar','warning-count-badge','watch-count-badge','refl-loop-row','right-stack'];
  let pendingSummary=false;
  const updateSoon=()=>{
    if(pendingSummary)return; pendingSummary=true;
    requestAnimationFrame(()=>{pendingSummary=false;syncSummary();});
  };
  const observer=new MutationObserver(updateSoon);
  watchedIds.forEach(id=>{ if(byId(id))observer.observe(byId(id),{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class']}); });
  document.addEventListener('aw:alertschange',updateSoon);
  byId('k-alert-scope').addEventListener('click',event=>{ const scope=event.target.closest('[data-alert-scope]')?.dataset.alertScope; if(scope)window.AW?.webapp?.setAlertScope(scope); });
  document.addEventListener('aw:radar-product',updateSoon);
  stacked.addEventListener?.('change',updateSoon);
  document.addEventListener('aw:focus-map',()=>setPage('map'));
  const updateClock=()=>{
    const now=new Date();
    write('k-clock-time',now.toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'}));
    write('k-clock-date',now.toLocaleDateString('en-US',{timeZone:'America/Chicago',weekday:'short',month:'short',day:'numeric'}));
  };
  const networkNote=()=>write('k-network-note',navigator.onLine?'Weather feeds require an internet connection.':'This browser is offline. Weather and radar may be out of date.');
  window.addEventListener('online',networkNote); window.addEventListener('offline',networkNote);
  window.addEventListener('resize',()=>window.AW?.map?.invalidateSize({pan:false}));
  // The phone layout docks the player to the menu and keeps map credits and popups above it.
  if (window.ResizeObserver) new ResizeObserver(()=>document.documentElement.style.setProperty('--k-player-h',byId('k-player').offsetHeight+'px')).observe(byId('k-player'));
  window.AW?.map?.on('zoomend',()=>{
    byId('k-zoom-in').disabled=window.AW.map.getZoom()>=window.AW.map.getMaxZoom();
    byId('k-zoom-out').disabled=window.AW.map.getZoom()<=window.AW.map.getMinZoom();
  });
  updateClock(); setInterval(updateClock,30000); networkNote(); syncSummary();
  if (!window.AW?.map) {
    const error=document.createElement('p'); error.className='k-error';
    error.textContent='The map could not start. Check the internet connection, then reload this page.';
    root.appendChild(error);
  } else requestAnimationFrame(()=>window.AW.map.invalidateSize({pan:false}));
})();
