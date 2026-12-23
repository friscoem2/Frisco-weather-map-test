'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {fixture}=require('./leaflet-fixture.cjs');
const app=fs.readFileSync(path.resolve(__dirname,'../public/js/app.js'),'utf8');
const extract=name=>{const match=app.match(new RegExp('(?:async )?function '+name+'\\([^\\n]*\\) \\{[\\s\\S]*?\\n\\}','m'));assert.ok(match,name);return match[0];};
const constant=name=>{const match=app.match(new RegExp('^const '+name+' = .*;','m'));assert.ok(match,name);return match[0];};
const LOOPS=['reflectivity','srbref','composite','velocity','hclass','echotops','ptype'];

function panes(){
  const log=[],context=vm.createContext({log,document:{getElementById:()=>null,dispatchEvent(){}},CustomEvent:class{},window:{}});
  vm.runInContext(`const NWS_BASE='https://radar.test',DFW_STATIONS=[{id:'kfws',name:'KFWS'}],ACTIVE_STATIONS=DFW_STATIONS;
    let selectedVelStation='kfws',radarType='reflectivity',splitRadarProduct='velocity',controlPane='left',splitViewActive=true,compareMap={};
    let reflectivityLoopPlaying=false,reflectivityLoopPaused=false,reflectivityLoopStarting=false;
    function getLayerName(s,p){return s.id+'_'+p;} function getSelectedRadarStation(){return DFW_STATIONS[0];}
    function makeWMS(url,layer,opacity){return {url,layer,opacity};}
    function setRadarType(type){radarType=type;log.push('left '+type);}
    function buildCompareRadarLayer(){log.push('right '+splitRadarProduct);}
    function stopReflectivityLoop(){log.push('stop');reflectivityLoopPlaying=false;}
    function buildStationMarkers(){} function buildStationLegend(){} function syncRadarControls(){}
  `+['LIVE_RADAR_TYPES','MRMS_LEGEND_LAYERS','lastLiveRadarType'].map(constant).join('\n')+'\n'+
    ['getRadarLoopConfig','getCompareRadarLoopConfig','makeLiveRadarLayer','setControlPane','setPaneRadarType'].map(extract).join('\n'),context);
  return {log,run:code=>vm.runInContext(code,context)};
}

test('every radar type can be live and looped on the right map, whatever the left map shows',()=>{
  const {run}=panes();
  for(const type of LOOPS){
    run(`splitRadarProduct='${type}';radarType='level2'`);
    const right=run('getCompareRadarLoopConfig()'),same=run(`getRadarLoopConfig('${type}')`),live=run(`makeLiveRadarLayer('${type}')`);
    assert.equal(right.key,'compare-'+same.key,type);assert.equal(right.layers[0].layer,same.layers[0].layer);
    assert.equal(live.layer,same.layers[0].layer,type+' live image matches its loop');
    assert.equal(run('getRadarLoopConfig()'),null,'Level II on the left has no NWS loop');
  }
  for(const type of ['level2','hrrr']){run(`splitRadarProduct='${type}'`);assert.equal(run('getCompareRadarLoopConfig()'),null);assert.equal(run(`makeLiveRadarLayer('${type}')`),null);}
  run("splitRadarProduct='velocity';splitViewActive=false");assert.equal(run('getCompareRadarLoopConfig()'),null);
});
test('changing one map leaves the other alone',()=>{
  const {run,log}=panes();
  run("setPaneRadarType('right','composite')");
  assert.deepEqual([run('radarType'),run('splitRadarProduct')],['reflectivity','composite']);assert.deepEqual(log,['right composite']);
  run("setPaneRadarType('left','velocity')");
  assert.deepEqual([run('radarType'),run('splitRadarProduct')],['velocity','composite']);
  run("setPaneRadarType('right','level2')");assert.equal(run('lastLiveRadarType.right'),'composite');
  log.length=0;run("reflectivityLoopPlaying=true;setPaneRadarType('right','ptype')");
  assert.deepEqual(log,['stop'],'a running loop is dropped so both maps reload on one clock');
});
test('the panel can only point at the right map while the split is open',()=>{
  const {run}=panes();
  run("setControlPane('right')");assert.equal(run('controlPane'),'right');
  run("splitViewActive=false;setControlPane('right')");assert.equal(run('controlPane'),'left');
  run("setPaneRadarType('right','ptype')");assert.equal(run('radarType'),'ptype');
});
test('right-map history uses the advertised scan closest to each left-map frame, without repeats',async()=>{
  const start=Date.parse('2026-12-04T18:00:00Z'),dimension={localName:'Dimension',textContent:'2026-12-04T18:00:00Z/2026-12-04T19:00:00Z/PT5M',getAttribute:()=>'time'};
  const layer={children:[{localName:'Name',textContent:'x'},dimension],parentElement:null};
  const load=vm.runInNewContext('('+extract('fetchRadarTimesForConfig')+')',{Date,Set,Number,Error,Math,DOMParser:class{parseFromString(){return {getElementsByTagName:()=>[layer]};}},
    fetch:async()=>new Response('<WMS/>'),REFLECTIVITY_LOOP_MAX_FRAMES:6,REFLECTIVITY_LOOP_MINUTES:35});
  const left=[48,50,52,54,56,58].map(m=>start+m*60000);
  const frames=await load({capability:{url:'https://radar.test/ows',layer:'x'}},undefined,false,left);
  assert.deepEqual(Array.from(frames,f=>(f.ms-start)/60000),[50,55,60]);
});

