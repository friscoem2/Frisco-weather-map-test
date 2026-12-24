const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),zlib=require('node:zlib'),http=require('node:http');
const root=path.resolve(__dirname,'../public');
const {createUpstreamCache,validateUrl}=require('../lib/upstream-cache.cjs');
const app=fs.readFileSync(path.join(root,'js/app.js'),'utf8');
const loadModel=()=>{const m={exports:{}};vm.runInNewContext(fs.readFileSync(path.join(root,'js/alerts-model.js'),'utf8'),{module:m,URLSearchParams,Date,Map,Set,Math,Number});return m.exports;};
const Model=loadModel();
const plain=value=>JSON.parse(JSON.stringify(value));

// Cut down from the NWS lists for Missouri, 10:48 PM CST December 22, 2026.
const urn=(id)=>'urn:oid:2.49.0.1.840.0.'+id;
const alert=(id,event,geometry,extra={})=>({id:'https://api.weather.gov/alerts/'+urn(id),type:'Feature',geometry,properties:{'@id':'https://api.weather.gov/alerts/'+urn(id),id:urn(id),event,sent:'2026-12-22T22:27:00-06:00',expires:'2026-12-22T23:00:00-06:00',ends:'2026-12-22T23:00:00-06:00',headline:event,description:'Text',instruction:'Do this',areaDesc:'Area',severity:'Severe',geocode:{SAME:['029097'],UGC:['MOC097']},affectedZones:['https://api.weather.gov/zones/county/MOC097'],parameters:{CMAMlongtext:['Long']},references:[{identifier:'x'}],...extra}});
const poly=(...points)=>({type:'Polygon',coordinates:[points]});
const tornado=alert('64d0.001.1','Tornado Warning',poly([-94.82,37],[-94.83,37.23],[-94.55,37.27],[-94.22,37.24],[-94.47,37],[-94.62,36.9],[-94.62,37],[-94.82,37]));
const winter=alert('d6ff.003.1','Winter Storm Warning',null,{expires:'2026-12-23T12:00:00-06:00',ends:'2026-12-23T15:00:00-06:00',geocode:{SAME:['029005','029147','029087'],UGC:['MOZ001','MOZ002','MOZ011']}});
const watch=alert('26a6.001.1','Tornado Watch',null,{geocode:{SAME:['029097','029145']}});
const zoneRows={type:'FeatureCollection',features:[
  {type:'Feature',geometry:poly([-95.374,40.581],[-95.765,40.585],[-95.555,40.264],[-95.181,40.262],[-95.374,40.581]),properties:{cap_id:urn('d6ff.003.1')}},
  {type:'Feature',geometry:poly([-94.915,40.575],[-95.203,40.578],[-95.043,40.13],[-94.606,40.126],[-94.915,40.575]),properties:{cap_id:urn('d6ff.003.1')}},
  {type:'Feature',geometry:null,properties:{cap_id:urn('26a6.001.1')}}]};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/geo+json'}});

