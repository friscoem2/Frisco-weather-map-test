import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Writable } from 'node:stream';
import { createHandler, parseBox } from '../lib/handler.mjs';
import { buildConfig } from '../scripts/build.mjs';

// Exercise the actual Node handlers and streaming output without requiring a network socket.
const handlers=new Map();
async function serve(t, options={}) {
  const base='http://fixture-'+handlers.size+'.local';handlers.set(base,createHandler(options));
  t.after(()=>handlers.delete(base));return base;
}
async function fetch(input, init={}) {
  const url=new URL(input),handler=handlers.get(url.origin);assert(handler,'Known handler fixture');
  class MemoryResponse extends Writable {
    constructor(){super();this.headers=new Headers();this.statusCode=200;this.chunks=[];}
    _write(chunk,encoding,callback){this.chunks.push(Buffer.from(chunk));callback();}
    setHeader(key,value){this.headers.set(key,value);}
    writeHead(status,headers={}){this.statusCode=status;this.headersSent=true;for(const [key,value] of Object.entries(headers))this.setHeader(key,value);return this;}
  }
  const response=new MemoryResponse(),finished=once(response,'finish');
  const headers=Object.fromEntries(new Headers(init.headers));headers.host=url.host;
  const req={method:init.method||'GET',url:url.pathname+url.search,headers};
  await handler(req,response);await finished;
  return new Response([204,304].includes(response.statusCode)||req.method==='HEAD'?null:Buffer.concat(response.chunks),{status:response.statusCode,headers:response.headers});
}
const config={OPENSKY_CLIENT_ID:'fixture-client',OPENSKY_CLIENT_SECRET:'fixture-private-secret',CARTO_API_KEY:'fixture-carto-secret'};
test('browser configuration emits only public routes and no OpenSky or CARTO credentials',()=>{
  const script=buildConfig(config);
  for(const value of Object.values(config))assert(!script.includes(value));
  assert.match(script,/\/api\/carto\/dark_all/);assert.doesNotMatch(script,/OPENSKY_CLIENT|CARTO_API_KEY/);
  assert.throws(()=>buildConfig({}, {pages:true}),/GitHub Pages requires/);
  const pages=buildConfig({WX_PROXY_BASE:'https://weather.example/api',CARTO_ENABLED:'true'},{pages:true});
  assert.match(pages,/https:\/\/weather.example\/api\/carto/);
});
test('aircraft bounds reject missing, inverted, out of range, and excessive areas',()=>{
  for(const query of ['','lamin=&lomin=0&lamax=1&lomax=1','lamin=-91&lomin=0&lamax=1&lomax=1','lamin=2&lomin=0&lamax=1&lomax=1','lamin=0&lomin=0&lamax=30&lomax=30'])assert.throws(()=>parseBox(new URL('http://local/?'+query)));
  assert.equal(parseBox(new URL('http://local/?lamin=32&lomin=-98&lamax=34&lomax=-96')).lamax,34);
});
test('health reveals configuration booleans without revealing values',async t=>{
  const base=await serve(t,{env:config});const response=await fetch(base+'/api/health');const body=await response.text();
  assert.equal(response.status,200);assert.equal(JSON.parse(body).opensky,true);assert.equal(JSON.parse(body).carto,true);
  for(const value of Object.values(config))assert(!body.includes(value));
});
test('Vercel rewrite dispatches to the same health route',async t=>{
  const base=await serve(t);const response=await fetch(base+'/api/index?__route=health');
  assert.equal(response.status,200);assert.equal((await response.json()).ok,true);
});
test('unknown origins, methods, paths and unsafe upstream URLs never invoke weather services',async t=>{
  let calls=0;const base=await serve(t,{env:{},fetch:async()=>{calls++;throw Error('must not be called');}});
  assert.equal((await fetch(base+'/api/health',{headers:{Origin:'https://unapproved.example'}})).status,403);
  assert.equal((await fetch(base+'/api/health',{method:'POST'})).status,405);
  assert.equal((await fetch(base+'/api/absent')).status,404);
  assert.equal((await fetch(base+'/api/upstream?url='+encodeURIComponent('https://127.0.0.1/private'))).status,400);
  assert.equal(calls,0);
});
test('approved GitHub Pages origin supports preflight and byte range headers',async t=>{
  const origin='https://sample.github.io';const base=await serve(t,{env:{ALLOWED_ORIGINS:origin}});
  const response=await fetch(base+'/api/nexrad/',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Headers':'Range'}});
  assert.equal(response.status,204);assert.equal(response.headers.get('Access-Control-Allow-Origin'),origin);assert.match(response.headers.get('Access-Control-Allow-Headers'),/Range/);
});
test('missing OpenSky environment returns a useful configuration error without anonymous requests',async t=>{
  let calls=0;const base=await serve(t,{env:{},fetch:async()=>{calls++;}});
  const response=await fetch(base+'/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96');
  assert.equal(response.status,503);assert.match((await response.json()).error,/hosting environment/);assert.equal(calls,0);
});
test('OpenSky credentials are exchanged on the server and repeated queries reuse the response',async t=>{
  let tokens=0,queries=0;
  const base=await serve(t,{env:config,fetch:async(url,options)=>{
    assert.equal(options.redirect,'error');
    if(url.includes('/token')){tokens++;assert.equal(options.body.get('client_secret'),config.OPENSKY_CLIENT_SECRET);return Response.json({access_token:'private-access-token',expires_in:1800});}
    queries++;assert.equal(options.headers.Authorization,'Bearer private-access-token');return Response.json({time:123,states:[]});
  }});
  const route='/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96';
  assert.equal((await fetch(base+route)).status,200);
  const second=await fetch(base+route);assert.equal(second.headers.get('X-Cache'),'HIT');assert.doesNotMatch(await second.text(),/private/);
  assert.equal(tokens,1);assert.equal(queries,1);
});
test('CARTO requests attach the environment key upstream and never put it in response headers',async t=>{
  const png=Uint8Array.from([137,80,78,71]);let calls=0;
  const base=await serve(t,{env:config,fetch:async(url,options)=>{calls++;assert.equal(new URL(url).searchParams.get('key'),config.CARTO_API_KEY);assert.equal(options.redirect,'error');return new Response(png,{headers:{'Content-Type':'image/png'}});}});
  const response=await fetch(base+'/api/carto/dark_all/2/1/2.png');
  assert.equal(response.status,200);assert.deepEqual(new Uint8Array(await response.arrayBuffer()),png);
  for(const value of response.headers.values())assert(!value.includes(config.CARTO_API_KEY));
  assert.equal((await fetch(base+'/api/carto/dark_all/2/4/2.png')).status,400);assert.equal(calls,1);
});
test('provider errors cannot echo credential-bearing CARTO URLs',async t=>{
  const base=await serve(t,{env:config,fetch:async url=>{throw Error('Failed '+url);}});
  const response=await fetch(base+'/api/carto/dark_all/2/1/2.png');assert.equal(response.status,502);assert(! (await response.text()).includes(config.CARTO_API_KEY));
});
test('NEXRAD streams byte ranges and limits proxy requests to radar paths',async t=>{
  let calls=0;const base=await serve(t,{env:{},fetch:async(url,options)=>{calls++;assert.match(url,/unidata-nexrad-level2.s3.amazonaws.com/);assert.equal(options.headers.Range,'bytes=0-3');return new Response('data',{status:206,headers:{'Content-Range':'bytes 0-3/100','Content-Type':'application/octet-stream'}});}});
  const response=await fetch(base+'/api/nexrad/2026/12/04/KFWS/KFWS20261204_120000_V06',{headers:{Range:'bytes=0-3'}});
  assert.equal(response.status,206);assert.equal(response.headers.get('Content-Range'),'bytes 0-3/100');assert.equal(await response.text(),'data');
  assert.equal((await fetch(base+'/api/nexrad/private')).status,400);assert.equal(calls,1);
});
test('upstream cooldown honors OpenSky Retry-After instead of repeated calls',async t=>{
  let queries=0;const base=await serve(t,{env:config,fetch:async url=>url.includes('/token')?Response.json({access_token:'token'}):(queries++,new Response('',{status:429,headers:{'Retry-After':'90'}}))});
  const route='/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96';
  assert.equal((await fetch(base+route)).status,429);const second=await fetch(base+route);assert.equal(second.status,429);assert(Number(second.headers.get('Retry-After'))>0);assert.equal(queries,1);
});