function loops(left,right,failRight){
  const env=fixture(),nodes=new Map(),timers=[],base=Date.now()-600000;
  const node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',style:{},classList:{add(){},remove(){}},setAttribute(){}});return nodes.get(id);};
  Object.assign(env.context,{L:env.L,map:env.map,MapDouble:env.MapDouble,document:{getElementById:node},setInterval:fn=>timers.push(fn),clearInterval(){},console:{warn(){}},fetch:env.context.window.AWRequests.fetch});
  vm.runInContext(`const REFLECTIVITY_LOOP_SPEED_MS=700;
    let reflectivityLoopFrames=[],reflectivityLoopLayer=null,reflectivityLoopLayerCache=new Map(),reflectivityLoopPreloaded=false,reflectivityLoopPreloading=false,reflectivityLoopTimer=null;
    let reflectivityLoopIndex=0,reflectivityLoopPlaying=false,reflectivityLoopPaused=false,reflectivityLoopConfigKey=null,reflectivityLoopSession=0,reflectivityLoopController=null,reflectivityLoopStarting=false;
    let splitViewActive=true,compareMap=new MapDouble(),compareLoopFrames=[],compareLoopLayerCache=new Map(),compareLoopConfigKey=null,radarLayers=[],compareRadarLayers=[];
    const make=key=>({key,layers:[{url:'https://opengeo.ncep.noaa.gov/geoserver/conus/ows',layer:key,opacity:.7}]});
    function getRadarLoopConfig(){return ${left}?make('left'):null;} function getCompareRadarLoopConfig(){return ${right}?make('right'):null;}
    async function fetchRadarTimesForConfig(config){if(config.key==='right'&&${!!failRight})throw new Error('No history');return [0,1,2].map(i=>{const ms=${base}+i*120000+(config.key==='right'?50000:0);return {ms,iso:new Date(ms).toISOString()};});}
    function applyAllRadarLayers(){} function buildCompareRadarLayer(){} function updateRadarTime(){}
  `+['makeTimedRadarLayer','formatRadarFrameTime','waitForLayerReady','preloadRadarFrameSet','loadReflectivityLoopFrames','loadCompareLoopFrames','preloadReflectivityLoopLayers','preloadCompareLoopLayers',
    'clearReflectivityLoopCache','clearCompareLoopCache','setReflectivityLoopLoadProgress','hideReflectivityLoopLoadProgress','hideLiveRadarLayersDuringLoop','hideLiveCompareLayersDuringLoop','showReflectivityLoopFrame',
    'compareFrameIndexFor','showCompareLoopFrame','startReflectivityLoop','stopReflectivityLoop','runReflectivityLoopTimer'].map(extract).join('\n'),env.context);
  const run=code=>vm.runInContext(code,env.context);
  return {...env,run,timers,node,visible:()=>env.images.filter(image=>image.opacity>0).length};
}
test('the right map can play by itself when the left map has no loop',async()=>{
  const env=loops(false,true);
  try{
    await env.run('startReflectivityLoop()');
    assert.equal(env.run('reflectivityLoopPlaying'),true);assert.equal(env.requests.length,3);assert.equal(env.visible(),1);
    env.timers[0]();assert.match(env.node('refl-loop-label').textContent,/FRAME 2\/3/);assert.equal(env.visible(),1);
  }finally{env.run('stopReflectivityLoop(false,true)');}
});
test('the left map still plays when the right map has no loop or its history fails',async()=>{
  for(const args of [[true,false],[true,true,true]]){
    const env=loops(...args);
    try{
      await env.run('startReflectivityLoop()');env.timers[0]();
      assert.equal(env.run('reflectivityLoopPlaying'),true);assert.equal(env.requests.length,3);assert.equal(env.visible(),1);
    }finally{env.run('stopReflectivityLoop(false,true)');}
  }
});
test('Play does nothing when neither map has a loop',async()=>{
  const env=loops(false,false);await env.run('startReflectivityLoop()');
  assert.equal(env.run('reflectivityLoopPlaying||reflectivityLoopStarting'),false);assert.equal(env.requests.length,0);
});
