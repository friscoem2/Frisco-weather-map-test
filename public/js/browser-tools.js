/* Browser features: view presets, fullscreen, installation, and optional alert audio. */
(function(){
  'use strict';
  const AW=window.AW;
  if(!AW?.map)return;
  const $=id=>document.getElementById(id);
  const more=document.querySelector('[data-k-page="more"]');
  const settings=document.querySelector('[data-k-page="settings"]');
  const card=document.createElement('section');card.className='browser-tools';
  card.innerHTML='<div class="k-section-title">Map views</div><div class="view-presets" role="group" aria-label="Map view presets"><button type="button" data-view="frisco">Frisco</button><button type="button" data-view="dfw">DFW</button><button type="button" data-view="texas">Texas</button><button type="button" data-view="usa">USA</button></div><div class="browser-actions"><button type="button" id="web-fullscreen">Fullscreen</button><button type="button" id="web-install" hidden>Install app</button></div><p class="k-note" id="web-install-note">You can add this app to your home screen from your browser menu.</p>';
  more?.prepend(card);
  const views={frisco:[[33.155,-96.823],12],dfw:[[32.94,-97.02],8.5],texas:[[31.0,-99.4],5.5],usa:[[38.8,-97.0],4]};
  card.querySelectorAll('[data-view]').forEach(button=>button.addEventListener('click',()=>{
    const [center,zoom]=views[button.dataset.view];AW.map.setView(center,zoom);
    document.dispatchEvent(new CustomEvent('aw:focus-map'));
  }));
  const fullscreen=$('web-fullscreen');
  if(!document.fullscreenEnabled)fullscreen.hidden=true;
  fullscreen.addEventListener('click',async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{$('web-install-note').textContent='Fullscreen is unavailable in this browser.';}});
  document.addEventListener('fullscreenchange',()=>fullscreen.textContent=document.fullscreenElement?'Exit fullscreen':'Fullscreen');
  let installPrompt=null;
  window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;$('web-install').hidden=false;});
  $('web-install').addEventListener('click',async()=>{if(!installPrompt)return;await installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;$('web-install').hidden=true;});
  window.addEventListener('appinstalled',()=>{$('web-install').hidden=true;$('web-install-note').textContent='App installed.';});
  const audio=document.createElement('section');audio.className='browser-tools';
  audio.innerHTML='<div class="k-section-title">Alert sound</div><label class="browser-audio"><input type="checkbox" id="web-alert-sound"> Sound for new nearby warnings and watches</label><button type="button" id="web-test-sound">Test sound</button><p class="k-note" id="web-sound-status">Sound is off. Alerts use your selected nearby alert radius. Sound works while this page is open and running.</p>';
  settings?.append(audio);
  let context=null,enabled=false,seen=new Set(),initialized=false,area='';
  async function tone(){
    const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)throw Error('Audio unavailable');
    context ||= new Audio();await context.resume();
    if(context.state!=='running')throw Error('Audio is suspended');
    for(let i=0;i<3;i++){
      const oscillator=context.createOscillator(),gain=context.createGain(),at=context.currentTime+i*.28;
      oscillator.frequency.value=i%2?660:880;gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(.12,at+.02);gain.gain.exponentialRampToValueAtTime(.001,at+.22);oscillator.connect(gain).connect(context.destination);oscillator.start(at);oscillator.stop(at+.24);
    }
  }
  $('web-alert-sound').addEventListener('change',async event=>{
    enabled=event.target.checked;initialized=false;
    try{if(enabled)await tone();$('web-sound-status').textContent=enabled?'Sound enabled for new nearby warnings and watches while this page is running.':'Sound is off.';}catch{enabled=false;event.target.checked=false;$('web-sound-status').textContent='Your browser could not enable sound. Try Test sound.';}
  });
  $('web-test-sound').addEventListener('click',()=>tone().catch(()=>{$('web-sound-status').textContent='Audio is unavailable or blocked in this browser.';}));
  document.addEventListener('aw:alertschange',()=>{
    const state=AW.webapp.getAlerts();
    if(!state.updatedAt || state.phase==='unavailable')return;
    // Alerts already active in a newly chosen area aren't news. Only what is issued after the move sounds.
    const here=state.place+'|'+state.radius;if(here!==area){area=here;initialized=false;}
    const alerts=AW.webapp.getAlertFeatures().filter(f=>/Warning|Watch/i.test(f.properties?.event||''));
    const ids=new Set(alerts.map(f=>f.id||f.properties?.id).filter(Boolean));
    if(enabled&&initialized&&[...ids].some(id=>!seen.has(id)))tone().catch(()=>{$('web-sound-status').textContent='Audio paused by the browser. Use Test sound to resume.';});
    seen=ids;initialized=true;
  });
})();
