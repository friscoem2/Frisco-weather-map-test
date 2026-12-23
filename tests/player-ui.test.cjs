'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('playback icon updates settle after one mutation and Live has a persistent selected state',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../public/js/webapp.js'),'utf8');
 const code=source.match(/function syncPlaybackControls\(playback\) \{[\s\S]*?\n  \}/)[0];
 let writes=0,hasSVG=false;const attrs={};
 const play={dataset:{},querySelector:()=>hasSVG?{}:null,set innerHTML(value){writes++;hasSVG=true;},get innerHTML(){return '<svg><path></path></svg>';},setAttribute:(key,value)=>attrs[key]=value};
 const live={classList:{toggle:(name,value)=>attrs.on=value},setAttribute:(key,value)=>attrs[key]=value};
 const fn=vm.runInNewContext('('+code+')',{byId:id=>id==='refl-loop-play'?play:live,icon:()=>'<svg><path/></svg>'});
 fn({playing:false,paused:false,starting:false});fn({playing:false,paused:false,starting:false});
 assert.equal(writes,1);assert.equal(attrs.on,true);assert.equal(attrs['aria-pressed'],'true');
 fn({playing:true,paused:false,starting:false});assert.equal(writes,2);assert.equal(attrs.on,false);
 hasSVG=false;fn({playing:true,paused:false,starting:false});fn({playing:true,paused:false,starting:false});assert.equal(writes,3);
 fn({playing:false,paused:true,starting:false});assert.equal(attrs['aria-label'],'Resume radar animation');
});
test('automatic refresh keeps a paused/playing frame while still updating conditions',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../public/js/app.js'),'utf8');
 const tick=source.split('\n').find(line=>line.includes('if(tick2>=INTERVAL)'));
 for(const state of ['playing','paused','starting','live']){
  let radar=0,conditions=0;
  vm.runInNewContext(tick,{tick2:120,INTERVAL:120,reflectivityLoopPlaying:state==='playing',reflectivityLoopPaused:state==='paused',reflectivityLoopStarting:state==='starting',
    document:{getElementById:()=>({style:{}})},refreshRadar:()=>radar++,loadConditions:()=>conditions++,window:{AWX:null}});
  assert.equal(radar,state==='live'?1:0);assert.equal(conditions,1);
 }
});
test('player status is plain language in every playback state',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../public/js/webapp.js'),'utf8');
 const describe=vm.runInNewContext('('+source.match(/function describePlayback\([\s\S]*?\n  \}/)[0]+')');
 const clock=ms=>'t'+ms,base={playing:false,paused:false,starting:false,index:0,total:0,frameMs:null,updatedAt:5};
 const show=(state,detail='LIVE UNTIL PLAY')=>{const {title,note,frame}=describe({...base,...state},detail,clock);return [title,note,frame];};
 assert.deepEqual(show({}),['Latest radar','Updated t5',-1]);
 assert.deepEqual(show({updatedAt:null}),['Latest radar','',-1]);
 assert.deepEqual(show({starting:true},'LOADING HISTORY…'),['Loading…','',-1]);
 assert.deepEqual(show({playing:true,frameMs:9,index:2,total:6},'FRAME 3/6'),['t9','',2]);
 assert.equal(describe({...base,playing:true,frameMs:9},'',clock,'Right map only').note,'Right map only');
 assert.deepEqual(show({paused:true,frameMs:9,index:2,total:6},'FRAME 3/6 · PAUSED'),['t9','',2]);
 assert.deepEqual(show({},'Radar history HTTP 503 · Live radar retained'),['Latest radar','Frames didn’t load',-1]);
});
