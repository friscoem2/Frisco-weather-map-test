'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {EventEmitter}=require('node:events');
function fixture(options={}) {
  const point=(x,y)=>({x,y});
  const geo=(a,b)=>{
    const sw={lat:Math.min(a.lat,b.lat),lng:Math.min(a.lng,b.lng)},ne={lat:Math.max(a.lat,b.lat),lng:Math.max(a.lng,b.lng)};
    return {getSouthWest:()=>sw,getNorthEast:()=>ne,contains:v=>{const lo=v.getSouthWest(),hi=v.getNorthEast();
      return lo.lat>=sw.lat&&lo.lng>=sw.lng&&hi.lat<=ne.lat&&hi.lng<=ne.lng;}};
  };
  class Layer extends EventEmitter {
    fire(name,data){if(name!=='error' || this.listenerCount(name))this.emit(name,data);return this;}
    addTo(map){map.addLayer(this);return this;}
    static extend(spec){class Result extends Layer {constructor(...args){super();spec.initialize?.apply(this,args);}}
      Object.assign(Result.prototype,spec);return Result;}
  }
  class MapDouble {
    constructor(){this.x=0;this.y=0;this.zoom=12;this.layers=new Set();this.events=new Map();}
    on(names,fn,ctx){for(const name of names.split(' ')){if(!this.events.has(name))this.events.set(name,[]);this.events.get(name).push({fn,ctx});}return this;}
    off(names,fn,ctx){for(const name of names.split(' '))this.events.set(name,(this.events.get(name)||[]).filter(v=>v.fn!==fn||v.ctx!==ctx));return this;}
    emit(name){for(const v of this.events.get(name)||[])v.fn.call(v.ctx);}
    addLayer(layer){this.layers.add(layer);layer.onAdd?.(this);return this;}
    removeLayer(layer){if(this.layers.delete(layer)){layer.onRemove?.(this);layer.fire?.('remove');}return this;}
    hasLayer(layer){return this.layers.has(layer);}
    getZoom(){return this.zoom;}
    getPixelBounds(){return {min:point(this.x,this.y),max:point(this.x+1000,this.y+600)};}
    unproject(p){return {lat:-p.y,lng:p.x};}
    getBounds(){const b=this.getPixelBounds();return geo(this.unproject(b.min),this.unproject(b.max));}
  }
  const images=[],requests=[];
  const L={Layer,setOptions:(target,value)=>target.options={...value},point,latLngBounds:geo,
    CRS:{EPSG3857:{project:p=>({x:p.lng,y:p.lat})}},imageOverlay:(url,b,settings)=>{
      const image=new Layer();image.options=settings;image.setOpacity=value=>{image.opacity=value;return image;};
      image.bringToFront=()=>{image.order='front';return image;};image.bringToBack=()=>{image.order='back';return image;};
      image.addTo=map=>{map.addLayer(image);setTimeout(()=>image.fire('load'),options.decodeMs || 0);return image;};
      images.push(image);return image;
    }};
  const window={L,AWRequests:{fetch:async(url,settings)=>{
    requests.push(url);
    if(options.fetch)return options.fetch(url,settings);
    return new Response(Buffer.from('image'),{headers:{'Content-Type':'image/png'}});
  }}};
  const context=vm.createContext({window,URL,URLSearchParams,AbortController,setTimeout,clearTimeout,console});
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,'../public/js/viewport-wms.js'),'utf8'),context);
  return {L,map:new MapDouble(),MapDouble,requests,images,context};
}
module.exports={fixture};
