'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./leaflet-fixture.cjs');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('50 map movements still coalesce into one viewport request',async()=>{
  const {L,map,requests}=fixture();const layer=L.viewportWMS('https://opengeo.ncep.noaa.gov/geoserver/conus/ows',{layers:'conus_bref_qcd'}).addTo(map);
  try {
    await pause(30);
    for(let i=0;i<50;i++){map.emit('movestart');map.x+=100;map.emit('moveend');}
    await pause(1700);assert.equal(requests.length,2);
  } finally {map.removeLayer(layer);}
});
test('small pans still reuse the padded image',async()=>{
  const {L,map,requests}=fixture();const layer=L.viewportWMS('https://opengeo.ncep.noaa.gov/geoserver/conus/ows',{layers:'conus_bref_qcd'}).addTo(map);
  try {await pause(30);map.emit('movestart');map.x+=20;map.emit('moveend');await pause(1700);assert.equal(requests.length,1);}
  finally {map.removeLayer(layer);}
});
test('hidden historical layers do not refetch during a pan',async()=>{
  const {L,map,requests}=fixture();const layer=L.viewportWMS('https://opengeo.ncep.noaa.gov/geoserver/conus/ows',{layers:'conus_bref_qcd',time:'2026-12-04T18:00:00Z',opacity:0}).addTo(map);
  try {await pause(30);map.emit('movestart');map.x+=1000;map.emit('moveend');await pause(1700);assert.equal(requests.length,1);}
  finally {map.removeLayer(layer);}
});
