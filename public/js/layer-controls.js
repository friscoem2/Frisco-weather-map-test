/* A single layer dashboard: independent expand/collapse and real On/Off switches. */
(function () {
  'use strict';
  if(!document.documentElement.classList.contains('webapp-mode'))return;
  const stack=document.getElementById('right-stack');if(!stack)return;
  const byId=id=>document.getElementById(id);
  const spec=[['spc','Severe risk'],['fronts','Fronts & pressure'],['wind','Wind / jet stream'],['lightning','Lightning'],['quakes','Earthquakes']];
  const cards=[];
  for(const [id,title] of spec){
    const card=document.createElement('section');card.className='hud collapsed';card.id='hud-'+id;card.setAttribute('data-k-overlay-card','');
    const head=document.createElement('div');head.className='hud-head';head.id='hud-'+id+'-head';
    const text=document.createElement('div');text.className='hud-title';text.textContent=title;head.appendChild(text);
    const arrow=document.createElement('span');arrow.className='hud-tog';arrow.id='hud-'+id+'-tog';arrow.textContent='▸';head.appendChild(arrow);
    const body=document.createElement('div');body.className='hud-body';body.id='k-layer-body-'+id;
    const note=document.createElement('p');note.className='k-note';note.textContent='Use the On/Off switch to load this layer. Opening the box alone does not request data.';body.appendChild(note);
    const block=byId('ovl-'+id+'-block');if(block)body.appendChild(block);
    card.append(head,body);stack.insertBefore(card,byId('hud-aircraft'));cards.push({id,card,head,toggle:byId('ovl-btn-'+id),title});
  }
  // The old container stays in the DOM for legacy references, outside the dashboard.
  const old=byId('hud-overlays');if(old){old.hidden=true;old.style.setProperty('display','none','important');document.body.appendChild(old);}
  const originals=[['stormscan','Storm scan','btn-stormscan'],['aircraft','Aircraft','btn-aircraft'],['citylayers','City layers',null],['stations','Radar stations','btn-dopplerstations'],['weatherradio','Weather radio','btn-weatherradio'],['rivergauges','River gauges','btn-rivergauges'],['cam','TxDOT cameras','btn-cameras']];
  for(const [id,title,buttonId] of originals){const card=byId('hud-'+id);if(card)cards.push({id,title,card,head:byId('hud-'+id+'-head'),toggle:buttonId?byId(buttonId):null});}
  for(const item of cards){
    const {id,card,head,title}=item;
    head.removeAttribute('role');head.removeAttribute('tabindex');
    let toggle=item.toggle;
    if(!toggle){toggle=document.createElement('button');toggle.type='button';toggle.addEventListener('click',async()=>{toggle.disabled=true;try{await window.AW.webapp.toggleCityGroup();}finally{toggle.disabled=false;sync();}});}
    toggle.classList.add('k-layer-switch');toggle.setAttribute('role','switch');toggle.setAttribute('aria-label',title+' layer');
    toggle.addEventListener('click',event=>{event.stopPropagation();queueMicrotask(sync);});
    toggle.addEventListener('keydown',event=>event.stopPropagation());
    const oldTitle=head.querySelector('.hud-title');const titleButton=document.createElement('button');titleButton.className='k-layer-title';titleButton.type='button';titleButton.textContent=title;
    const arrow=document.createElement('button');arrow.type='button';arrow.className='k-layer-expand';arrow.setAttribute('aria-label','Expand or collapse '+title);
    const oldArrow=head.querySelector('.hud-tog');if(oldArrow)arrow.appendChild(oldArrow);else arrow.textContent='▸';
    head.replaceChildren(titleButton,toggle,arrow);
    if(oldTitle)oldTitle.remove();
    const body=card.querySelector('.hud-body');if(body){body.id=body.id||'k-layer-body-'+id;titleButton.setAttribute('aria-controls',body.id);arrow.setAttribute('aria-controls',body.id);}
    item.toggle=toggle;item.titleButton=titleButton;item.arrow=arrow;
  }
  function sync(){
    const states=window.AW?.webapp?.layerStates()||{};
    for(const item of cards){
      const enabled=spec.some(([id])=>id===item.id)?!!window.AWX.getOverlay(item.id)?.isActive():item.id==='aircraft'?!!window.AWX.aircraft?.isActive():item.id==='weatherradio'?!!window.AWX.weatherRadio?.isActive():item.id==='stormscan'?!!window.AWX.stormScan?.isActive():!!states[item.id];
      if(item.toggle.classList.contains('on')!==enabled)item.toggle.classList.toggle('on',enabled);
      item.toggle.setAttribute('aria-checked',String(enabled));item.toggle.setAttribute('aria-pressed',String(enabled));
      const expanded=!item.card.classList.contains('collapsed');item.titleButton.setAttribute('aria-expanded',String(expanded));item.arrow.setAttribute('aria-expanded',String(expanded));
    }
  }
  stack.addEventListener('click',event=>{
    if(event.target.closest('.k-layer-switch'))return;
    const head=event.target.closest('.hud-head');if(!head)return;
    const target=head.closest('.hud'),opening=target.classList.contains('collapsed');
    event.preventDefault();event.stopPropagation();
    for(const item of cards){const expanded=item.card===target&&opening;item.card.classList.toggle('collapsed',!expanded);const arrow=item.head.querySelector('.hud-tog');if(arrow)arrow.textContent=expanded?'▾':'▸';}
    sync();
  },true);
  const page=stack.closest('[data-k-page="layers"]');
  const toolbar=document.createElement('div');toolbar.className='k-layer-toolbar';
  toolbar.innerHTML='<span>Refresh enabled layers</span><button type="button" id="k-layers-refresh">Refresh</button>';
  page.prepend(toolbar);
  byId('k-layers-refresh').addEventListener('click',async event=>{
    const button=event.currentTarget;button.disabled=true;button.textContent='Requested';
    try{await window.AW.webapp.refreshEnabledLayers();}finally{setTimeout(()=>{button.disabled=false;button.textContent='Refresh';sync();},5000);}
  });
  for(const id of ['btn-stationreload','btn-riverreload','cam-refresh'])byId(id)?.setAttribute('hidden','');
  new MutationObserver(sync).observe(stack,{subtree:true,attributes:true,attributeFilter:['class']});
  sync();
  const notice=document.createElement('p');notice.id='k-upstream-notice';notice.hidden=true;notice.setAttribute('role','status');byId('webapp-shell').appendChild(notice);
  let limitedOrigin='';
  document.addEventListener('aw:upstream-status',event=>{
    const detail=event.detail;
    if(detail.stale || [403,429,503].includes(detail.status)){
      limitedOrigin=detail.origin;notice.hidden=false;
      notice.textContent=detail.retryAt?'Weather service paused requests until '+new Date(detail.retryAt).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})+'. Cached data may be older.':'Using cached weather data while the service is unavailable.';
    }else if(detail.origin===limitedOrigin && detail.status<400){notice.hidden=true;limitedOrigin='';}
  });
})();
