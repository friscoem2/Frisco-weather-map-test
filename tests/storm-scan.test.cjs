'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),zlib=require('node:zlib');
const read=file=>fs.readFileSync(path.resolve(__dirname,'../public/js/wx',file),'utf8');
const box=vm.createContext({console,Date,Math,Map,Set});box.self=box;
for(const file of ['nexrad-decode.js','storm-detect.js'])vm.runInContext(read(file),box);
const S=box.StormDetect,model=vm.createContext({console});model.window=model;vm.runInContext(read('storm-scan-model.js'),model);const M=model.AWStormScanModel;

// Real scans are stored as a small sector. Put it back into a full sweep with nothing around it.
function lut(az,spacing){const out=new Int32Array(3600).fill(-1);az.forEach((a,i)=>{for(let b=Math.floor((a-spacing/2)*10);b<=(a+spacing/2)*10;b++)out[(b+3600)%3600]=i;});return out;}
function real(name){
  const raw=zlib.gunzipSync(fs.readFileSync(path.resolve(__dirname,'fixtures',name))),size=raw.readUInt32LE(0),head=JSON.parse(raw.subarray(4,4+size)),packed={};let at=4+size;
  for(const [moment,m] of Object.entries(head.moments)){
    const n=720,ng=head.g0+m.n,data=new (m.wordSize===16?Uint16Array:Uint8Array)(n*ng),az=new Float32Array(n),start=Math.round((m.az[0]-0.25)*2),shift=m.az[0]-start/2;
    for(let i=0;i<n;i++)az[i]=(i/2+shift)%360;
    for(let r=0;r<m.rows;r++)for(let g=0;g<m.n;g++){const p=at+(r*m.n+g)*(m.wordSize/8);data[((start+r)%n)*ng+head.g0+g]=m.wordSize===16?raw.readUInt16LE(p):raw[p];}
    at+=m.bytes;packed[moment]={...m,moment,nRad:n,ng,data,az,azLut:lut(az,0.5)};
  }
  return {packed,site:head.site};
}
// A made-up scan: each function gives a value for a place in km east and north of the radar, or null for nothing there.
function made(fields,nyquist=26){
  const n=720,ng=480,packed={},scales={REF:[2,66],VEL:[2,129],RHO:[300,-60],ZDR:[16,128]},az=Float32Array.from({length:n},(_,i)=>i/2+0.25);
  for(const [moment,value] of Object.entries(fields)){const [scale,offset]=scales[moment],data=new Uint16Array(n*ng);
    for(let i=0;i<n;i++)for(let g=0;g<ng;g++){const r=2.125+g*0.25,a=az[i]*Math.PI/180,v=value(r*Math.sin(a),r*Math.cos(a),az[i],r);if(v!==null)data[i*ng+g]=Math.max(2,Math.round(v*scale+offset));}
    packed[moment]={moment,nRad:n,ng,wordSize:16,first:2125,interval:250,scale,offset,nyquist,elevAngle:0.5,data,az,azLut:lut(az,0.5)};}
  return {packed,site:{lat:33,lon:-97}};
}
const inside=(p,ring)=>ring.reduce((hit,a,i)=>{const b=ring[(i+1)%ring.length];return (a.lat>p.lat)!==(b.lat>p.lat)&&p.lng<(b.lng-a.lng)*(p.lat-a.lat)/(b.lat-a.lat)+a.lng?!hit:hit;},false);
const near=(x,y,r)=>(e,n)=>Math.hypot(e-x,n-y)<r;

