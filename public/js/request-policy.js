/* Weather requests use the hosted bounded cache when configured. */
(function () {
  'use strict';
  const directFetch=window.fetch.bind(window);
  const hosts=new Set(['api.weather.gov','opengeo.ncep.noaa.gov','mapservices.weather.noaa.gov','api.water.noaa.gov','nowcoast.noaa.gov','tigerweb.geo.census.gov','icestats.weatherradio.org','transmitters.weatherradio.org']);
  function proxyUrl(input) {
    const url=new URL(input,location.href);
    const base=window.WX_CONFIG?.dataProxy;
    return base && hosts.has(url.hostname)?base+'?url='+encodeURIComponent(url.href):url.href;
  }
  async function request(input,init={}) {
    const original=new URL(typeof input==='string'?input:input.url,location.href);
    const target=proxyUrl(original.href);
    const response=await directFetch(target,init);
    if(target!==original.href) {
      const retry=Number(response.headers.get('retry-after')) || 0;
      const stale=response.headers.get('x-cache-stale')==='1';
      document.dispatchEvent(new CustomEvent('aw:upstream-status',{detail:{origin:original.origin,status:response.status,stale,retryAt:retry?Date.now()+retry*1000:0}}));
    }
    return response;
  }
  window.AWRequests={fetch:request,url:proxyUrl};
})();