test('a national list too big to pass on is slimmed, with every alert and its text intact',async()=>{
  const features=Array.from({length:926},(_,i)=>alert('n'+i,'Flood Warning',poly([0,0],[1,0],[1,1],[0,0]),{parameters:{CMAMlongtext:['x'.repeat(7000)]}}));
  const raw=JSON.stringify({type:'FeatureCollection',features}).length;assert(raw>6e6);
  const cache=createUpstreamCache({spacingMs:0,maxBodyBytes:4*1024*1024,fetch:async()=>json({type:'FeatureCollection',features})});
  const result=await cache.get('https://api.weather.gov/alerts/active?status=actual');
  assert.equal(result.status,200);assert(result.body.length<raw/5);
  const list=JSON.parse(result.body).features;assert.equal(list.length,926);
  assert.deepEqual(list[0].geometry,features[0].geometry);assert.equal(list[0].id,features[0].id);
  for(const name of ['event','headline','description','instruction','areaDesc','severity','sent','expires','ends','id','@id'])assert.equal(list[0].properties[name],features[0].properties[name]);
  assert.deepEqual(list[0].properties.geocode.SAME,['029097']);assert.equal(list[0].properties.parameters,undefined);
});
test('everything else keeps the 4 MB limit',async()=>{
  const cache=createUpstreamCache({spacingMs:0,maxBodyBytes:4*1024*1024,fetch:async()=>json({value:'x'.repeat(5e6)})});
  assert.equal((await cache.get('https://api.weather.gov/radar/stations')).status,502);
  assert.equal((await cache.get(Model.shapesUrl(['Flood Watch']))).status,200);
});
test('large lists are sent compressed when the browser accepts it',async()=>{
  const {createHandler}=await import('../lib/handler.mjs');
  const features=Array.from({length:400},(_,i)=>alert('g'+i,'Flood Warning',null));
  const server=http.createServer(createHandler({env:{},fetch:async()=>json({features}),logger:{error(){}}}));
  await new Promise(done=>server.listen(0,done));
  const get=headers=>new Promise((done,fail)=>http.get({port:server.address().port,path:'/api/upstream?url='+encodeURIComponent('https://api.weather.gov/alerts/active?status=actual'),headers},res=>{const parts=[];res.on('data',d=>parts.push(d)).on('end',()=>done({headers:res.headers,body:Buffer.concat(parts)}));}).on('error',fail));
  try{
    const small=await get({'accept-encoding':'gzip, br'}),full=await get({});
    assert.equal(small.headers['content-encoding'],'gzip');assert.match(small.headers.vary,/Accept-Encoding/);
    assert.equal(full.headers['content-encoding'],undefined);assert(small.body.length<full.body.length/5);
    assert.equal(zlib.gunzipSync(small.body).toString(),full.body.toString());
  }finally{server.close();}
});
test('requests are nationwide unless a state is named, and the server allows them',()=>{
  const types=['Tornado Warning','Winter Storm Warning'];
  const national=new URL(Model.listUrl(types)),state=new URL(Model.listUrl(types,'AR'));
  assert.equal(national.searchParams.get('area'),null);assert.equal(national.searchParams.get('event'),'Tornado Warning,Winter Storm Warning');
  assert.equal(state.searchParams.get('area'),'AR');
  assert.equal(new URL(Model.shapesUrl(['Flood Watch','Blizzard Warning','Flood Watch'])).searchParams.get('where'),"prod_type IN ('Blizzard Warning','Flood Watch')");
  for(const url of [national,state,Model.shapesUrl(types)])validateUrl(String(url));
});
test('an alert without a polygon takes the shape of all its zones',()=>{
  const shapes=Model.groupShapes(zoneRows);
  assert.deepEqual([...shapes.keys()],[urn('d6ff.003.1')]);
  const [t,w,v]=Model.withShapes([tornado,winter,watch],shapes);
  assert.equal(t,tornado);assert.equal(w.geometry.type,'MultiPolygon');assert.equal(w.geometry.coordinates.length,2);assert.equal(v.geometry,null);
  assert.equal(winter.geometry,null,'the source list is not changed');
});
test('end times use the hazard end, name another day, and label the zone correctly',()=>{
  const now=Date.parse('2026-12-22T22:48:00-06:00');
  assert.equal(Model.until(tornado.properties,now),'11:00 PM CST');
  assert.match(Model.until(winter.properties,now),/^Wed, Dec 23, 3:00 PM CST$/);
  assert.match(Model.clock('2026-07-04T18:00:00-05:00',now),/CDT$/);assert.equal(Model.clock(null,now),'—');
});
test('dark alert colors are brightened for text and bright ones left alone',()=>{
  assert.equal(Model.readable('#ff8c00'),'#ff8c00');
  const [r,g,b]=[1,3,5].map(i=>parseInt(Model.readable('#7f0000').slice(i,i+2),16));assert(r===255&&g===b&&g<110);
});

