'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {fixture}=require('./leaflet-fixture.cjs');
const source=fs.readFileSync(path.resolve(__dirname,'../public/js/app.js'),'utf8');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function extract(name){const match=source.match(new RegExp('(?:async )?function '+name+'\\([^\\n]*\\) \\{[\\s\\S]*?\\n\\}', 'm'));assert.ok(match,name);return match[0];}
const select=vm.runInNewContext('('+extract('selectConditionsObservation')+')',{fetch,Date,Set,Number,Error});
const now=Date.parse('2026-12-04T20:03:00Z');
const stations=Array.from({length:8},(_,i)=>({id:'https://api.weather.gov/stations/K'+i,properties:{stationIdentifier:'K'+i}}));
const data=(temperature=10,extra={})=>({timestamp:new Date(now-600000).toISOString(),temperature:{value:temperature},windSpeed:{value:0},relativeHumidity:{value:50},barometricPressure:{value:100000},...extra});
const response=(properties,status=200)=>new Response(JSON.stringify({properties}),{status});

test('skip the empty KADS-style observation and display the next complete station',async()=>{
  const calls=[];
  const result=await select(stations,null,{now,request:async url=>{calls.push(url);return response(calls.length===1?data(null,{windSpeed:{value:null},relativeHumidity:{value:null},barometricPressure:{value:null}}):data(0));}});
  assert.equal(result.stationId,'K1');assert.equal(result.data.temperature.value,0);assert.equal(calls.length,2);
});
test('fallback is capped at five observations even with a long station list',async()=>{
  let calls=0;
  await assert.rejects(select(stations,null,{now,request:async()=>{calls++;return response(data(null));}}),/five nearest/);
  assert.equal(calls,5);
});
test('403 or 429 stops station fallback immediately',async()=>{
  for(const status of [403,429,503]) {
    let calls=0;
    await assert.rejects(select(stations,null,{now,request:async()=>{calls++;return response({},status);}}),new RegExp('HTTP '+status));
    assert.equal(calls,1);
  }
});
test('remembered working station avoids rescanning missing-value stations',async()=>{
  const calls=[];
  const result=await select(stations,null,{now,preferred:stations[3].id,request:async url=>{calls.push(url);return response(data());}});
  assert.equal(result.stationId,'K3');assert.equal(calls.length,1);
});
test('recent partial observation is preferred to an old complete one',async()=>{
  let calls=0;
  const result=await select(stations.slice(0,2),null,{now,request:async()=>response(++calls===1?data(10,{timestamp:new Date(now-7200000).toISOString()}):data(11,{windSpeed:{value:null}}))});
  assert.equal(result.stationId,'K1');assert.equal(result.stale,false);
});
test('a city-change cancellation prevents further fallback requests',async()=>{
  const controller=new AbortController();let calls=0;
  await assert.rejects(select(stations,controller.signal,{now,request:async()=>{calls++;controller.abort();return response(data(null));}}),error=>error.name==='AbortError');
  assert.equal(calls,1);
});

test('conditions UI renders the fallback readings and reuses the working station on refresh',async()=>{
  const elements=new Map(),calls=[];
  const element=id=>{if(!elements.has(id))elements.set(id,{textContent:'',innerHTML:''});return elements.get(id);};
  class Clock extends Date {static now(){return now;}}
  const context=vm.createContext({Date:Clock,Set,Number,Error,AbortController,
    document:{getElementById:element},console:{warn(){}},
    fetch:async url=>{
      calls.push(url);
      if(url.includes('/points/'))return new Response(JSON.stringify({properties:{observationStations:'https://api.weather.gov/gridpoints/FWD/88,121/stations'}}));
      if(url.endsWith('/stations'))return new Response(JSON.stringify({features:stations}));
      return response(url.includes('/K0/')?data(null):data(12));
    }});
  vm.runInContext(`let selectedCityContext={city:'Frisco',state:'TX',lat:33.155,lng:-96.823};
    let conditionsController=null,preferredConditionsStation=null;
    function setConditionsTitle(){} function dirLabel(){return 'N';}
    `+extract('selectConditionsObservation')+'\n'+extract('loadConditions'),context);
  await vm.runInContext('loadConditions()',context);
  assert.match(element('c-temp').innerHTML,/54/);
  assert.match(element('c-desc').textContent,/SRC: K1/);
  assert.equal(calls.filter(url=>url.includes('/observations/latest')).length,2);
  await vm.runInContext('loadConditions()',context);
  assert.equal(calls.filter(url=>url.includes('/observations/latest')).length,3);
});

