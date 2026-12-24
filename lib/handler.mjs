import cacheModule from './upstream-cache.cjs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { fetchOpenSkyIPv4, isOpenSkyConnectTimeout } from './opensky-transport.mjs';

const gzip = promisify(zlib.gzip);
const TOKEN_URL = 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';
const STATES_URL = 'https://opensky-network.org/api/states/all';
const S3 = 'https://unidata-nexrad-level2.s3.amazonaws.com';
const NWPS = 'https://api.water.noaa.gov/nwps/v1';
const NWPS_PATH = /^\/gauges\/[a-z0-9]{3,15}(?:\/stageflow(?:\/(?:observed|forecast))?)?$/i;

function openskyError(code, message, stage, details={}) {
  return Object.assign(new Error(message),{status:502,code,stage,...details});
}

function openskyNetworkError(error, stage) {
  const causes=[error,error?.cause,...(error?.cause?.errors||[])];
  const codes=causes.map(item=>item?.code).filter(value=>typeof value==='string');
  const networkCode=codes.find(code=>/^[A-Z][A-Z0-9_]{1,63}$/.test(code));
  const prefix=stage==='authentication'?'OpenSky sign-in':'OpenSky aircraft data';
  if(causes.some(item=>['TimeoutError','AbortError'].includes(item?.name)) || codes.some(code=>/TIMEOUT|TIMEDOUT/.test(code)))
    return openskyError('OPENSKY_TIMEOUT',prefix+' timed out from the hosting server.',stage,{status:504,networkCode});
  if(codes.some(code=>['ENOTFOUND','EAI_AGAIN'].includes(code)))
    return openskyError('OPENSKY_DNS_FAILED',prefix+' hostname could not be resolved by the hosting server.',stage,{networkCode});
  if(causes.some(item=>item?.message==='unexpected redirect'))
    return openskyError('OPENSKY_REDIRECT',prefix+' returned an unexpected redirect. The server did not forward credentials.',stage);
  return openskyError('OPENSKY_CONNECTION_FAILED',prefix+' connection failed from the hosting server.',stage,{networkCode});
}

export function parseBox(url, maxArea = 25) {
  const names = ['lamin','lomin','lamax','lomax'];
  if (names.some(k => !url.searchParams.has(k) || !url.searchParams.get(k).trim())) throw Object.assign(Error('All four bounding coordinates are required'), {status:400});
  const box = Object.fromEntries(names.map(k => [k, Number(url.searchParams.get(k))]));
  if (!Object.values(box).every(Number.isFinite) || box.lamin < -90 || box.lamax > 90 || box.lomin < -180 || box.lomax > 180 || box.lamin >= box.lamax || box.lomin >= box.lomax) throw Object.assign(Error('Invalid geographic bounds'), {status:400});
  if ((box.lamax-box.lamin)*(box.lomax-box.lomin) > maxArea) throw Object.assign(Error('Aircraft query area exceeds '+maxArea+' square degrees'), {status:400});
  return box;
}