// The page's own functions, with the network and the page itself stubbed.
function page({responses,clock=Date.now,city={city:'Frisco',state:'TX',lat:33.155,lng:-96.823}}){
  const pick=(from,to)=>{const i=app.indexOf(from),j=app.indexOf(to,i);assert(i>=0&&j>i,from);return app.slice(i,j);};
  const calls=[],events=[];
  const box={console:{warn(){},log(){}},URLSearchParams,Date:class extends Date{static now(){return clock();}},Map,Set,Math,Number,JSON,Promise,AbortSignal,Infinity,setTimeout,clearTimeout,Error,Object,Array,String,isFinite,
    AlertsModel:Model,localStorage:{getItem:()=>null},document:{documentElement:{classList:{contains:()=>true}},dispatchEvent:e=>events.push(e.type),getElementById:()=>null},CustomEvent:class{constructor(type){this.type=type;}},
    layersOn:{warnings:false,watches:false},STATE_FIPS:{TX:'48',AR:'05',MO:'29'},ALERT_RADIUS_KEY:'r',userLocationLast:null,selectedCityContext:city,countyGeometryCache:new Map(),alertFeatureIndex:new Map(),
    setAlertPolygonLoading(){},clearAlertPolygonLayers(){},renderAlerts(){box.rendered++;},rendered:0,
    fetch:async url=>{const target=new URL(url);calls.push(target);return responses(target);}};
  vm.createContext(box);
  vm.runInContext([
    "var alertDataState={phase:'loading',updatedAt:null,scope:'national'},currentWatchedAlerts=[];",
    pick('function distanceMiles(','\n'),pick('const WATCHED_WARNING_TYPES','// ── ALERT PROXIMITY'),
    pick('// ── ALERT PROXIMITY','function acknowledgeAlertType('),'function updateAlertButtonBadges(){}',
    pick('function refreshNearbyAlerts()','function getAlertId('),pick('function getAlertId(','\nfunction escapeHTML('),
    pick('function getCountyGeoidsFromAlert(','function renderAlertPolygons('),pick('function renderAlertPolygons(','  function makeLayer(')+'}',
    'this.api={loadAlerts,moveAlertsToSelectedCity,near:()=>nearbyAlertFeatures,state:()=>alertDataState,all:()=>currentWatchedAlerts,shapes:a=>alertShapes(a)};'
  ].join('\n'),box);
  return {...box.api,calls,events,go:c=>{box.selectedCityContext=c;return box.api.moveAlertsToSelectedCity();},names:()=>plain(box.api.near().map(a=>a.properties.event+' '+Math.round(a.properties.proximity.miles)))};
}
const JOPLIN={city:'Joplin',state:'MO',lat:37.084,lng:-94.513},MARYVILLE={city:'Maryville',state:'MO',lat:40.346,lng:-94.872},DENVER={city:'Denver',state:'CO',lat:39.739,lng:-104.99};
const live=url=>url.hostname==='api.weather.gov'?json({features:[watch,winter,tornado,alert('x','Small Craft Advisory',null)]}):url.pathname.includes('WWA')?json(zoneRows):json({features:[{type:'Feature',geometry:poly([-94.618,37.05],[-94.06,37.05],[-94.06,37.36],[-94.618,37.36],[-94.618,37.05]),properties:{NAME:'Jasper County',GEOID:'29097'}}]});

