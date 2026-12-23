'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createUpstreamCache,validateUrl}=require('../lib/upstream-cache.cjs');
const read=file=>fs.readFileSync(path.resolve(__dirname,'../public',file),'utf8');
const context=vm.createContext({window:{},URL});
vm.runInContext(read('js/wx/weather-radio-model.js'),context);
const M=context.window.AWWeatherRadioModel,saved=JSON.parse(read('stations/weather-radio.json'));
const streams=M.streamsByCall(saved),stations=M.buildStations(saved,streams),by=call=>stations.find(s=>s.call===call);

test('every saved transmitter gets a place on the map and every saved stream finds its transmitter',()=>{
  assert.equal(stations.length,1035);assert.equal(saved.icestats.source.length,74);
  assert.equal(stations.filter(s=>s.stream).length,74);
  for(const s of stations){assert.match(s.freq,/^162\.(400|425|450|475|500|525|550)$/,s.call);assert.ok(s.name);}
});
test('Dallas and Fort Worth are the closest stations to Frisco with audio',()=>{
  const near=M.nearest(stations.filter(s=>s.stream),{lat:33.155,lng:-96.823},2);
  assert.deepEqual([...near.map(n=>n.station.call)],['KEC56','KEC55']);assert.ok(Math.abs(near[0].miles-19.2)<.3);
  const dallas=by('KEC56');
  assert.equal(dallas.name,'Dallas, TX');assert.equal(dallas.freq,'162.400');assert.equal(dallas.stream.url,'https://wxr.gwes-cdn.net/KEC56');
  assert.equal(dallas.stream.by,'DFW-EAS');assert.ok(dallas.counties.includes('Collin')&&dallas.counties.includes('Denton'));
});
test('stream addresses are always HTTPS on the known audio host',()=>{
  const url=listenurl=>M.readStream({listenurl})?.url;
  assert.equal(url('http://wxr.gwes-cdn.net:80/KEC56'),'https://wxr.gwes-cdn.net/KEC56');
  for(const bad of ['https://example.com/KEC56','javascript:alert(1)','https://wxr.gwes-cdn.net/admin/stats','https://wxr.gwes-cdn.net/','',null])assert.equal(url(bad),undefined,String(bad));
});
test('alternate mounts match their station, and a main stream is preferred in either order',()=>{
  const a={listenurl:'https://wxr.gwes-cdn.net/KDO89-Alt2'},b={listenurl:'https://wxr.gwes-cdn.net/KDO89'};
  assert.equal(M.streamsByCall({icestats:{source:a}}).get('KDO89').url,a.listenurl);
  for(const source of [[a,b],[b,a]])assert.equal(M.streamsByCall({icestats:{source}}).get('KDO89').url,b.listenurl);
  assert.equal(M.streamsByCall({icestats:{}}).size,0);
});
test('status is carried through and unusable coordinates are skipped',()=>{
  assert.equal(by('KJY87').status,'out');
  const t=(LAT,LON)=>({LAT,LON,SITENAME:'X',SITESTATE:'TX',FREQ:'162.400'});
  assert.deepEqual([...M.buildStations({transmitters:{A:t('',''),B:t('x','1'),C:t('33','-97'),D:t('133','-97')}},new Map()).map(s=>s.call)],['C']);
});
test('the server relays only the two station feeds, and reuses them',async()=>{
  for(const host of ['icestats','transmitters']){
    assert.equal(validateUrl('https://'+host+'.weatherradio.org/').pathname,'/');
    for(const bad of ['/admin','/?x=1'])assert.throws(()=>validateUrl('https://'+host+'.weatherradio.org'+bad),/not allowed/);
  }
  assert.throws(()=>validateUrl('https://wxr.gwes-cdn.net/KEC56'),/not allowed/);
  let calls=0,time=1000;
  const cache=createUpstreamCache({now:()=>time,spacingMs:0,fetch:async()=>{calls++;return new Response('{"icestats":{}}',{headers:{'Content-Type':'application/json'}});}});
  const get=()=>cache.get('https://icestats.weatherradio.org/');
  await get();time+=60000;await get();assert.equal(calls,1);time+=120000;await get();assert.equal(calls,2);
});
