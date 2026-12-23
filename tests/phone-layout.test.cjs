'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.resolve(__dirname,'../public',file),'utf8');
const media=read('index.html').match(/<link[^>]*id="phone-css"[^>]*media="([^"]+)"/)[1];
// Just enough of a media query reader for the one on the phone stylesheet.
const matches=(width,height,coarse)=>media.split(',').some(part=>part.split(' and ').every(term=>{
  const [,name,value]=term.trim().match(/^\((max-width|max-height|pointer): (\S+)\)$/);
  return name==='pointer'?value==='coarse'&&coarse:(name==='max-width'?width:height)<=parseFloat(value);
}));
test('the phone layout covers phones both ways up and leaves tablets and desktops alone',()=>{
  for(const [w,h] of [[320,568],[360,640],[384,750],[412,915],[430,932],[600,900]]){assert.ok(matches(w,h,true),w+'x'+h);}
  for(const [w,h] of [[568,320],[640,360],[752,340],[915,412],[932,430]])assert.ok(matches(w,h,true),w+'x'+h+' sideways');
  for(const [w,h] of [[744,1133],[1133,744],[768,1024],[1024,768],[820,1180],[1280,800],[800,600]])assert.ok(!matches(w,h,true),w+'x'+h+' tablet');
  for(const [w,h] of [[1440,900],[1024,600],[1366,480]])assert.ok(!matches(w,h,false),w+'x'+h+' desktop');
});
test('scripts and the offline cache use the same phone stylesheet',()=>{
  assert.match(read('js/webapp.js'),/matchMedia\(byId\('phone-css'\)\?\.media/);assert.match(read('sw.js'),/'\.\/css\/phone\.css'/);
});
test('scale colors are painted as pictures, in the same order as the map colors',()=>{
  const source=read('js/wx/radar-guide.js'),stops=[];
  const code=source.match(/function paintScales\(root\) \{[\s\S]*?\n  \}/)[0];
  const ctx={createLinearGradient:()=>({addColorStop:(at,color)=>stops.push([at,color])}),fillRect(){}};
  vm.runInNewContext('('+code+')',{css:rgb=>rgb.join(),R:{PRODUCTS:{REF:{stops:'ref'}},colorAt:(s,v)=>[s,v]},G:{valueAt:(p,x)=>x*80}})({querySelectorAll:()=>[{dataset:{scale:'REF'},getContext:()=>ctx}]});
  assert.equal(stops.length,81);assert.deepEqual(stops[0],[0,'ref,0']);assert.deepEqual(stops[80],[1,'ref,80']);
  assert.ok(!/rg-bar" style="background/.test(source));
});
