'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.resolve(__dirname,'../public',file),'utf8');
const context=vm.createContext({window:{},self:{}});
vm.runInContext(read('js/wx/radar-guide-model.js'),context);vm.runInContext(read('js/wx/level2-render.js'),context);
const G=context.window.AWRadarGuideModel,R=context.self.Level2Render;
const mean=(product,cx,cy,r,bearing)=>{let sum=0,n=0;for(let x=-r;x<=r;x+=.25)for(let y=-r;y<=r;y+=.25){const v=Math.hypot(x,y)<=r?G.sample(product,cx+x,cy+y,bearing):null;if(v!==null){sum+=v;n++;}}return sum/n;};

test('every scale number sits on its own color, in order, across the whole bar',()=>{
  for(const [product,scale] of Object.entries(G.SCALES)){
    const stops=R.PRODUCTS[product].stops;
    assert.equal(scale.at[0][0],stops[0][0],product);assert.equal(scale.at.at(-1)[0],stops.at(-1)[0],product);
    let last=-1;
    for(const tick of scale.ticks){const p=G.place(product,tick);assert.ok(p>last&&p<1,product+' '+tick);last=p;assert.ok(Math.abs(G.valueAt(product,p)-tick)<1e-9);}
    for(let i=0;i<scale.zones.length;i++)assert.equal(scale.zones[i][0],i?scale.zones[i-1][1]:stops[0][0],product+' zones join up');
    assert.equal(scale.zones.at(-1)[1],stops.at(-1)[0]);
  }
});
test('the debris spot meets every threshold printed under it',()=>{
  const {x,y}=G.TORNADO;
  assert.ok(mean('REF',x,y,.6)>30);assert.ok(mean('RHO',x,y,.6)<.8);assert.ok(Math.abs(mean('ZDR',x,y,.6))<.5);
});
test('the hail core meets every threshold printed under it, and rain does not',()=>{
  const {x,y}=G.HAIL;
  assert.ok(mean('REF',x,y,.8)>60);assert.ok(mean('RHO',x,y,.8)>.8&&mean('RHO',x,y,.8)<.9);assert.ok(mean('ZDR',x,y,.8)<=0);
  assert.ok(mean('RHO',18,10.4,1)>.97);const rain=mean('ZDR',20,11.4,1);assert.ok(rain>1&&rain<3,rain);assert.ok(mean('ZDR',15.5,5.8,.6)>=3.8);
});
test('seen from the radar, inbound is on the left and outbound on the right from every direction',()=>{
  for(let bearing=0;bearing<360;bearing+=15){
    const a=bearing*Math.PI/180,side=turn=>[Math.sin(a+turn),Math.cos(a+turn)];
    const [lx,ly]=side(-Math.PI/2),[rx,ry]=side(Math.PI/2);
    const left=mean('VEL',lx,ly,.4,bearing),right=mean('VEL',rx,ry,.4,bearing);
    assert.ok(left<-30&&right>30,bearing+': '+left+' / '+right);
  }
});
test('small wind patterns match their captions with the radar below',()=>{
  assert.ok(G.pattern('spin',-1.5,0)<-30&&G.pattern('spin',1.5,0)>30);
  assert.ok(G.pattern('spread',0,-1.5)<-30&&G.pattern('spread',0,1.5)>30);
  assert.ok(G.pattern('converge',0,-1.5)>30&&G.pattern('converge',0,1.5)<-30);
});
test('only the overshooting storm rises 5,000 feet above its anvil',()=>{
  const top=kind=>{let best=0;for(let x=-1;x<=1;x+=.05)best=Math.max(best,G.echoTop(kind,x,0)??0);return best;};
  const anvil=G.echoTop('overshoot',.45,0);
  assert.ok(top('overshoot')-anvil>=5);assert.ok(top('flat')-G.echoTop('flat',.45,0)<2);
});
test('direction, distance and beam height from Fort Worth radar to Frisco',()=>{
  const look=G.lookAngle({lat:32.573,lon:-97.303},{lat:33.155,lng:-96.823});
  assert.ok(Math.abs(look.miles-49)<1.5,look.miles);assert.equal(G.direction(look.bearing),'northeast');
  assert.equal(G.direction(look.bearing-90),'northwest');assert.equal(G.direction(look.bearing+90),'southeast');
  assert.ok(look.beamFeet>3000&&look.beamFeet<4000,look.beamFeet);
});