test('changing city re-sorts the national list at once, without another download',async()=>{
  const p=page({responses:live});await p.loadAlerts();
  assert.deepEqual(p.names(),[]);assert.equal(p.state().scope,'national');assert.equal(p.all().length,3);
  const before=p.calls.length,moving=p.go(JOPLIN);
  assert.deepEqual(p.names(),['Tornado Warning 0','Tornado Watch 0'],'updated before anything is awaited');
  await moving;assert.equal(p.calls.length,before);
  await p.go(MARYVILLE);assert.deepEqual(p.names(),['Winter Storm Warning 0']);
  assert(p.events.length>=3&&p.events.every(type=>type==='aw:alertschange'));
});
test('a city chosen while alerts are still loading gets its own alerts',async()=>{
  let release;const gate=new Promise(done=>{release=done;});
  const p=page({responses:async url=>{if(url.hostname==='api.weather.gov')await gate;return live(url);}});
  const first=p.loadAlerts(),moving=p.go(JOPLIN);release();await Promise.all([first,moving]);
  assert.deepEqual(p.names(),['Tornado Warning 0','Tornado Watch 0']);
});
test('watches count even when the watch layer is off, using counties if zones are missing',async()=>{
  const p=page({responses:live,city:JOPLIN});await p.loadAlerts();
  assert(p.names().includes('Tornado Watch 0'));
  const county=p.shapes(p.all().find(a=>a.properties.event==='Tornado Watch'));assert.equal(county.length,1);assert.equal(county[0].properties.fallbackCountyName,'Jasper County');
});
test('when the national list fails, the selected state is used and labeled, and it follows the city',async()=>{
  const p=page({city:JOPLIN,responses:url=>url.hostname==='api.weather.gov'&&!url.searchParams.get('area')?json({},502):live(url)});
  await p.loadAlerts();assert.equal(p.state().scope,'MO');
  await p.go(DENVER);assert.equal(p.state().scope,'CO');
  const areas=p.calls.filter(u=>u.hostname==='api.weather.gov').map(u=>u.searchParams.get('area'));assert.deepEqual(areas,[null,'MO',null,'CO']);
  assert(!areas.includes('TX'));
});
test('one slow answer keeps the last national list, without alerts that have ended',async()=>{
  let up=true,now=Date.parse('2026-12-22T22:40:00-06:00');
  const p=page({city:JOPLIN,clock:()=>now,responses:url=>up||url.pathname.includes('MapServer')?live(url):json({},504)});
  await p.loadAlerts();const checked=p.state().updatedAt;assert.deepEqual(p.names(),['Tornado Warning 0','Tornado Watch 0']);
  up=false;now+=60000;await p.loadAlerts();
  assert.equal(p.state().scope,'national');assert.equal(p.state().updatedAt,checked,'still shows when it was really checked');assert.equal(p.names().length,2);
  now+=200000;await p.loadAlerts();assert.equal(p.names().length,2);
  assert.equal(Model.active(tornado,Date.parse('2026-12-22T23:01:00-06:00')),false);assert.equal(Model.active(winter,Date.parse('2026-12-22T23:01:00-06:00')),true);
  now+=100000;await p.loadAlerts();assert.equal(p.state().phase,'unavailable','too old to keep, and the state list failed too');
});
test('a total failure is reported as unavailable, never as "no alerts"',async()=>{
  const p=page({responses:()=>json({},500)});await p.loadAlerts();
  assert.equal(p.state().phase,'unavailable');assert.equal(p.state().updatedAt,null);
  assert.match(Model.status({...p.state()}),/isn’t loading/);
});
test('the status line names the city and says when it covers less than the country',()=>{
  const base={phase:'ready',updatedAt:Date.now(),scope:'national',place:'Bentonville, AR',radius:150,tracking:false,warnings:1,watches:2,national:{warnings:131,watches:129},unplaced:0};
  assert.match(Model.status(base),/^1 warning and 2 watches within 150 miles of Bentonville, AR\. Nationwide: 131 warnings and 129 watches\. Checked /);
  assert.match(Model.status({...base,scope:'AR'}),/covers AR only/);assert.doesNotMatch(Model.status({...base,scope:'AR'}),/Nationwide/);
  assert.match(Model.status({...base,unplaced:3}),/3 alerts have no mapped area/);
});
test('marine and whole-state codes are not looked up as counties',()=>{
  const fn=vm.runInNewContext('('+app.slice(app.indexOf('function getCountyGeoidsFromAlert('),app.indexOf('const countyRequests'))+')');
  assert.deepEqual(plain(fn({properties:{geocode:{SAME:['048085','077650','073535','048000','072001','091001']}}})),['48085','72001']);
});
