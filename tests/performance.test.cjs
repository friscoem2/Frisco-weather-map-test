const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../public');
const {createUpstreamCache,validateUrl}=require('../lib/upstream-cache.cjs');
const pointModule={exports:{}};
vm.runInNewContext(fs.readFileSync(path.join(root,'js/point-density.js'),'utf8'),{module:pointModule,console,Map,Number,Math});
const {clusterPoints}=pointModule.exports;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const json=(data,extra={})=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json',...extra}});
const uri='https://api.weather.gov/alerts/active?status=actual';

test('20 simultaneous identical requests share one upstream call and subsequent requests hit the cache',async()=>{
 let calls=0;const cache=createUpstreamCache({spacingMs:0,fetch:async()=>{calls++;await pause(5);return json({features:[]});}});
 const responses=await Promise.all(Array.from({length:20},()=>cache.get(uri)));
 assert.equal(calls,1);assert(responses.every(result=>result.status===200));
 await cache.get(uri);assert.equal(calls,1);assert.equal(cache.stats().joined,19);assert.equal(cache.stats().hits,1);
});
test('expired metadata uses ETag revalidation and retains the cached body on 304',async()=>{
 let time=100000,calls=0;const cache=createUpstreamCache({spacingMs:0,now:()=>time,fetch:async(url,options)=>{calls++;if(calls===1)return json({value:7},{etag:'"version-1"','cache-control':'max-age=1'});assert.equal(options.headers['If-None-Match'],'"version-1"');return new Response(null,{status:304,headers:{'cache-control':'max-age=60'}});}});
 const first=await cache.get(uri);time+=2000;const second=await cache.get(uri);
 assert.equal(second.body.toString(),first.body.toString());assert.equal(second.headers['X-Cache'],'REVALIDATED');
 await cache.get(uri);assert.equal(calls,2);
});
test('403 establishes a service-wide cooldown instead of retrying every different URL',async()=>{
 let calls=0;const cache=createUpstreamCache({spacingMs:0,fetch:async()=>{calls++;return new Response('Blocked',{status:403});}});
 assert.equal((await cache.get(uri)).status,403);
 const result=await cache.get('https://api.weather.gov/radar/stations');
 assert.equal(result.status,429);assert.equal(calls,1);assert(Number(result.headers['Retry-After'])>=119);
});
test('Retry-After HTTP dates are respected',async()=>{
 const time=Date.UTC(2026,11,4,12);const cache=createUpstreamCache({spacingMs:0,now:()=>time,fetch:async()=>new Response('',{status:429,headers:{'Retry-After':new Date(time+180000).toUTCString()}})});
 const response=await cache.get(uri);assert.equal(response.headers['Retry-After'],'180');
});
test('stale alert data is explicitly identified, not represented as fresh after a failed revalidation',async()=>{
 let time=100000,calls=0;const cache=createUpstreamCache({spacingMs:0,now:()=>time,fetch:async()=>++calls===1?json({features:[{id:'test-alert'}]},{'cache-control':'max-age=1'}):new Response('',{status:503})});
 await cache.get(uri);time+=2000;const response=await cache.get(uri);
 assert.equal(response.status,200);assert.equal(response.headers['X-Cache-Stale'],'1');assert.equal(response.headers['Cache-Control'],'no-store');assert.match(response.body.toString(),/test-alert/);
});
test('a concurrent successful request does not cancel an existing cooldown',async()=>{
 const cache=createUpstreamCache({spacingMs:0,concurrency:2,fetch:async url=>{if(url.includes('alerts')){await pause(10);return new Response('',{status:403});}await pause(25);return json({features:[]});}});
 await Promise.all([cache.get(uri),cache.get('https://api.weather.gov/radar/stations')]);
 assert.equal((await cache.get('https://api.weather.gov/points/33,-97')).status,429);
 assert.equal(cache.stats().upstream,2);
});
test('one aborted subscriber does not cancel a request still needed by another client',async()=>{
 let calls=0;const cache=createUpstreamCache({spacingMs:0,fetch:async()=>{calls++;await pause(5);return json({ok:true});}}),controller=new AbortController();
 const first=cache.get(uri,{signal:controller.signal}),second=cache.get(uri);controller.abort();
 await assert.rejects(first,{name:'AbortError'});assert.equal((await second).status,200);assert.equal(calls,1);
});
test('an obsolete queued request is discarded, and a new subscriber can request the same key',async()=>{
 let calls=0;const cache=createUpstreamCache({spacingMs:0,fetch:async()=>{calls++;return json({ok:true});}}),controller=new AbortController();
 const first=cache.get(uri,{signal:controller.signal});controller.abort();const second=cache.get(uri);
 await assert.rejects(first,{name:'AbortError'});assert.equal((await second).status,200);assert.equal(calls,1);
});
test('cache memory and entry count stay bounded',async()=>{
 const cache=createUpstreamCache({spacingMs:0,maxBytes:10,maxEntries:2,fetch:async()=>new Response('123456')});
 await cache.get(uri);await cache.get('https://api.weather.gov/radar/stations');
 assert.equal(cache.stats().entries,1);assert(cache.stats().bytes<=10);
});
test('only known HTTPS read endpoints are proxied; redirects are disabled',async()=>{
 for(const url of ['http://api.weather.gov/alerts/active','https://127.0.0.1/private','https://api.weather.gov:444/alerts/active','https://user:secret@api.weather.gov/alerts/active','https://api.weather.gov/admin','https://opengeo.ncep.noaa.gov/geoserver/conus/ows?request=Delete','https://opengeo.ncep.noaa.gov/geoserver/conus/ows?request=GetMap&width=9000'])assert.throws(()=>validateUrl(url));
 assert.equal(validateUrl('https://api.weather.gov/gridpoints/FWD/80,100/stations').hostname,'api.weather.gov');
 const cache=createUpstreamCache({spacingMs:0,fetch:async(url,options)=>{assert.equal(options.redirect,'error');assert.match(options.headers['User-Agent'],/FriscoWeatherMap/);return json({ok:true});}});
 await cache.get(uri);
});
test('WMS cache-busters and parameter-name case do not defeat the cache',()=>{
 const a=validateUrl('https://opengeo.ncep.noaa.gov/geoserver/conus/ows?REQUEST=GetMap&LAYERS=conus_bref_qcd&_=1').href;
 const b=validateUrl('https://opengeo.ncep.noaa.gov/geoserver/conus/ows?layers=conus_bref_qcd&request=GetMap&_=999').href;
 assert.equal(a,b);
});
test('10,000 visible points produce at most 140 map symbols without discarding records',()=>{
 const points=Array.from({length:10000},(_,i)=>({id:String(i),lat:Math.floor(i/100)*10,lng:(i%100)*10,record:i,color:'#00ff00'}));
 const result=clusterPoints(points,p=>({x:p.lng,y:p.lat}));
 assert(result.groups.length<=140);assert.equal(result.groups.reduce((sum,group)=>sum+group.items.length,0),10000);assert.equal(result.total,10000);
});
test('flood groups retain the most severe status color',()=>{
 const result=clusterPoints([{lat:1,lng:1,color:'green',priority:1},{lat:2,lng:2,color:'red',priority:4},{lat:3,lng:3,color:'purple',priority:5}],p=>({x:p.lng,y:p.lat}));
 assert.equal(result.groups.length,1);assert.equal(result.groups[0].color,'purple');
});
test('offscreen and invalid points do not create map symbols',()=>{
 const result=clusterPoints([{lat:1,lng:1},{lat:900,lng:900},{lat:NaN,lng:0}],p=>({x:p.lng,y:p.lat}),{visible:p=>p.x<100&&p.y<100});
 assert.equal(result.total,1);
});
test('shared overlay refresh calls only modules that are On',async()=>{
 let on=0,off=0;const window={AW:{map:{}},AWRequests:{fetch}};
 const context=vm.createContext({window,document:{getElementById:()=>null},L:{ImageOverlay:{extend:()=>function(){}}},console,URL,AbortController,setTimeout,clearTimeout,fetch,Promise});
 vm.runInContext(fs.readFileSync(path.join(root,'js/wx/wx-core.js'),'utf8'),context);
 window.AWX.registerOverlay({id:'on',isActive:()=>true,refresh:()=>{on++;}});
 window.AWX.registerOverlay({id:'off',isActive:()=>false,refresh:()=>{off++;}});
 await window.AWX.refreshAll(true);assert.equal(on,1);assert.equal(off,0);
});
test('off gauges, cameras, snapshots, and radar-station layers make no data requests',async()=>{
 const source=fs.readFileSync(path.join(root,'js/app.js'),'utf8');let calls=0;
 const context=vm.createContext({layersOn:{riverGauges:false,cameras:false},dopplerStationsOn:false,txdotCurrentDistrict:'TX',txdotSetActiveDistrictButton:()=>{},fetch:()=>{calls++;throw Error('Off layer requested data');}});
 for(const [start,end] of [['async function loadRiverGaugeLayer(','function setRiverGaugeButtonState'],['async function loadLiveDopplerStations(','function toggleDopplerStations'],['async function txdotLoadDefaultDistricts(','async function txdotLoadSingleDistrict'],['async function txdotLoadSingleDistrict(','function txdotCameraLatLng'],['async function txdotFetchSnapshot(','async function txdotRefreshSingle']]){
   const i=source.indexOf(start),j=source.indexOf(end,i+start.length);assert(i>=0&&j>i,start);const code=source.slice(i,j).trim();const fn=vm.runInContext('('+code+')',context);await fn('test');
 }
 assert.equal(calls,0);
});
