import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Writable } from 'node:stream';
import { createHandler, parseBox } from '../lib/handler.mjs';
import { buildConfig } from '../scripts/build.mjs';

// Exercise the actual Node handlers and streaming output without requiring a network socket.
const handlers=new Map();
async function serve(t, options={}) {
  const base='http://fixture-'+handlers.size+'.local';handlers.set(base,createHandler({logger:{error(){}},...options}));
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

test('surrounding whitespace in OpenSky environment settings is removed on the server',async t=>{
  const base=await serve(t,{env:{OPENSKY_CLIENT_ID:'  fixture-client\n',OPENSKY_CLIENT_SECRET:'\nfixture-private-secret  '},fetch:async(url,options)=>{
    if(url.includes('/token')){
      assert.equal(options.body.get('client_id'),config.OPENSKY_CLIENT_ID);
      assert.equal(options.body.get('client_secret'),config.OPENSKY_CLIENT_SECRET);
      return Response.json({access_token:'valid-token'});
    }
    return Response.json({time:123,states:null});
  }});
  assert.equal((await fetch(base+'/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96')).status,200);
});
test('authentication DNS errors identify the step and never log raw exceptions or credentials',async t=>{
  const logs=[];
  const base=await serve(t,{env:config,logger:{error:(...args)=>logs.push(args)},fetch:async()=>{
    throw new TypeError('raw secret '+config.OPENSKY_CLIENT_SECRET,{cause:Object.assign(Error('sensitive connection details'),{code:'ENOTFOUND'})});
  }});
  const response=await fetch(base+'/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96');
  assert.equal(response.status,502);const data=await response.json();
  assert.equal(data.code,'OPENSKY_DNS_FAILED');assert.equal(data.stage,'authentication');assert.equal(data.networkCode,'ENOTFOUND');
  assert.equal(logs.length,1);
  assert(!JSON.stringify([logs,data]).includes(config.OPENSKY_CLIENT_SECRET));
  assert(!JSON.stringify([logs,data]).includes('sensitive connection details'));
});
test('aircraft data connection errors distinguish the data step from successful authentication',async t=>{
  const base=await serve(t,{env:config,fetch:async url=>{
    if(url.includes('/token'))return Response.json({access_token:'valid-token'});
    throw new TypeError('fetch failed',{cause:Object.assign(Error('reset'),{code:'ECONNRESET'})});
  }});
  const response=await fetch(base+'/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96');
  const data=await response.json();assert.equal(data.code,'OPENSKY_CONNECTION_FAILED');assert.equal(data.stage,'states');assert.equal(data.networkCode,'ECONNRESET');
});
test('OpenSky timeouts return 504 and redirects remain blocked',async t=>{
  for(const [error,status,code] of [[new DOMException('timed out','TimeoutError'),504,'OPENSKY_TIMEOUT'],[new TypeError('fetch failed',{cause:Error('unexpected redirect')}),502,'OPENSKY_REDIRECT']]) {
    const base=await serve(t,{env:config,fetch:async()=>{throw error;}});
    const response=await fetch(base+'/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96');
    assert.equal(response.status,status);assert.equal((await response.json()).code,code);
  }
});
test('authentication HTTP rejection includes its upstream status without its response body',async t=>{
  const base=await serve(t,{env:config,fetch:async()=>Response.json({error:'invalid_client',detail:config.OPENSKY_CLIENT_SECRET},{status:401})});
  const response=await fetch(base+'/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96');
  const data=await response.json();assert.equal(data.code,'OPENSKY_AUTH_HTTP');assert.equal(data.upstreamStatus,401);assert.equal(data.stage,'authentication');assert(!JSON.stringify(data).includes(config.OPENSKY_CLIENT_SECRET));
});
test('non JSON authentication and data responses have a specific safe diagnostic',async t=>{
  for(const stage of ['authentication','states']) {
    const base=await serve(t,{env:config,fetch:async url=>stage==='states'&&url.includes('/token')?Response.json({access_token:'valid-token'}):new Response('<html>provider error</html>')});
    const response=await fetch(base+'/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96');
    const data=await response.json();assert.equal(data.code,'OPENSKY_INVALID_RESPONSE');assert.equal(data.stage,stage);assert.equal(data.upstreamStatus,200);
  }
});
test('invalid token or state structures are not cached or sent as successful aircraft data',async t=>{
  for(const tokenInvalid of [true,false]) {
    let queries=0;
    const base=await serve(t,{env:config,fetch:async url=>{
      if(url.includes('/token'))return Response.json({access_token:tokenInvalid?'bad\r\ntoken':'valid-token'});
      queries++;return Response.json({unexpected:true});
    }});
    const response=await fetch(base+'/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96');
    assert.equal(response.status,502);assert.equal((await response.json()).code,tokenInvalid?'OPENSKY_TOKEN_INVALID':'OPENSKY_INVALID_RESPONSE');assert.equal(queries,tokenInvalid?0:1);
  }
});

test('an Undici connection timeout retries the same OpenSky endpoint once over IPv4',async t=>{
  let attempts=0,ipv4=0;
  const base=await serve(t,{env:config,fetch:async()=>{attempts++;throw new TypeError('fetch failed',{cause:Object.assign(Error('connect'),{code:'UND_ERR_CONNECT_TIMEOUT'})});},ipv4Fetch:async(url,options)=>{
    ipv4++;
    if(url.includes('/token')){assert.equal(options.body.get('client_secret'),config.OPENSKY_CLIENT_SECRET);return Response.json({access_token:'valid-token'});}
    assert.equal(options.headers.Authorization,'Bearer valid-token');return Response.json({time:123,states:[]});
  }});
  const response=await fetch(base+'/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96');
  assert.equal(response.status,200);assert.equal(attempts,1);assert.equal(ipv4,2);
  const health=await (await fetch(base+'/api/health')).json();assert.equal(health.aircraftApiVersion,3);assert.equal(health.aircraftTransport,'ipv4');
});
test('a failed IPv4 connection is reported without more retries or leaking credentials',async t=>{
  let attempts=0,ipv4=0;
  const base=await serve(t,{env:config,fetch:async()=>{attempts++;throw Object.assign(Error('connect'),{code:'UND_ERR_CONNECT_TIMEOUT'});},ipv4Fetch:async()=>{ipv4++;throw Object.assign(Error(config.OPENSKY_CLIENT_SECRET),{code:'ETIMEDOUT'});}});
  const response=await fetch(base+'/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96');
  assert.equal(response.status,504);const data=await response.json();assert.equal(data.transport,'ipv4');assert.equal(data.initialNetworkCode,'UND_ERR_CONNECT_TIMEOUT');assert.equal(data.networkCode,'ETIMEDOUT');assert.equal(data.stage,'authentication');assert(!JSON.stringify(data).includes(config.OPENSKY_CLIENT_SECRET));assert.equal(attempts,1);assert.equal(ipv4,1);
});
test('DNS, TLS, redirects, and HTTP authentication rejection do not trigger transport retries',async t=>{
  for(const kind of ['dns','tls','redirect','http']) {
    let ipv4=0;
    const base=await serve(t,{env:config,fetch:async()=>{
      if(kind==='http')return new Response('',{status:401});
      if(kind==='redirect')throw new TypeError('fetch failed',{cause:Error('unexpected redirect')});
      throw Object.assign(Error('failed'),{code:kind==='dns'?'ENOTFOUND':'CERT_HAS_EXPIRED'});
    },ipv4Fetch:async()=>{ipv4++;}});
    assert.equal((await fetch(base+'/api/opensky/states?lamin=32&lomin=-98&lamax=34&lomax=-96')).status,502);assert.equal(ipv4,0);
  }
});
