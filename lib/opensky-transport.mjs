import { request as httpsRequest } from 'node:https';

// Only the two official OpenSky endpoints are accepted. This transport keeps
// normal TLS verification and never follows a redirect with credentials.
export function fetchOpenSkyIPv4(input,options={},request=httpsRequest) {
  const url=new URL(input);
  const allowed=url.origin==='https://auth.opensky-network.org' && url.pathname==='/auth/realms/opensky-network/protocol/openid-connect/token'
    || url.origin==='https://opensky-network.org' && url.pathname==='/api/states/all';
  if(!allowed || url.username || url.password || url.hash)throw Error('Unsupported OpenSky endpoint');
  const body=options.body==null?undefined:String(options.body);
  const headers=Object.fromEntries(new Headers(options.headers));
  headers.accept='application/json';headers['accept-encoding']='identity';
  if(body!==undefined)headers['content-length']=String(Buffer.byteLength(body));
  return new Promise((resolve,reject)=>{
    const req=request(url,{
      method:options.method||'GET',headers,family:4,autoSelectFamily:false,agent:false,
      rejectUnauthorized:true,signal:options.signal||AbortSignal.timeout(8000)
    },res=>{
      const chunks=[];let bytes=0;
      res.on('error',reject);
      res.on('aborted',()=>reject(Object.assign(Error('OpenSky response interrupted'),{code:'ECONNRESET'})));
      res.on('data',chunk=>{
        bytes+=chunk.length;
        if(bytes>4*1024*1024){res.destroy();req.destroy(Object.assign(Error('OpenSky response exceeds limit'),{code:'RESPONSE_TOO_LARGE'}));return;}
        chunks.push(Buffer.from(chunk));
      });
      res.on('end',()=>{
        const status=res.statusCode||502;
        if(status>=300&&status<400){reject(new TypeError('fetch failed',{cause:Error('unexpected redirect')}));return;}
        try {
          const responseHeaders=new Headers();
          for(const [name,value] of Object.entries(res.headers))if(value!==undefined)responseHeaders.set(name,Array.isArray(value)?value.join(', '):value);
          resolve(new Response([204,304].includes(status)?null:Buffer.concat(chunks),{status,headers:responseHeaders}));
        }catch(error){reject(error);}
      });
    });
    req.on('error',reject);
    req.end(body);
  });
}

export function isOpenSkyConnectTimeout(error) {
  return [error,error?.cause,...(error?.cause?.errors||[])].some(item=>item?.code==='UND_ERR_CONNECT_TIMEOUT');
}