function historyFixture(dimensionText) {
  const dimension={localName:'Dimension',textContent:dimensionText,getAttribute:()=> 'time'};
  const layer={children:[{localName:'Name',textContent:'conus_bref_qcd'},...(dimensionText===null?[]:[dimension])],parentElement:null};
  class Parser {parseFromString(){return {getElementsByTagName:()=>[layer]};}}
  const context=vm.createContext({Date,Set,Number,Error,DOMParser:Parser,fetch:async()=>new Response('<WMS/>'),
    REFLECTIVITY_LOOP_MAX_FRAMES:6,REFLECTIVITY_LOOP_MINUTES:35});
  return vm.runInContext('('+extract('fetchRadarTimesForConfig')+')',context);
}
test('history uses distinct advertised timestamps and supports second-based WMS intervals',async()=>{
  const history=historyFixture('2026-12-04T18:00:00Z/2026-12-04T19:00:00Z/PT120S');
  const frames=await history({capability:{url:'https://opengeo.ncep.noaa.gov/geoserver/conus/ows',layer:'conus_bref_qcd'}});
  assert.equal(frames.length,6);assert.equal(new Set(frames.map(frame=>frame.iso)).size,6);
  assert.equal(frames[5].ms-frames[4].ms,120000);
});
test('a product without history does not generate six fake live-image timestamps',async()=>{
  await assert.rejects(historyFixture(null)({capability:{url:'https://example.test/ows',layer:'conus_bref_qcd'}}),/does not advertise history/);
});

