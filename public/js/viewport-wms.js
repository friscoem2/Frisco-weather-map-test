/* One bounded GetMap image per settled viewport instead of a tiled request fan-out. */
(function () {
  'use strict';
  const L=window.L;if(!L)return;
  const ViewportWMS=L.Layer.extend({
    initialize(url,options={}) {
      L.setOptions(this,options);this._url=url;
      this.wmsParams={service:'WMS',request:'GetMap',version:options.version||'1.3.0',layers:options.layers,styles:options.styles||'',format:options.format||'image/png',transparent:options.transparent!==false,crs:'EPSG:3857',...(options.time?{time:options.time}:{})};
      this._opacity=options.opacity??.75;this._timer=null;this._generation=0;this._lastRequest=0;
    },
    onAdd(map) {this._map=map;map.on('moveend zoomend resize',this._onMove,this);map.on('movestart',this._cancelPending,this);this._schedule(0);},
    onRemove(map) {
      map.off('moveend zoomend resize',this._onMove,this);map.off('movestart',this._cancelPending,this);
      this._cancelPending();if(this._image)map.removeLayer(this._image);this._image=null;this._coverage=null;
      if(this._objectUrl)URL.revokeObjectURL(this._objectUrl);this._objectUrl=null;this._map=null;
    },
    _cancelPending() {clearTimeout(this._timer);this._generation++;if(this._controller)this._controller.abort();this._loading=false;},
    _onMove() {
      if(this.options.time && this._opacity===0)return;
      if(this._coverage && this._map.getZoom()===this._loadedZoom && this._coverage.contains(this._map.getBounds()))return;
      this._schedule(500);
    },
    _schedule(delay=0) {clearTimeout(this._timer);this._timer=setTimeout(()=>this._load(),Math.max(delay,1500-(Date.now()-this._lastRequest)));},
    async _load() {
      if(!this._map)return;
      const map=this._map, zoom=map.getZoom();
      this._cancelPending();const generation=this._generation;
      const controller=this._controller=new AbortController();
      this._loading=true;this.fire('loading');this._lastRequest=Date.now();
      // Snap a padded image to a stable pixel grid so small pans can reuse it.
      const pixelBounds=map.getPixelBounds();
      const min=L.point(Math.floor((pixelBounds.min.x-128)/128)*128,Math.floor((pixelBounds.min.y-128)/128)*128);
      const max=L.point(Math.ceil((pixelBounds.max.x+128)/128)*128,Math.ceil((pixelBounds.max.y+128)/128)*128);
      const bounds=L.latLngBounds(map.unproject(min,zoom),map.unproject(max,zoom));
      const sw=L.CRS.EPSG3857.project(bounds.getSouthWest()),ne=L.CRS.EPSG3857.project(bounds.getNorthEast());
      const factor=Math.min(1,1280/(max.x-min.x),900/(max.y-min.y));
      const params=new URLSearchParams({...this.wmsParams,bbox:[sw.x,sw.y,ne.x,ne.y].map(n=>n.toFixed(2)).join(','),width:Math.max(1,Math.round((max.x-min.x)*factor)),height:Math.max(1,Math.round((max.y-min.y)*factor))});
      let candidate=null,objectUrl=null;
      try {
        const response=await window.AWRequests.fetch(this._url+'?'+params,{signal:controller.signal});
        if(!response.ok)throw new Error('Radar HTTP '+response.status);
        const blob=await response.blob();
        if(!blob.type.startsWith('image/'))throw new Error('Radar service returned a non-image response');
        if(generation!==this._generation || !this._map)return;
        objectUrl=URL.createObjectURL(blob);
        candidate=L.imageOverlay(objectUrl,bounds,{opacity:0,interactive:false,pane:this.options.pane||'overlayPane',className:this.options.className||'radar-viewport',attribution:this.options.attribution});
        await new Promise((resolve,reject)=>{
          const finish=error=>{controller.signal.removeEventListener('abort',cancel);candidate.off('load',loaded);candidate.off('error',failed);error?reject(error):resolve();};
          const loaded=()=>finish(),failed=()=>finish(new Error('Radar image could not be decoded'));
          const cancel=()=>finish(Object.assign(new Error('Radar cancelled'),{name:'AbortError'}));
          candidate.once('load',loaded);candidate.once('error',failed);controller.signal.addEventListener('abort',cancel,{once:true});
          if(controller.signal.aborted){cancel();return;}candidate.addTo(map);
        });
        if(generation!==this._generation || !this._map){map.removeLayer(candidate);URL.revokeObjectURL(objectUrl);return;}
        if(this._image)map.removeLayer(this._image);if(this._objectUrl)URL.revokeObjectURL(this._objectUrl);
        this._image=candidate;this._objectUrl=objectUrl;this._coverage=bounds;this._loadedZoom=zoom;
        candidate.setOpacity(this._opacity);this._loading=false;this.fire('load');
      }catch(error){
        if(candidate && candidate!==this._image)map.removeLayer(candidate);
        if(objectUrl && objectUrl!==this._objectUrl)URL.revokeObjectURL(objectUrl);
        if(generation!==this._generation)return;
        this._loading=false;if(error.name!=='AbortError'){this.fire('tileerror',{error});this.fire('error',{error});}
      }
    },
    setOpacity(value) {this._opacity=value;if(this._image)this._image.setOpacity(value);if(value>0 && this._map && (!this._coverage || this._loadedZoom!==this._map.getZoom() || !this._coverage.contains(this._map.getBounds())))this._schedule(0);return this;},
    setParams(params,noRedraw) {Object.entries(params).forEach(([key,value])=>{if(!key.startsWith('_'))this.wmsParams[key.toLowerCase()]=value;});if(!noRedraw)this.redraw();return this;},
    redraw() {this._coverage=null;if(this._map)this._schedule(0);return this;},
    isLoading() {return this._loading;},
    isReady() {return !!(this._image && !this._loading && this._map && this._loadedZoom===this._map.getZoom() && this._coverage?.contains(this._map.getBounds()));},
    bringToFront() {if(this._image)this._image.bringToFront();return this;},
    bringToBack() {if(this._image)this._image.bringToBack();return this;},
    getAttribution() {return this.options.attribution;}
  });
  L.viewportWMS=(url,options)=>new ViewportWMS(url,options);
})();
