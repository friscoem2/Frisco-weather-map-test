(function (root) {
  'use strict';
  // Pure grouping function, shared with the offline performance tests.
  function clusterPoints(points, project, options={}) {
    const maxMarkers=options.maxMarkers||140;
    let cell=options.cellSize||44;
    const prepared=[];
    for(const point of points){if(!Number.isFinite(point.lat)||!Number.isFinite(point.lng))continue;const xy=project(point);if(options.visible && !options.visible(xy))continue;prepared.push({...point,x:xy.x,y:xy.y});}
    let groups;
    do {
      const bins=new Map();
      for(const point of prepared){const key=Math.floor(point.x/cell)+':'+Math.floor(point.y/cell);if(!bins.has(key))bins.set(key,{key,items:[],x:0,y:0,lat:0,lng:0,priority:-Infinity,color:point.color});const group=bins.get(key);group.items.push(point);group.x+=point.x;group.y+=point.y;group.lat+=point.lat;group.lng+=point.lng;if((point.priority||0)>group.priority){group.priority=point.priority||0;group.color=point.color;}}
      groups=[...bins.values()].map(group=>({...group,key:cell+':'+group.key,lat:group.lat/group.items.length,lng:group.lng/group.items.length}));
      if(groups.length<=maxMarkers)break;
      cell*=1.5;
    }while(true);
    return {groups,total:prepared.length,cellSize:cell};
  }
  function createLayer(map,options={}) {
    const L=root.L, layer=L.layerGroup(),renderer=L.canvas({padding:.15,tolerance:18});
    let points=[],frame=null,stats={total:0,displayed:0},markers=new Map();
    function showGroup(group,latlng) {
      if(group.items.length===1){options.onSelect?.(group.items[0].record,latlng);return;}
      const bounds=L.latLngBounds(group.items.map(point=>[point.lat,point.lng]));
      const zoom=map.getBoundsZoom(bounds.pad(.3));
      if(zoom>map.getZoom()+.5){map.fitBounds(bounds.pad(.3),{maxZoom:Math.min(map.getZoom()+3,18)});return;}
      // Co-located records remain selectable instead of being permanently hidden.
      const list=document.createElement('div');list.className='dense-record-list';
      const drawPage=offset=>{
        list.replaceChildren();
        const heading=document.createElement('strong');heading.textContent=group.items.length+' nearby '+(options.noun||'locations')+' · '+(offset+1)+'–'+Math.min(offset+30,group.items.length);list.appendChild(heading);
        group.items.slice(offset,offset+30).forEach(point=>{const button=document.createElement('button');button.type='button';button.textContent=options.label?.(point.record)||point.id;button.addEventListener('click',()=>{map.closePopup();options.onSelect?.(point.record,L.latLng(point.lat,point.lng));});list.appendChild(button);});
        for(const [label,next] of [['Previous',offset-30],['Next',offset+30]])if(next>=0&&next<group.items.length){const button=document.createElement('button');button.type='button';button.textContent=label;button.addEventListener('click',()=>drawPage(next));list.appendChild(button);}
      };
      drawPage(0);
      L.popup({maxWidth:340,autoPan:false}).setLatLng(latlng).setContent(list).openOn(map);
    }
    function redraw() {
      if(!map.hasLayer(layer))return;
      const zoom=map.getZoom(),raw=map.getPixelBounds(),pixelBounds=L.bounds(raw.min.subtract([80,80]),raw.max.add([80,80]));
      const grouped=clusterPoints(points,point=>map.project([point.lat,point.lng],zoom),{maxMarkers:options.maxMarkers||140,cellSize:zoom>=15?28:48,visible:point=>pixelBounds.contains(point)});
      const next=new Set();
      grouped.groups.forEach(group=>{
        const id=group.items.length===1?'point:'+group.items[0].id:zoom+':'+group.key;
        next.add(id);let marker=markers.get(id);
        if(!marker){marker=L.circleMarker([group.lat,group.lng],{renderer,radius:group.items.length>1?16:10,weight:2,color:group.color||'#86c5eb',fillColor:group.color||'#86c5eb',fillOpacity:.88});marker.on('click',()=>showGroup(marker._denseGroup,marker.getLatLng()));markers.set(id,marker);layer.addLayer(marker);}
        marker._denseGroup=group;marker.setLatLng([group.lat,group.lng]);marker.setRadius(group.items.length>1?16:10);marker.setStyle({color:group.color||'#86c5eb',fillColor:group.color||'#86c5eb'});
        if(group.items.length>1){const label=String(group.items.length);if(!marker.getTooltip())marker.bindTooltip(label,{permanent:true,direction:'center',className:'dense-count',opacity:1});else marker.setTooltipContent(label);}
        else if(marker.getTooltip())marker.unbindTooltip();
      });
      for(const [id,marker] of markers)if(!next.has(id)){layer.removeLayer(marker);markers.delete(id);}
      stats={total:grouped.total,displayed:grouped.groups.length};options.onStats?.(stats);
    }
    function schedule(){if(frame!=null)cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{frame=null;redraw();});}
    layer.on('add',()=>{map.on('moveend zoomend resize',schedule);schedule();});
    layer.on('remove',()=>{map.off('moveend zoomend resize',schedule);if(frame!=null)cancelAnimationFrame(frame);frame=null;});
    layer.setData=data=>{points=data;schedule();return layer;};
    layer.getStats=()=>stats;
    layer.redraw=schedule;
    return layer;
  }
  const api={clusterPoints,createLayer};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.AWPointDensity=api;
})(typeof window!=='undefined'?window:globalThis);