function loopFixture(options={}) {
  const env=fixture(options),elements=new Map(),timers=[];
  const node=id=>{if(!elements.has(id))elements.set(id,{textContent:'',style:{},classList:{add(){},remove(){}},setAttribute(){}});return elements.get(id);};
  Object.assign(env.context,{L:env.L,map:env.map,document:{getElementById:node},
    setInterval:fn=>{timers.push(fn);return timers.length;},clearInterval:()=>{},
    console:{warn(){}},fetch:env.context.window.AWRequests.fetch});
  vm.runInContext(`
    const REFLECTIVITY_LOOP_SPEED_MS=700;
    let reflectivityLoopFrames=[],reflectivityLoopLayer=null,reflectivityLoopLayerCache=new Map();
    let reflectivityLoopPreloaded=false,reflectivityLoopPreloading=false,reflectivityLoopTimer=null;
    let reflectivityLoopIndex=0,reflectivityLoopPlaying=false,reflectivityLoopPaused=false,reflectivityLoopConfigKey=null;
    let reflectivityLoopSession=0,reflectivityLoopController=null,reflectivityLoopStarting=false;
    let splitViewActive=false,compareMap=null,compareLoopFrames=[],compareLoopLayerCache=new Map();
    let compareLoopConfigKey=null,radarLayers=[],compareRadarLayers=[],liveRestores=0;
    const config={key:'test',layers:[{url:'https://opengeo.ncep.noaa.gov/geoserver/conus/ows',layer:'conus_bref_qcd',opacity:.7}]};
    function getRadarLoopConfig(){return config;}
    function getCompareRadarLoopConfig(){return config;}
    async function fetchRadarTimesForConfig(){return Array.from({length:6},(_,i)=>({iso:new Date(${now}-i*120000).toISOString(),ms:${now}-i*120000})).reverse();}
    function applyAllRadarLayers(){liveRestores++;}
    function buildCompareRadarLayer(){}
    function updateRadarTime(){}
  `,env.context);
  const names=['makeTimedRadarLayer','formatRadarFrameTime','waitForLayerReady','preloadRadarFrameSet',
    'loadReflectivityLoopFrames','loadCompareLoopFrames','preloadReflectivityLoopLayers','preloadCompareLoopLayers',
    'clearReflectivityLoopCache','clearCompareLoopCache','setReflectivityLoopLoadProgress','hideReflectivityLoopLoadProgress',
    'hideLiveRadarLayersDuringLoop','hideLiveCompareLayersDuringLoop','showReflectivityLoopFrame','compareFrameIndexFor','showCompareLoopFrame',
    'startReflectivityLoop','stopReflectivityLoop','runReflectivityLoopTimer','pauseReflectivityLoop','resumeReflectivityLoop'];
  vm.runInContext(names.map(extract).join('\n'),env.context);
  const movement=source.match(/map\.on\('movestart', \(\) => \{[\s\S]*?\n\}\);/);
  assert.ok(movement);vm.runInContext(movement[0],env.context);
  const evaluate=code=>vm.runInContext(code,env.context);
  return {...env,node,timers,evaluate,cleanup:()=>evaluate('stopReflectivityLoop(false,true)')};
}
test('real viewport layers play six cached frames and update the counter without new requests',async()=>{
  const env=loopFixture();
  try {
    await env.evaluate('startReflectivityLoop()');
    assert.equal(env.evaluate('reflectivityLoopPlaying'),true);
    assert.match(env.node('refl-loop-label').textContent,/FRAME 1\/6/);
    assert.equal(env.requests.length,6);
    assert.equal(env.images.filter(image=>image.opacity>0).length,1);
    for(let i=0;i<8;i++)env.timers[0]();
    assert.match(env.node('refl-loop-label').textContent,/FRAME 3\/6/);
    assert.equal(env.requests.length,6);
    assert.ok(env.images.some(image=>image.order==='front'));
    assert.equal(env.images.filter(image=>image.opacity>0).length,1);
  } finally {env.cleanup();}
});
test('Pause freezes the displayed frame and Play resumes without loading images again',async()=>{
  const env=loopFixture();
  try {
    await env.evaluate('startReflectivityLoop()');env.timers[0]();
    const index=env.evaluate('reflectivityLoopIndex');
    env.evaluate('pauseReflectivityLoop()');
    env.timers[0]();
    assert.equal(env.evaluate('reflectivityLoopIndex'),index);
    assert.equal(env.evaluate('reflectivityLoopPaused'),true);
    assert.equal(env.images.filter(image=>image.opacity>0).length,1);
    env.evaluate('resumeReflectivityLoop()');env.timers.at(-1)();
    assert.equal(env.evaluate('reflectivityLoopIndex'),index+1);
    assert.equal(env.requests.length,6);
    env.evaluate('stopReflectivityLoop(true,true)');
    assert.equal(env.evaluate('reflectivityLoopPaused'),false);
  } finally {env.cleanup();}
});
test('failed radar images never count as ready and leave live radar available',async()=>{
  const env=loopFixture({fetch:async()=>new Response('Unavailable',{status:503})});
  try {
    await env.evaluate('startReflectivityLoop()');
    assert.equal(env.evaluate('reflectivityLoopPlaying'),false);
    assert.equal(env.evaluate('reflectivityLoopStarting'),false);
    assert.match(env.node('refl-loop-label').textContent,/Live radar retained/);
    assert.equal(env.evaluate('liveRestores'),1);
    assert.equal(env.timers.length,0);
  } finally {env.cleanup();}
});
test('partial preload failures are omitted and the counter reports the four usable frames',async()=>{
  const env=loopFixture({fetch:async url=>{
    const time=Date.parse(new URL(url).searchParams.get('time'));
    return [now-240000,now-480000].includes(time)?new Response('Unavailable',{status:503}):
      new Response(Buffer.from('image'),{headers:{'Content-Type':'image/png'}});
  }});
  try {
    await env.evaluate('startReflectivityLoop()');
    assert.equal(env.evaluate('reflectivityLoopPlaying'),true);
    assert.match(env.node('refl-loop-label').textContent,/FRAME 1\/4/);
    for(let i=0;i<8;i++)env.timers[0]();
    assert.equal(env.evaluate('reflectivityLoopPlaying'),true);
    assert.equal(env.requests.length,6);
  } finally {env.cleanup();}
});
test('comparison pane also plays cached viewport images without a missing ordering method',async()=>{
  const env=loopFixture();env.context.MapDouble=env.MapDouble;
  try {
    env.evaluate('splitViewActive=true;compareMap=new MapDouble()');
    await env.evaluate('startReflectivityLoop()');
    assert.equal(env.evaluate('reflectivityLoopPlaying'),true);
    assert.equal(env.requests.length,12);
    for(let i=0;i<8;i++)env.timers[0]();
    assert.equal(env.evaluate('reflectivityLoopPlaying'),true);
    assert.equal(env.images.filter(image=>image.opacity>0).length,2);
    assert.equal(env.requests.length,12);
  } finally {env.cleanup();}
});
test('Live cancels preloading and late image completions cannot start playback',async()=>{
  const env=loopFixture({decodeMs:60});
  try {
    const pending=env.evaluate('startReflectivityLoop()');
    await pause(10);
    env.evaluate('stopReflectivityLoop(true,true)');
    await pending;await pause(75);
    assert.equal(env.evaluate('reflectivityLoopPlaying'),false);
    assert.equal(env.evaluate('reflectivityLoopStarting'),false);
    assert.equal(env.timers.length,0);
    assert.equal(env.map.layers.size,0);
  } finally {env.cleanup();}
});
test('a readiness timeout rejects rather than pretending a frame is ready',async()=>{
  const env=loopFixture();
  try {
    const layer=new env.L.Layer();env.context.testLayer=layer;
    await assert.rejects(env.evaluate('waitForLayerReady(testLayer,5)'),/timed out/);
    assert.equal(layer.listenerCount('load'),0);
  } finally {env.cleanup();}
});
test('moving the map cancels pending playback and keeps subsequent requests bounded',async()=>{
  const env=loopFixture({decodeMs:60});
  try {
    const pending=env.evaluate('startReflectivityLoop()');
    await pause(10);env.map.emit('movestart');env.map.x+=1000;env.map.emit('moveend');
    await pending;await pause(75);
    assert.equal(env.evaluate('reflectivityLoopPlaying'),false);assert.equal(env.timers.length,0);
    assert.equal(env.evaluate('liveRestores'),1);
    assert.ok(env.requests.length<=6);
  } finally {env.cleanup();}
});
