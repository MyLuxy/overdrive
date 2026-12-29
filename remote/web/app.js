import {createDiagnostics,diagnosticTrace,diagnosticRoute} from '/connect/diagnostics.js';
const $=id=>document.getElementById(id);
let token='',online=false,snapshot=null,currentGame=null,offset=0,games=[],sawConsole=false;
try{token=localStorage.getItem('overdrive-device')||'';}catch{}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const diagnostics=createDiagnostics('browser',{write:line=>console.info('[Overdrive]',line)});
const message=text=>{$('message').textContent=text;$('connection-log').hidden=!text;};
diagnostics.emit('session.started',{reused:!!token});
async function api(path,body,authenticated=true){
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
  const requestId=diagnosticTrace(),started=Date.now(),route=diagnosticRoute(path);
  let status=0;
  try{
    const response=await fetch('/api/remote/'+path,{method:body===undefined?'GET':'POST',cache:'no-store',
      headers:{'X-Overdrive-Trace':requestId,...(body===undefined?{}:{'Content-Type':'application/json'}),...(authenticated?{Authorization:'Bearer '+token}:{})},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:controller.signal});
    status=response.status;
    const result=await response.json();
    if(!response.ok){
      if(status===401){token='';try{localStorage.removeItem('overdrive-device');}catch{}showConnection();}
      throw Object.assign(new Error(result.error||'Connection unavailable.'),{status});
    }
    diagnostics.emit('http.complete',{requestId,route,status,durationMs:Date.now()-started},['device/state','device/result/:id','pair/status'].includes(route)?30000:0);
    return result;
  }catch(error){diagnostics.error('http.failed',error,{requestId,route,status,durationMs:Date.now()-started});throw error;}
  finally{clearTimeout(timeout);}
}
function showConnection(){ $('pairing').hidden=!!token;$('console').hidden=!token; }
function busy(button,action){button.disabled=true;return Promise.resolve().then(action).catch(e=>message(e.message)).finally(()=>{button.disabled=false;});}
async function command(method,args){
  if(!online)throw new Error('Your PS5 is offline. Start Overdrive or its service.');
  const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),value=>value.toString(16).padStart(2,'0')).join('');
  const started=Date.now();diagnostics.emit('command.started',{commandId:id,method});
  try{
    let response=await api('device/command',{id,method,args});
    for(let i=0;!response.result&&i<45;i++){await sleep(1000);response=await api('device/result/'+id);}
    if(!response.result)throw new Error('The console has not answered yet. Check Downloads before trying again.');
    if(!response.result.ok)throw new Error(response.result.error);
    diagnostics.emit('command.complete',{commandId:id,method,durationMs:Date.now()-started});
    message('');return response.result.value;
  }catch(error){diagnostics.error('command.failed',error,{commandId:id,method,durationMs:Date.now()-started});throw error;}
}
function element(tag,text,className){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;}
function bytes(n){if(!n)return '0 B';const unit=Math.min(3,Math.floor(Math.log(n)/Math.log(1024)));return (n/1024**unit).toFixed(unit?1:0)+' '+['B','KiB','MiB','GiB'][unit];}
function tab(which){$('browse').hidden=which!=='browse';$('downloads').hidden=which!=='downloads';$('game').hidden=which!=='game';$('browse-tab').setAttribute('aria-pressed',String(which==='browse'));$('downloads-tab').setAttribute('aria-pressed',String(which==='downloads'));}
function renderGames(){
  $('games').replaceChildren();
  for(const game of games){
    const button=element('button',undefined,'card');
    if(typeof game.cover==='string'&&game.cover.startsWith('https://')){const image=element('img');image.src=game.cover;image.alt='';image.loading='lazy';image.referrerPolicy='no-referrer';image.addEventListener('error',()=>image.replaceWith(element('div',undefined,'cover-placeholder')),{once:true});button.append(image);}
    else button.append(element('div',undefined,'cover-placeholder'));
    button.append(element('strong',game.title),element('small',game.platform.toUpperCase()));
    button.addEventListener('click',()=>busy(button,async()=>{
      currentGame=await command('catalog.game',{id:game.id});
      $('game-title').textContent=currentGame.title;$('game-summary').textContent=currentGame.summary;
      $('release').replaceChildren(...currentGame.releases.map(r=>new Option([r.provider,r.format,r.filename].filter(Boolean).join(' · '),r.id)));
      $('drive').replaceChildren(...(snapshot?.drives||[]).map(d=>new Option(d.name+' · '+bytes(d.free)+' free',d.root)));
      $('start-download').disabled=!currentGame.releases.length||!snapshot?.drives?.length;tab('game');
    }));$('games').append(button);
  }
}
async function loadGames(more=false){
  const next=more?offset+40:0;
  const result=await command('catalog.list',{query:$('search').value,platform:$('platform').value,offset:next});
  offset=next;games=more?[...games,...result.games]:result.games;
  $('count').textContent=result.total+' games';$('more').hidden=games.length>=result.total;renderGames();
}
function renderJobs(){
  const root=$('jobs');
  // Preserve focus and partially entered links while a user interacts with a download card.
  if(root.contains(document.activeElement))return;
  root.replaceChildren();
  for(const job of snapshot?.jobs||[]){
    const card=element('article',undefined,'job'),actions=element('div',undefined,'actions');
    card.append(element('h3',job.title),element('p',job.state.replaceAll('-',' ')+' · '+bytes(job.written)+' / '+bytes(job.total)+' · '+bytes(job.speed)+'/s'));
    const progress=element('progress');progress.max=job.total||1;progress.value=job.written;progress.setAttribute('aria-label',job.title+' progress');card.append(progress);
    const action=(label,method,args={id:job.id})=>{const b=element('button',label,'secondary');b.disabled=!online;b.addEventListener('click',()=>busy(b,()=>command(method,args)));actions.append(b);};
    if(['paused','scheduled','failed','cancelled'].includes(job.state))action('Resume','downloads.resume');
    if(['queued','scheduled','resolving','connecting','downloading','extracting','verifying'].includes(job.state))action('Pause','downloads.pause');
    if(job.needsBrowser)action('Open verification on PS5','downloads.openBrowser');
    if(job.needsConfirmation){card.append(element('p','Captured file: '+(job.capturedFile?.name||'Unknown filename')+' · '+bytes(job.capturedFile?.bytes||0)));action('Accept captured file','downloads.confirmCapturedFile',{id:job.id,accepted:true});action('Keep looking','downloads.confirmCapturedFile',{id:job.id,accepted:false});}
    if(job.needsBrowser){
      const input=element('input');input.type='url';input.placeholder='Paste the direct HTTPS link';input.setAttribute('aria-label','Direct link for '+job.title);
      const send=element('button','Use link','secondary');send.addEventListener('click',()=>busy(send,()=>command('downloads.continueWithURL',{id:job.id,url:input.value})));card.append(input);actions.append(send);
    }
    if(!['installed','downloaded','file-downloaded','extracted','installer-required','extraction-required','removing'].includes(job.state)){
      const cancel=element('button','Cancel download','secondary');cancel.addEventListener('click',()=>{if(confirm('Cancel this download and remove its unfinished files?'))void busy(cancel,()=>command('downloads.cancel',{id:job.id}));});actions.append(cancel);
    }
    card.append(actions);root.append(card);
  }
  if(!snapshot?.jobs?.length)root.append(element('p','No downloads yet. Choose a game to get started.','muted'));
}
$('pair-form').addEventListener('submit',event=>{event.preventDefault();void busy(event.submitter,async()=>{
  const result=await api('pair',{code:$('code').value,name:$('device-name').value},false);
  $('pair-message').textContent='Connecting to your PS5...';
  for(let i=0;i<150;i++){
    const status=await api('pair/status',{claim:result.claim},false);
    if(status.state!=='paired'){await sleep(2000);continue;}
    token=status.token;games=[];snapshot=null;online=false;try{localStorage.setItem('overdrive-device',token);}catch{}
    $('pair-message').textContent='';showConnection();return;
  }
  throw new Error('Pairing expired. Request a new code on your PS5.');
});});
$('disconnect').addEventListener('click',()=>void busy($('disconnect'),async()=>{await api('device/disconnect',{});token='';online=false;games=[];snapshot=null;try{localStorage.removeItem('overdrive-device');}catch{}showConnection();message('');}));
$('browse-tab').addEventListener('click',()=>tab('browse'));
$('downloads-tab').addEventListener('click',()=>tab('downloads'));
$('back').addEventListener('click',()=>tab('browse'));
$('search-form').addEventListener('submit',event=>{event.preventDefault();void busy(event.submitter,()=>loadGames());});
$('more').addEventListener('click',()=>busy($('more'),()=>loadGames(true)));
$('download-form').addEventListener('submit',event=>{event.preventDefault();void busy(event.submitter,async()=>{await command('downloads.enqueue',{gameId:currentGame.id,releaseId:$('release').value,root:$('drive').value});tab('downloads');});});
if(location.hash){$('code').value=location.hash.slice(1).replace(/[^a-fA-F0-9]/g,'').slice(0,8);history.replaceState(null,'',location.pathname);}
showConnection();
async function poll(){for(;;){
  if(token&&!document.hidden){
    try{
      const state=await api('device/state');const wasOnline=online;online=state.online;snapshot=state.snapshot;
      $('status').textContent=online?'PS5 connected':'PS5 offline';$('console-name').textContent=snapshot?.name||'My PS5';renderJobs();
      if(!online)message('Your PS5 is not responding. Controls are unavailable until its connection returns.');
      else if(!wasOnline)message('');
      if(online&&!wasOnline&&!games.length)await loadGames();
    }catch(error){online=false;$('status').textContent='Connection unavailable';message(error.message||'Unable to reach the connection service.');renderJobs();}
  }
  await sleep(document.hidden?10000:2500);
}}
void poll();

$('connection-log').addEventListener('click',()=>{
  const url=URL.createObjectURL(new Blob([diagnostics.export()],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='overdrive-connection-log.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
});
window.addEventListener('error',event=>diagnostics.error('script.failed',event.error));
window.addEventListener('unhandledrejection',event=>diagnostics.error('promise.failed',event.reason));
window.addEventListener('offline',()=>diagnostics.emit('network.offline'));
window.addEventListener('online',()=>diagnostics.emit('network.online'));
document.addEventListener('visibilitychange',()=>diagnostics.emit(document.hidden?'page.hidden':'page.visible'));
