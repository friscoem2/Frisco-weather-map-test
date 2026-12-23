'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.resolve(__dirname,'../public/js',file),'utf8');
const context=vm.createContext({window:{}});
vm.runInContext(read('wx/storm-math.js'),context);
const M=context.window.AWStormMath;
const near=(value,wanted,slack,label)=>assert.ok(Math.abs(value-wanted)<=slack,`${label||'value'}: ${value} is not within ${slack} of ${wanted}`);

const FRISCO={lat:33.155,lng:-96.823},T0=Date.parse('2026-04-10T23:00:00Z');
// Independent great-circle travel, so the tests do not reuse the grid they are checking.
function travel(from,milesOut,heading){
  const rad=Math.PI/180,d=milesOut/3958.8,a=from.lat*rad,b=heading*rad;
  const lat=Math.asin(Math.sin(a)*Math.cos(d)+Math.cos(a)*Math.sin(d)*Math.cos(b));
  return {lat:lat/rad,lng:from.lng+Math.atan2(Math.sin(b)*Math.sin(d)*Math.cos(a),Math.cos(d)-Math.sin(a)*Math.sin(lat))/rad};
}
function storm({mph=36,heading=68,count=6,every=5,start=travel(FRISCO,40,248),jitter=()=>[0,0]}={}){
  return Array.from({length:count},(_,i)=>{
    const p=travel(start,mph*i*every/60,heading),[e,n]=jitter(i);
    return {ms:T0+i*every*60000,lat:p.lat+n/69.1,lng:p.lng+e/57.9};
  });
}
const lineAcross=(center,heading,half)=>({type:'line',points:[travel(center,half,heading-90),travel(center,half,heading+90)]});