export function createHandler({env = process.env, fetch:fetcher = globalThis.fetch, logger=console, ipv4Fetch=fetchOpenSkyIPv4} = {}) {
  const cache = cacheModule.createUpstreamCache({
    fetch:fetcher, userAgent:env.NWS_USER_AGENT || 'FriscoWeatherWebapp/1.0',
    maxBytes:Math.min(128, Math.max(16, Number(env.UPSTREAM_CACHE_MB)||48))*1024*1024,
    maxBodyBytes:4*1024*1024
  });
  let token = null, tokenExpires = 0, tokenPromise = null;
  const states = new Map(), pendingStates = new Map();
  let openskyRetryAt = 0;
  const deadline = () => AbortSignal.timeout(20000);
  const fetchSafe = (url, options={}) => fetcher(url,{redirect:'error',signal:deadline(),...options});
  const clientId=String(env.OPENSKY_CLIENT_ID||'').trim();
  const clientSecret=String(env.OPENSKY_CLIENT_SECRET||'').trim();
  let preferOpenSkyIPv4=false;

  async function openskyFetch(url,stage,options) {
    if(preferOpenSkyIPv4) {
      try{return await ipv4Fetch(url,{...options,signal:AbortSignal.timeout(8000)});}
      catch(error){throw Object.assign(openskyNetworkError(error,stage),{transport:'ipv4'});}
    }
    try {return await fetchSafe(url,{...options,signal:AbortSignal.timeout(12000)});}
    catch(error) {
      if(!isOpenSkyConnectTimeout(error))throw openskyNetworkError(error,stage);
      try {
        const response=await ipv4Fetch(url,{...options,signal:AbortSignal.timeout(8000)});
        preferOpenSkyIPv4=true;
        return response;
      }catch(fallbackError){
        throw Object.assign(openskyNetworkError(fallbackError,stage),{transport:'ipv4',initialNetworkCode:'UND_ERR_CONNECT_TIMEOUT'});
      }
    }
  }
  async function openskyJSON(response,stage) {
    try {return await response.json();}
    catch(error) {
      if(!(error instanceof SyntaxError))throw openskyNetworkError(error,stage);
      throw openskyError('OPENSKY_INVALID_RESPONSE','OpenSky returned an unreadable '+(stage==='authentication'?'sign-in':'aircraft data')+' response.',stage,{upstreamStatus:response.status});
    }
  }

  async function getToken(force = false) {
    if (!clientId || !clientSecret) throw openskyError('OPENSKY_NOT_CONFIGURED','Set OPENSKY_CLIENT_ID and OPENSKY_CLIENT_SECRET in the hosting environment','configuration',{status:503});
    if(/[\r\n]/.test(clientId+clientSecret))throw openskyError('OPENSKY_CONFIG_INVALID','OpenSky environment values contain a line break. Enter each credential as one value.','configuration',{status:503});
    if (!force && token && Date.now() < tokenExpires-60000) return token;
    if (tokenPromise) return tokenPromise;
    tokenPromise = (async () => {
      const response = await openskyFetch(TOKEN_URL, 'authentication', {
        method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({grant_type:'client_credentials',client_id:clientId,client_secret:clientSecret})
      });
      if (!response.ok) {
        await response.body?.cancel();
        const reason=[400,401].includes(response.status)?'OpenSky rejected the API client credentials. Check the client ID and secret in Vercel.':response.status===403?'OpenSky denied the sign-in request from the hosting server.':response.status===429?'OpenSky sign-in is temporarily rate limited.':'OpenSky sign-in returned HTTP '+response.status+'.';
        throw openskyError('OPENSKY_AUTH_HTTP',reason,'authentication',{upstreamStatus:response.status});
      }
      const data = await openskyJSON(response,'authentication');
      if (!data || typeof data.access_token!=='string' || !/^[A-Za-z0-9._~+/=-]+$/.test(data.access_token)) throw openskyError('OPENSKY_TOKEN_INVALID','OpenSky sign-in did not return a usable access token.','authentication',{upstreamStatus:response.status});
      token=data.access_token; tokenExpires=Date.now()+(Number(data.expires_in)||1800)*1000;
      return token;
    })().finally(() => {tokenPromise=null;});
    return tokenPromise;
  }

  return async function handler(req, res) {
    const send = (status, body, headers={}) => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, {'Cache-Control':'no-store',...headers});
      res.end(req.method==='HEAD'?undefined:body);
    };
    const json = (status, body, headers={}) => send(status,JSON.stringify(body),{'Content-Type':'application/json; charset=utf-8',...headers});
    const controller = new AbortController();
    res.once('close', () => {if(!res.writableEnded)controller.abort();});
    try {
      const url = new URL(req.url,'https://localhost');
      // Vercel's rewrite supplies the path; the local dev server uses the original URL.
      if (['/api','/api/','/api/index','/api/index.mjs'].includes(url.pathname) && url.searchParams.has('__route')) url.pathname='/api/'+url.searchParams.get('__route');
      url.searchParams.delete('__route');
      const origin = req.headers.origin;
      const allowed = String(env.ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean);
      if(origin) {
        const incoming = new URL(origin);
        const sameOrigin = ['https:','http:'].includes(incoming.protocol) && incoming.host===req.headers.host;
        if (!sameOrigin && !allowed.includes(origin)) return json(403,{error:'Origin is not allowed'});
        res.setHeader('Access-Control-Allow-Origin',origin);
        res.setHeader('Vary','Origin');
        res.setHeader('Access-Control-Allow-Methods','GET, HEAD, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Range, Content-Type');
        res.setHeader('Access-Control-Expose-Headers','Content-Range, Accept-Ranges, X-Cache, X-Cache-Stale, Retry-After, X-Rate-Limit-Remaining, X-Rate-Limit-Retry-After-Seconds');
      }
      res.setHeader('X-Content-Type-Options','nosniff');
      if (req.method==='OPTIONS') return send(204,'');
      if (!['GET','HEAD'].includes(req.method)) return json(405,{error:'Method not allowed'},{Allow:'GET, HEAD, OPTIONS'});
      if(url.pathname==='/api/health') return json(200,{ok:true,opensky:!!(clientId&&clientSecret),carto:!!env.CARTO_API_KEY,aircraftApiVersion:3,aircraftTransport:preferOpenSkyIPv4?'ipv4':'fetch-with-ipv4-fallback',time:new Date().toISOString()});
      if(url.pathname==='/api/cache/status') return json(200,{scope:'current warm server instance',...cache.stats()});
      if(url.pathname==='/api/upstream') {
        const result = await cache.get(url.searchParams.get('url')||'',{signal:controller.signal});
        // Large JSON goes out compressed: quicker on phones, and well inside the host's response limit.
        if(result.body.length>64*1024 && /json/i.test(result.headers['Content-Type']) && /\bgzip\b/i.test(req.headers['accept-encoding']||'')) {
          return send(result.status,await gzip(result.body),{...result.headers,'Content-Encoding':'gzip','Vary':origin?'Origin, Accept-Encoding':'Accept-Encoding'});
        }
        return send(result.status,result.body,result.headers);
      }
      if(url.pathname==='/api/opensky/states') {
        const box=parseBox(url, Math.min(25,Math.max(1,Number(env.MAX_AREA_SQDEG)||25)));
        const query=new URLSearchParams(Object.entries(box).map(([k,v])=>[k,String(v)]));
        if(url.searchParams.get('extended')==='1')query.set('extended','1');
        const key=query.toString(), ttl=Math.min(60,Math.max(10,Number(env.CACHE_SECONDS)||10))*1000;
        const hit=states.get(key);
        if(hit && Date.now()-hit.at<ttl) return send(200,hit.body,{...hit.headers,'X-Cache':'HIT'});
        if(Date.now()<openskyRetryAt)return json(429,{error:'OpenSky requests are paused after a rate limit response'},{'Retry-After':String(Math.ceil((openskyRetryAt-Date.now())/1000))});
        let pending=pendingStates.get(key);
        if(!pending) {
          pending=(async()=>{
            let tok=await getToken();
            let response=await openskyFetch(STATES_URL+'?'+query,'states',{headers:{Authorization:'Bearer '+tok}});
            if(response.status===401) {await response.body?.cancel();tok=await getToken(true);response=await openskyFetch(STATES_URL+'?'+query,'states',{headers:{Authorization:'Bearer '+tok}});}
            const headers={'Content-Type':'application/json; charset=utf-8'};
            for(const name of ['X-Rate-Limit-Remaining','X-Rate-Limit-Retry-After-Seconds','Retry-After']) {const value=response.headers.get(name);if(value)headers[name]=value;}
            if(response.status===429){const seconds=Math.max(60,Number(headers['X-Rate-Limit-Retry-After-Seconds'])||Number(headers['Retry-After'])||60);openskyRetryAt=Date.now()+seconds*1000;}
            if(!response.ok){await response.body?.cancel();return {status:response.status,body:JSON.stringify({error:response.status===403?'OpenSky denied aircraft data access from the hosting server.':response.status===429?'OpenSky credit limit reached.':'OpenSky aircraft data returned HTTP '+response.status,code:'OPENSKY_STATES_HTTP',stage:'states',upstreamStatus:response.status}),headers};}
            const data=await openskyJSON(response,'states');
            if(!data || !Number.isFinite(data.time) || !(data.states===null || Array.isArray(data.states)))throw openskyError('OPENSKY_INVALID_RESPONSE','OpenSky returned an unexpected aircraft data format.','states',{upstreamStatus:response.status});
            const body=JSON.stringify(data);
            states.set(key,{at:Date.now(),body,headers});
            while(states.size>100)states.delete(states.keys().next().value);
            return {status:200,body,headers};
          })().finally(()=>pendingStates.delete(key));
          pendingStates.set(key,pending);
        }
        const result=await pending;
        return send(result.status,result.body,{...result.headers,'X-Cache':'MISS'});
      }
      if(url.pathname.startsWith('/api/carto/')) {
        const match=/^\/api\/carto\/(dark_all|light_all|voyager)\/(\d{1,2})\/(\d{1,8})\/(\d{1,8})(@2x)?\.png$/.exec(url.pathname);
        if(!match || +match[2]>20 || +match[3]>=2**(+match[2]) || +match[4]>=2**(+match[2]))return json(400,{error:'Invalid basemap tile'});
        if(!env.CARTO_API_KEY)return json(503,{error:'Set CARTO_API_KEY in the hosting environment'});
        const [,style,z,x,y,retina='']=match;
        const upstream='https://basemaps.cartocdn.com/rastertiles/'+style+'/'+z+'/'+x+'/'+y+retina+'.png?key='+encodeURIComponent(env.CARTO_API_KEY);
        const response=await fetchSafe(upstream,{signal:AbortSignal.any([deadline(),controller.signal])});
        if(!response.ok){await response.body?.cancel();return json(502,{error:'Basemap provider returned HTTP '+response.status});}
        if(!String(response.headers.get('content-type')).startsWith('image/')) {await response.body?.cancel();return json(502,{error:'Basemap provider did not return a tile'});}
        const body=Buffer.from(await response.arrayBuffer());
        return send(200,body,{'Content-Type':'image/png','Cache-Control':'public, max-age=3600, s-maxage=86400'});
      }
      if(url.pathname.startsWith('/api/nwps/')) {
        const rest=url.pathname.slice('/api/nwps'.length);
        if(!NWPS_PATH.test(rest))return json(400,{error:'Unsupported river gauge path'});
        const result=await cache.get(NWPS+rest,{signal:controller.signal});
        return send(result.status,result.body,result.headers);
      }
      if(url.pathname==='/api/nexrad' || url.pathname.startsWith('/api/nexrad/')) {
        const rest=url.pathname.slice('/api/nexrad'.length)||'/';
        const query=new URLSearchParams();
        if(rest==='/') {
          if(url.searchParams.get('list-type')!=='2' || !/^\d{4}\/\d{2}\/\d{2}\/[A-Z0-9]{4}\/$/.test(url.searchParams.get('prefix')||''))return json(400,{error:'A dated radar station listing is required'});
          query.set('list-type','2');query.set('prefix',url.searchParams.get('prefix'));query.set('max-keys','1000');
          const after=url.searchParams.get('start-after');
          if(after){if(!after.startsWith(query.get('prefix')) || !/^[A-Z0-9_/.]+$/i.test(after))return json(400,{error:'Invalid listing cursor'});query.set('start-after',after);}
        } else if(!/^\/\d{4}\/\d{2}\/\d{2}\/[A-Z0-9]{4}\/[A-Z0-9]{4}\d{8}_\d{6}_V\d{2}(?:\.gz)?$/.test(rest))return json(400,{error:'Invalid radar volume path'});
        const headers={};
        if(req.headers.range){if(!/^bytes=\d+-\d*$/.test(req.headers.range))return json(400,{error:'Only a single byte range is supported'});headers.Range=req.headers.range;}
        const response=await fetchSafe(S3+rest+(query.size?'?'+query:''),{method:req.method,headers,signal:AbortSignal.any([deadline(),controller.signal])});
        const out={'Cache-Control':rest==='/'?'no-store':'public, max-age=3600','Content-Type':response.headers.get('content-type')||'application/octet-stream'};
        for(const name of ['content-range','accept-ranges','etag','last-modified']) {const v=response.headers.get(name);if(v)out[name]=v;}
        res.writeHead(response.status,out);
        if(req.method==='HEAD'||!response.body){await response.body?.cancel();return res.end();}
        await pipeline(Readable.fromWeb(response.body),res);
        return;
      }
      return json(404,{error:'API route not found'});
    } catch(error) {
      if(res.destroyed)return;
      if(res.headersSent){res.destroy();return;}
      const status=error.status || (['AbortError','TimeoutError'].includes(error.name)?504:502);
      if(error.code?.startsWith('OPENSKY_')) {
        const details={code:error.code,stage:error.stage,...(error.upstreamStatus?{upstreamStatus:error.upstreamStatus}:{}),...(error.networkCode?{networkCode:error.networkCode}:{}),...(error.transport?{transport:error.transport}:{}),...(error.initialNetworkCode?{initialNetworkCode:error.initialNetworkCode}:{})};
        // Log only fixed diagnostic fields, never tokens, environment values, URLs or exception text.
        logger.error('OpenSky request failed',details);
        return json(status,{error:error.message,...details});
      }
      // Never send fetch exceptions containing credential-bearing upstream URLs.
      return json(status,{error:error.status?error.message:status===504?'Weather request timed out':'Weather provider request failed'});
    }
  };
}
