import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { fetchOpenSkyIPv4, isOpenSkyConnectTimeout } from '../lib/opensky-transport.mjs';

const tokenURL='https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';
function fixture(status=200,body='{"access_token":"fixture-token"}') {
  const calls=[];
  function request(url,options,callback){
    const req=new EventEmitter();
    req.end=value=>{
      calls.push({url,options,body:value});
      queueMicrotask(()=>{
        const res=Readable.from([Buffer.from(body)]);res.statusCode=status;res.headers={'content-type':'application/json'};
        callback(res);
      });
    };
    req.destroy=error=>queueMicrotask(()=>req.emit('error',error));
    return req;
  }
  return {request,calls};
}
test('IPv4 transport uses the official hostname, certificate verification, and form encoding',async()=>{
  const {request,calls}=fixture();
  const response=await fetchOpenSkyIPv4(tokenURL,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:'fixture-client',client_secret:'fixture-secret'})},request);
  assert.equal((await response.json()).access_token,'fixture-token');
  const call=calls[0];assert.equal(call.url.hostname,'auth.opensky-network.org');assert.equal(call.options.family,4);assert.equal(call.options.rejectUnauthorized,true);assert.equal(call.options.autoSelectFamily,false);assert.equal(call.options.agent,false);assert.equal(call.options.headers['content-type'],'application/x-www-form-urlencoded');assert.equal(call.options.headers['accept-encoding'],'identity');assert.equal(Number(call.options.headers['content-length']),Buffer.byteLength(call.body));assert(call.body.includes('fixture-secret'));
});
test('IPv4 transport refuses arbitrary hosts or credential-bearing URLs',()=>{
  for(const url of ['https://example.com/token','http://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token','https://auth.opensky-network.org/private',tokenURL+'#fragment',tokenURL.replace('https://','https://user:pass@')])assert.throws(()=>fetchOpenSkyIPv4(url),/Unsupported/);
});
test('IPv4 transport never follows a redirect or sends a second request',async()=>{
  const {request,calls}=fixture(302,'redirect');
  await assert.rejects(fetchOpenSkyIPv4(tokenURL,{method:'POST',body:'fixture-secret'},request),error=>error.cause?.message==='unexpected redirect');assert.equal(calls.length,1);
});
test('IPv4 transport preserves HTTP errors for the handler to classify',async()=>{
  const {request}=fixture(401,'{"error":"invalid_client"}');
  const response=await fetchOpenSkyIPv4(tokenURL,{},request);assert.equal(response.status,401);assert.equal((await response.json()).error,'invalid_client');
});
test('only the specific Undici connection timeout enables the fallback',()=>{
  assert(isOpenSkyConnectTimeout(new TypeError('fetch failed',{cause:{code:'UND_ERR_CONNECT_TIMEOUT'}})));
  for(const code of ['ENOTFOUND','CERT_HAS_EXPIRED','ECONNRESET','UND_ERR_HEADERS_TIMEOUT'])assert(!isOpenSkyConnectTimeout({cause:{code}}));
});