test('the 2013 Moore tornado is found as debris with strong rotation, where it was',()=>{
  const {detections}=S.detect(real('moore-2013-debris.bin.gz')),debris=detections.filter(d=>d.kind==='debris');
  assert.equal(debris.length,1);const [d]=debris;
  assert.ok(d.stats.vrot>60,'rotation '+d.stats.vrot);assert.ok(d.stats.cc<0.5);assert.ok(Math.abs(d.stats.zdr)<1);assert.ok(d.stats.areaKm2>4);
  assert.ok(M.miles(d.center,{lat:35.317,lng:-97.526})<1);assert.ok(inside(d.center,d.polygon));
  assert.ok(!detections.some(x=>x.kind==='rotation'&&M.miles(x.center,d.center)<3),'one outline per circulation');
});
test('mountain clutter with ragged velocity and low CC is ignored',()=>{
  assert.deepEqual([...S.detect(real('denver-2015-terrain.bin.gz')).detections],[]);
});
const vortex=(sign,peak=32)=>(e,n)=>{if(!near(0,50,14)(e,n))return null;const d=Math.hypot(e,n-50),speed=peak*(d<0.9?d/0.9:0.9/d);return sign*speed*e/Math.max(d,0.01)+4;};
const storm={REF:(e,n)=>near(0,50,14)(e,n)?48:null,RHO:(e,n)=>near(0,50,14)(e,n)?0.98:null,ZDR:(e,n)=>near(0,50,14)(e,n)?2:null};
test('a counterclockwise couplet is rotation, a clockwise one or steady wind is not',()=>{
  const kinds=velocity=>S.detect(made({...storm,VEL:velocity},60)).detections.map(d=>d.kind).join();
  assert.equal(kinds(vortex(1)),'rotation');assert.equal(kinds(vortex(-1)),'');
  assert.equal(kinds((e,n)=>near(0,50,14)(e,n)?20*n/Math.hypot(e,n):null),'');assert.equal(kinds(vortex(1,11)),'');
});
test('folded velocity is unfolded before rotation is measured, and folding alone is not rotation',()=>{
  const fold=(v,q)=>v===null?null:((v+q)%(2*q)+2*q)%(2*q)-q,truth=(e,n)=>near(0,50,14)(e,n)?34+6*e/14:null;
  assert.deepEqual([...S.detect(made({...storm,VEL:(e,n)=>fold(truth(e,n),35)},35)).detections],[]);
  const clean=S.detect(made({...storm,VEL:vortex(1)},60)).detections[0].stats.vrot,folded=S.detect(made({...storm,VEL:(e,n)=>fold(vortex(1)(e,n)+18,30)},30)).detections[0];
  assert.ok(folded&&Math.abs(folded.stats.vrot-clean)<6,'folded '+folded?.stats.vrot+' clean '+clean);
});
test('low CC counts as debris only at the couplet and inside strong echo',()=>{
  const debris=near(0,50,1),kinds=(cc,z)=>S.detect(made({...storm,VEL:vortex(1),RHO:(e,n)=>near(0,50,14)(e,n)?cc(e,n)?0.55:0.98:null,ZDR:(e,n)=>near(0,50,14)(e,n)?cc(e,n)?0.1:2:null,REF:(e,n)=>near(0,50,14)(e,n)?cc(e,n)?z:48:null},60)).detections.map(d=>d.kind).join();
  assert.equal(kinds(debris,52),'debris');assert.equal(kinds(near(8,50,1),52),'rotation');assert.equal(kinds(debris,28),'rotation');
});
test('hail needs very strong echo with low ZDR; heavy rain with high ZDR is not hail',()=>{
  const core=near(20,40,3),scan=(z,zdr,cc)=>S.detect(made({REF:(e,n)=>core(e,n)?z:near(20,40,9)(e,n)?42:null,ZDR:(e,n)=>core(e,n)?zdr:near(20,40,9)(e,n)?2:null,RHO:(e,n)=>core(e,n)?cc:near(20,40,9)(e,n)?0.985:null})).detections;
  const [hail]=scan(64,0.3,0.95);assert.equal(hail.kind,'hail');assert.ok(Math.abs(hail.stats.areaKm2-28)<7,'area '+hail.stats.areaKm2);assert.ok(inside(hail.center,hail.polygon));
  assert.equal(scan(57,0.4,0.95).length,1);assert.equal(scan(57,3.2,0.95).length,0);assert.equal(scan(57,0.4,0.99).length,0);assert.equal(scan(50,0.3,0.95).length,0);
});

const T0=Date.parse('2026-04-10T23:00:00Z'),spin=(lat,lng,vrot=34)=>({kind:'rotation',center:{lat,lng},polygon:[],stats:{vrot,widthKm:2}});
const debris=(lat,lng)=>({kind:'debris',center:{lat,lng},polygon:[],stats:{vrot:55,cc:0.5,dbz:55,zdr:0}}),hail=(lat,lng,dbz=58,areaKm2=6)=>({kind:'hail',center:{lat,lng},polygon:[],stats:{dbz,areaKm2,zdr:0.4,cc:0.95}});
const FRISCO={lat:33.155,lng:-96.823};
test('weak patterns wait for a second scan, strong ones alert at once',()=>{
  let tracks=M.update([],[spin(33,-97.2),hail(33.4,-97)],T0);assert.equal(M.events(tracks,FRISCO).length,0);
  tracks=M.update(tracks,[spin(33.03,-97.12),hail(33.42,-96.93)],T0+300000);assert.equal(M.events(tracks,FRISCO).map(e=>e.kind+e.scans).join(),'rotation2,hail2');
  assert.equal(M.events(M.update([],[spin(33,-97,45)],T0),FRISCO).length,1);assert.equal(M.events(M.update([],[debris(33,-97)],T0),FRISCO).length,1);assert.equal(M.events(M.update([],[hail(33,-97,66,12)],T0),FRISCO).length,1);
});
test('a rotating storm that starts lifting debris stays the same track',()=>{
  const first=M.update([],[spin(33,-97.2)],T0),second=M.update(first,[debris(33.02,-97.13)],T0+300000);
  assert.equal(second[0].id,first[0].id);assert.equal(second[0].kind,'debris');assert.equal(second[0].scans,2);assert.equal(M.motion(second[0]).toward,'ENE');
});
test('storms too far apart, or scans too far apart, are not joined',()=>{
  const first=M.update([],[spin(33,-97.2)],T0);
  assert.equal(M.update(first,[spin(33,-96.8)],T0+300000)[0].scans,1);assert.equal(M.update(first,[spin(33,-97.2)],T0+20*60000)[0].scans,1);
  assert.equal(M.update(first,[],T0+300000).length,0);
});
test('debris comes first, then rotation, then hail, and distant storms are left out',()=>{
  const tracks=M.update([],[hail(33.16,-96.8,66,12),spin(33.3,-96.9,50),debris(33.9,-97.5),debris(36.5,-97)],T0);
  assert.equal(M.events(tracks,FRISCO,150).map(e=>e.kind).join(),'debris,rotation,hail');
  assert.equal(M.where({miles:2,toward:'N'},'Frisco'),'In or near Frisco');assert.equal(M.where({miles:12.4,toward:'SW'},'Frisco'),'12 mi SW of Frisco');
});
test('wording says possible, never warning or confirmed',()=>{
  for(const track of M.update([],[hail(33,-97,68,12),spin(34,-97,50),debris(35,-97)],T0)){const d=M.describe(track);assert.doesNotMatch([d.title,d.facts,d.why].join(' '),/warning|confirmed|detected/i);if(track.kind!=='rotation')assert.match(d.title,/^Possible/);assert.equal(d.views.length,2);}
});