test('heading and speed come back for every direction of travel',()=>{
  for(let heading=0;heading<360;heading+=15){
    const track=M.fitTrack(storm({heading,mph:42,start:FRISCO}));
    near(track.mph,42,0.4,'mph toward '+heading);
    near(((track.heading-heading+540)%360)-180,0,0.5,'heading '+heading);
  }
  assert.equal(M.fitTrack(storm({heading:68})).compass,'ENE');
});
test('marks may be placed in any order, and one time alone gives no track',()=>{
  const marks=storm();
  near(M.fitTrack([...marks].reverse()).mph,M.fitTrack(marks).mph,1e-9);
  assert.equal(M.fitTrack([]),null);assert.equal(M.fitTrack(marks.slice(0,1)),null);
  assert.equal(M.fitTrack([marks[0],{...marks[1],ms:marks[0].ms}]),null);
});
test('arrival at a line matches distance over speed, with a window around it',()=>{
  const marks=storm({mph:36}),last=marks.at(-1),target=lineAcross(travel(last,18,68),68,10);
  const result=M.arrival(M.fitTrack(marks),target);
  assert.equal(result.status,'hit');near(result.eta,30,0.3,'eta');
  assert.ok(result.early<result.eta-1&&result.late>result.eta+1);
});
test('arrival at city limits is the near edge, not the center or far edge',()=>{
  const marks=storm({mph:30}),last=marks.at(-1),mid=travel(last,20,68);
  const ring=[45,135,225,315].map(turn=>travel(mid,5*Math.SQRT2,68+turn));
  const result=M.arrival(M.fitTrack(marks),{type:'area',rings:[ring]});
  assert.equal(result.status,'hit');near(result.eta,30,0.4,'eta');
  assert.equal(M.arrival(M.fitTrack(marks),{type:'area',rings:[[45,135,225,315].map(turn=>travel(last,4,turn))]}).status,'inside');
});
test('a side pass, a clear miss, a receding storm and a distant line are told apart',()=>{
  const marks=storm({mph:36}),last=marks.at(-1),track=M.fitTrack(marks);
  const beside=(ahead,aside)=>travel(travel(last,ahead,68),aside,158);
  const edge=M.arrival(track,{type:'line',points:[beside(24,4),beside(24,14)]});
  assert.equal(edge.status,'edge');near(edge.closest.miles,4,0.2,'closest');near(edge.closest.t,40,1.5,'time of closest pass');
  assert.equal(edge.closest.side,'NNW');assert.ok(edge.early<edge.closest.t);
  assert.equal(M.arrival(track,{type:'line',points:[beside(10,30),beside(10,40)]}).status,'miss');
  assert.equal(M.arrival(track,lineAcross(travel(last,10,248),68,10)).status,'away');
  assert.equal(M.arrival(track,lineAcross(travel(last,150,68),68,40)).status,'far');
});
test('more marks over a longer time narrow the cone, and scattered marks widen it',()=>{
  const two=M.fitTrack(storm({count:2})),six=M.fitTrack(storm({count:6}));
  assert.ok(M.radiusAt(two,60)>1.3*M.radiusAt(six,60));
  const loose=M.fitTrack(storm({jitter:i=>i%2?[2.5,-2.5]:[-2.5,2.5]}));
  assert.ok(M.radiusAt(loose,60)>1.1*M.radiusAt(six,60));
  for(let t=5;t<=120;t+=5)assert.ok(M.radiusAt(six,t)>M.radiusAt(six,t-5));
});
test('the drawn cone contains the track and agrees with the arrival calculation',()=>{
  const track=M.fitTrack(storm()),grid=M.plane(track.last),shape=M.conePolygon(track,60).map(grid.to);
  const inside=p=>shape.reduce((hit,a,i)=>{const b=shape[(i+1)%shape.length];return (a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x?!hit:hit;},false);
  for(let t=0;t<=60;t+=5)assert.ok(inside(grid.to(M.positionAt(track,t))),'center at '+t);
  const side=M.crossLine(track,40),at=scale=>{const c=grid.to(side.center),e=grid.to(side.right);return {x:c.x+(e.x-c.x)*scale,y:c.y+(e.y-c.y)*scale};};
  assert.ok(inside(at(0.95)));assert.ok(!inside(at(1.08)));
});
test('a stationary storm reports no heading or arrival instead of a guess',()=>{
  const track=M.fitTrack(storm({mph:1}));
  assert.equal(track.steady,false);assert.equal(M.arrival(track,lineAcross(FRISCO,68,10)).status,'none');
});
test('marks older than 45 minutes stop steering the forecast',()=>{
  const recent=storm({heading:90}),old={ms:T0-60*60000,...travel(recent[0],40,0)};
  near(M.fitTrack([old,...recent]).heading,90,1,'heading');
});

const app=read('app.js');
const extract=name=>{const match=app.match(new RegExp('(?:async )?function '+name+'\\([^\\n]*\\) \\{[\\s\\S]*?\\n\\}','m'));assert.ok(match,name);return match[0];};
test('tracking frames span the history window and stay put when a new scan arrives',()=>{
  const space=vm.runInNewContext('('+extract('spaceRadarTimes')+')'),minute=60000,base=Date.parse('2026-04-10T23:00:00Z');
  const scans=end=>Array.from({length:18},(_,i)=>base+(end-34+i*2)*minute);
  const first=space(scans(34),6,6*minute),later=space(scans(36),6,6*minute);
  assert.equal(first.length,6);assert.ok(first.at(-1)-first[0]>=25*minute);
  assert.equal(first.at(-1),base+34*minute);assert.equal(new Set(first).size,6);
  assert.ok(later.filter(ms=>first.includes(ms)).length>=4);
  const slow=[0,5,10,15,20,25,30].map(m=>base+m*minute),picked=space(slow,6,6*minute);
  assert.ok(picked.every(ms=>slow.includes(ms)));assert.deepEqual([...picked],[...picked].sort((a,b)=>a-b));
  assert.equal(space([],6,6*minute).length,0);
});
test('stepping holds one frame, matches the split pane by time, and never runs without loaded frames',()=>{
  const shown=[],node={textContent:''};
  const run=vm.createContext({document:{getElementById:()=>node},console:{warn(){}},shown,compareMap:{}});
  vm.runInContext(`let reflectivityLoopPreloaded=true,reflectivityLoopPlaying=true,reflectivityLoopPaused=false,reflectivityLoopIndex=0,splitViewActive=true;
    const reflectivityLoopFrames=[{ms:0},{ms:360000},{ms:720000}],compareLoopFrames=[{ms:300000},{ms:700000}];
    function pauseReflectivityLoop(){reflectivityLoopPlaying=false;reflectivityLoopPaused=true;}
    function showReflectivityLoopFrame(i){reflectivityLoopIndex=i;shown.push('main'+i);}
    function showCompareLoopFrame(i){shown.push('split'+i);}
    function stopReflectivityLoop(){reflectivityLoopPreloaded=false;}
  `+extract('compareFrameIndexFor')+'\n'+extract('showPausedRadarFrame'),run);
  assert.equal(vm.runInContext('showPausedRadarFrame(2)',run),true);
  assert.deepEqual(shown,['main2','split1']);
  assert.equal(vm.runInContext('reflectivityLoopPaused&&!reflectivityLoopPlaying',run),true);
  vm.runInContext('stopReflectivityLoop()',run);
  assert.equal(vm.runInContext('showPausedRadarFrame(0)',run),false);assert.equal(shown.length,2);
});
