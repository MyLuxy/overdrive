import {FileSystem,Packages,Platform,Notifications} from '@ps5-react/core';
import {createMailbox} from '../../remote/service/mailbox.js';
import {createDiagnostics} from '../../remote/diagnostics.js';

const DIRECTORY='/data/ps5-react/PPSA99058/service';
export const serviceAvailable=()=>Platform.OS==='ps5'&&!Platform.isHeadless&&FileSystem.exists('/app0/overdrive-service.elf');
let client;
export function serviceClient(){return client??=(createServiceClient({fs:FileSystem,packages:Packages,notify:message=>Notifications.show('Overdrive',message)}));}
const PAUSABLE=['queued','resolving','connecting','downloading','verifying','extracting','pausing'];
const BUSY='An older Overdrive service is still busy. Wait for it to finish, then reopen Overdrive';
const MISMATCH='A different Overdrive service is running. Restart your PS5, then reopen Overdrive.';
export function createServiceClient({fs,packages,notify=()=>{},now=Date.now,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),diagnostics=createDiagnostics('app.service',{now})}) {
  const mailbox=createMailbox(fs,DIRECTORY+'/ipc',diagnostics),listeners=new Set();
  let state=null,starting=null,serial=0,last='',failure='',expected=null,lastNotification='',replaced=false,replacementFailure='',pausedForReplacement=false;
  try{expected=JSON.parse(fs.readFile('/app0/overdrive-service.receipt.json')).identity;}catch{}
  // The heartbeat is the service's own clock. On the console it drifts from the app's under load, by half a
  // minute at worst, so the two are compared only for the first status read: from then on the service is
  // alive as long as its heartbeat changes.
  let beat,beatAt=0;
  const alive=status=>{
    if(!status||status.stopped)return false;
    if(status.heartbeat!==beat){beatAt=beat===undefined?Math.min(status.heartbeat,now()):now();beat=status.heartbeat;}
    return now()-beatAt<5000;
  };
  const fresh=()=>alive(state)&&state.protocol===1;
  const publish=()=>{for(const listener of listeners)listener(state);};
  /** An older build's service ignores this build's identity, so it is paused, asked to stop and replaced instead of blocking every action. */
  const busy=()=>pausedForReplacement?BUSY+' and resume your paused downloads in Downloads.':BUSY+'.';
  async function replaceOlderService(old) {
    replaced=true;const started=now();
    const active=(old.jobs||[]).filter(job=>PAUSABLE.includes(job.state));
    diagnostics.emit('service.replacing',{awake:old.awake===true,jobs:active.length});
    try{
      if(old.awake===true) {
        const pauses=new Set(active.map(job=>{const id=nextId();mailbox.submit(id,'queue.pause',{values:[job.id]});return id;}));
        pausedForReplacement=active.length>0;
        const settled=()=>{const status=mailbox.status();return !status||status.awake!==true||!alive(status);};
        for(let waited=now();!settled();await sleep(100)){
          for(const id of pauses)if(mailbox.response(id))pauses.delete(id);
          if(now()-waited>=15000)throw new Error(busy());
        }
        for(const id of pauses)mailbox.response(id);
      }
      const id=nextId();mailbox.submit(id,'service.stop',{});
      for(let waited=now();;await sleep(100)) {
        const reply=mailbox.response(id),status=mailbox.status();
        if(reply&&!reply.ok){diagnostics.emit('service.stopRefused',{error:reply.error});throw new Error(busy());}
        if(reply||!alive(status))break;
        if(now()-waited>=10000)throw new Error('The older Overdrive service did not stop. Restart your PS5, then reopen Overdrive.');
      }
    }catch(error){pausedForReplacement=false;replacementFailure=error.message;throw error;}
    diagnostics.emit('service.replaced',{durationMs:now()-started,jobs:active.length});
  }
  async function ensure({compatibleOnly=true,retry=false}={}){
    state=mailbox.status()||state;
    if(starting&&replaced)return starting;
    const older=compatibleOnly&&!replaced&&fresh()&&expected&&state.identity!==expected;
    if(fresh()&&!older) {
      if(compatibleOnly&&expected&&state.identity!==expected)throw new Error(replacementFailure||MISMATCH);
      return;
    }
    if(starting)return starting;
    // Queue refreshes must not repeatedly relaunch a failing ELF or spam toasts.
    // Explicit actions in Connect a device may retry; a fresh heartbeat recovers automatically.
    if(failure&&!retry)throw new Error(failure);
    starting=(async()=>{
      diagnostics.emit('startup.started',{reused:!!failure});
      const started=now();
      if(older)await replaceOlderService(state);
      if(mailbox.status()?.stopped)await sleep(1000);
      await packages.startService();
      diagnostics.emit('loader.ready',{durationMs:now()-started});
      for(let i=0;i<100;i++){
        state=mailbox.status();if(fresh()){
          if(compatibleOnly&&expected&&state.identity!==expected)throw new Error(MISMATCH);
          return;
        }
        await sleep(100);
      }
      throw new Error('The service did not become ready. Start the PS5 ELF loader and reopen Overdrive.');
    })();
    try{await starting;if(pausedForReplacement){pausedForReplacement=false;notify('Overdrive updated its background service. Resume your paused downloads in Downloads.');}failure='';lastNotification='';diagnostics.emit('startup.ready',{protocol:state?.protocol});}
    catch(error){failure=error.message;diagnostics.error('startup.failed',error);if(lastNotification!==failure){lastNotification=failure;notify(failure);}throw error;}
    finally{starting=null;publish();}
  }
  const nextId=()=>now().toString(36)+'_'+(++serial).toString(36)+'_'+Math.random().toString(36).slice(2);
  async function request(method,args={}) {
    const started=now();
    await ensure({compatibleOnly:method!=='service.stop',retry:method.startsWith('service.')});
    const id=nextId();mailbox.submit(id,method,args);
    for(let i=0;i<600;i++){
      const reply=mailbox.response(id);
      if(reply){diagnostics.emit('command.complete',{commandId:id,method,ok:reply.ok,durationMs:now()-started},method==='queue.syncInstalls'?30000:0);if(!reply.ok)throw new Error(reply.error);return reply.value;}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    diagnostics.emit('command.timeout',{commandId:id,method,durationMs:now()-started});
    throw new Error('The service has not answered. Check Downloads before repeating this action.');
  }
  const timer=setInterval(()=>{
    const next=mailbox.status();
    if(alive(next)){
      if(!state)diagnostics.emit('heartbeat.ready',{ageMs:now()-next.heartbeat,protocol:next.protocol});
      // A heartbeat alone is not news: nothing on screen is drawn again for it.
      const encoded=JSON.stringify({...next,heartbeat:0}),news=encoded!==last||Boolean(failure);
      state=next;failure='';lastNotification='';last=encoded;
      if(news)publish();
    }
    else if(state){diagnostics.emit('heartbeat.lost',{ageMs:now()-beatAt});state=null;last='';publish();}
  },500);
  void ensure().catch(()=>{});
  return {request,ensure,dispose(){clearInterval(timer);listeners.clear();},get state(){return state;},get error(){return failure;},subscribe(listener){listeners.add(listener);listener(state);return()=>listeners.delete(listener);}};
}
export function createServiceQueue(control) {
  // A busy drive can hold the service's status back for longer than the heartbeat allows. Its downloads
  // still exist, so the last list stays on screen until the service reports a new one.
  let known=[],reported=[],read=null,stale=false,texts=new Map();
  // Jobs whose browser page was closed here. The page goes at once, without waiting for the service to
  // answer: until it says the same, or the page is asked for again, the job is shown without its capture.
  const closed=new Set(),listeners=new Set();
  const shown=job=>{
    if(!closed.has(job.id))return job;
    if(!job.captureState){closed.delete(job.id);return job;}
    const {captureState,captureBuiltIn,...rest}=job;
    return rest;
  };
  const jobs=()=>{
    if(control.state&&control.state!==read){read=control.state;reported=read.jobs||[];stale=true;}
    if(!stale)return known;
    stale=false;
    // A job that is the same as in the last status stays the same object, so a screen that shows only that
    // one has nothing to draw.
    const before=new Map(known.map(job=>[job.id,job])),next=new Map();
    known=reported.map(shown).map(job=>{const text=JSON.stringify(job);next.set(job.id,text);return texts.get(job.id)===text?before.get(job.id):job;});
    texts=next;return known;
  };
  const queue={snapshot:jobs,subscribe:listener=>{
    const own=()=>listener(jobs());listeners.add(own);
    const leave=control.subscribe(own);return()=>{listeners.delete(own);leave();};
  },get awake(){return control.state?.awake===true;},get installs(){return true;}};
  const send=(method,values)=>control.request('queue.'+method,{values});
  queue.enqueue=(game,release,root,options={})=>{
    if(!control.state){void control.ensure({retry:true}).catch(()=>{});throw new Error(control.error||'The background service is starting. Please try again shortly.');}
    // Queue identity is deterministic in the existing engine, including duplicate suppression.
    void send('enqueue',[{id:game.id,title:game.title,...(game.homebrew?{homebrew:true}:{})},release,root,options]).catch(error=>{if(error.message!==control.error)Notifications.show('Overdrive',error.message);});
    return game.id+'/'+release.id;
  };
  for(const name of ['pause','resume','cancel','install','register','restart','remove','deleteFromDisk','openBrowser','confirmCapturedFile',
    'browserCaptured','reconnect','cancelBrowserCapture','continueWithURL','syncInstalls','packageInstalled','yieldArchives']) {
    queue[name]=(...values)=>{
      const task=send(name,values);
      // Callers that await an action receive its error; fire-and-forget buttons
      // still report it and never create an unhandled rejection.
      void task.catch(error=>{if(error.message!==control.error)Notifications.show('Overdrive',error.message);});
      return task;
    };
  }
  const refresh=()=>{stale=true;for(const listener of [...listeners])listener();};
  const {cancelBrowserCapture,openBrowser}=queue;
  queue.cancelBrowserCapture=(...values)=>{
    const [id,options]=values;
    if(options?.hide){closed.add(id);refresh();}
    return cancelBrowserCapture(...values);
  };
  queue.openBrowser=(...values)=>{
    const [id]=values,task=openBrowser(...values);
    if(closed.has(id))void task.then(()=>{if(closed.delete(id))refresh();},()=>{});
    return task;
  };
  return queue;
}
