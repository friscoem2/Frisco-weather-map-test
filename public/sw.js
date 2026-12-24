const CACHE='frisco-weather-webapp-v11-national-alerts';
const SHELL=[
  './','./index.html','./manifest.json','./css/styles.css','./css/webapp.css','./css/phone.css',
  './js/config.js','./js/request-policy.js','./js/viewport-wms.js','./js/point-density.js','./js/alerts-model.js',
  './js/app.js','./js/frisco/frisco-layers.js','./js/webapp.js','./js/layer-controls.js',
  './js/browser-tools.js','./js/pwa.js','./js/wx/wx-core.js','./js/wx/nexrad-decode.js',
  './js/wx/level2-render.js','./js/wx/level2-worker.js','./js/wx/level2.js','./js/wx/hrrr.js',
  './js/wx/overlays.js','./js/wx/wind.js','./js/wx/aircraft.js','./js/wx/hydrograph.js',
  './js/wx/weather-radio-model.js','./js/wx/weather-radio.js',
  './js/wx/radar-guide-model.js','./js/wx/radar-guide.js','./js/wx/storm-math.js','./js/wx/storm-tracker.js',
  './js/wx/storm-detect.js','./js/wx/storm-scan-model.js','./js/wx/storm-scan.js',
  './icons/icon-192.png','./icons/icon-512.png'
];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>(key.startsWith('aw-weather-shell-')||key.startsWith('frisco-weather-webapp-'))&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET')return;
  const url=new URL(req.url);
  // Live data and tiles never become a silent offline substitute for current weather.
  if(url.origin!==self.location.origin || url.pathname.includes('/api/') || url.pathname.includes('/data/'))return;
  const local=url.href.slice(self.registration.scope.length).split('?')[0];
  const isShell=SHELL.some(item=>item.replace(/^\.\//,'')===local);
  if(!isShell && req.mode!=='navigate')return;
  event.respondWith(fetch(req).then(response=>{
    if(response.ok && isShell){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(req,copy)).catch(()=>{});}
    return response;
  }).catch(async()=>{
    const cached=await caches.match(req,{ignoreSearch:true});
    if(cached)return cached;
    if(req.mode==='navigate')return caches.match(new URL('./index.html',self.registration.scope).href);
    return new Response('Offline',{status:503});
  }));
});
