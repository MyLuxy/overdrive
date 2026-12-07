import {FileSystem,Packages,Platform,Notifications} from '@ps5-react/core';
import {createMailbox} from '../../remote/service/mailbox.js';
import {createDiagnostics} from '../../remote/diagnostics.js';

const DIRECTORY='/data/ps5-react/PPSA99058/service';
export const serviceAvailable=()=>Platform.OS==='ps5'&&!Platform.isHeadless&&FileSystem.exists('/app0/overdrive-service.elf');
let client;
export function serviceClient(){return client??=(createServiceClient({fs:FileSystem,packages:Packages,notify:message=>Notifications.show('Overdrive',message)}));}
export function createServiceClient({fs,packages,notify=()=>{},now=Date.now,diagnostics=createDiagnostics('app.service',{now})}) {
  const mailbox=createMailbox(fs,DIRECTORY+'/ipc',diagnostics),listeners=new Set();
  let state=null,starting=null,serial=0,last='',failure='',expected=null,lastNotification='';
  try{expected=JSON.parse(fs.readFile('/app0/overdrive-service.receipt.json')).identity;}catch{}
  const fresh=()=>state&&now()-state.heartbeat<5000&&state.protocol===1;
  const publish=()=>{for(const listener of listeners)listener(state);};
  async function ensure({compatibleOnly=true,retry=false}={}){
    state=mailbox.status()||state;
    if(fresh()) {
      if(compatibleOnly&&expected&&state.identity!==expected)throw new Error('A different Overdrive service is running. Restart your PS5, then reopen Overdrive.');
      return;
    }
    if(starting)return starting;
    // Queue refreshes must not repeatedly relaunch a failing ELF or spam toasts.
    // Explicit actions in Connect a device may retry; a fresh heartbeat recovers automatically.
    if(failure&&!retry)throw new Error(failure);
    starting=(async()=>{
      diagnostics.emit('startup.started',{reused:!!failure});
      const started=now();
      if(mailbox.status()?.stopped)await new Promise(resolve=>setTimeout(resolve,1000));
      await packages.startService();
      diagnostics.emit('loader.ready',{durationMs:now()-started});
      for(let i=0;i<100;i++){
        state=mailbox.status();if(fresh()){
          if(compatibleOnly&&expected&&state.identity!==expected)throw new Error('A different Overdrive service is running. Restart your PS5, then reopen Overdrive.');
          return;
        }
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      throw new Error('The service did not become ready. Start the PS5 ELF loader and reopen Overdrive.');
    })();
    try{await starting;failure='';lastNotification='';diagnostics.emit('startup.ready',{protocol:state?.protocol});}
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
    if(next&&now()-next.heartbeat<5000){if(!state)diagnostics.emit('heartbeat.ready',{ageMs:now()-next.heartbeat,protocol:next.protocol});state=next;failure='';lastNotification='';const encoded=JSON.stringify(next);if(encoded!==last){last=encoded;publish();}}
    else if(state){diagnostics.emit('heartbeat.lost',{ageMs:now()-state.heartbeat});state=null;publish();}
  },500);
  void ensure().catch(()=>{});
  return {request,ensure,dispose(){clearInterval(timer);listeners.clear();},get state(){return state;},get error(){return failure;},subscribe(listener){listeners.add(listener);listener(state);return()=>listeners.delete(listener);}};
}
export function createServiceQueue(control) {
  const jobs=()=>control.state?.jobs||[];
  const queue={snapshot:jobs,subscribe:listener=>control.subscribe(()=>listener(jobs())),get awake(){return control.state?.awake===true;},get installs(){return true;}};
  const send=(method,values)=>control.request('queue.'+method,{values});
  queue.enqueue=(game,release,root,options={})=>{
    if(!control.state){void control.ensure({retry:true}).catch(()=>{});throw new Error(control.error||'The background service is starting. Please try again shortly.');}
    // Queue identity is deterministic in the existing engine, including duplicate suppression.
    void send('enqueue',[{id:game.id,title:game.title,...(game.homebrew?{homebrew:true}:{})},release,root,options]).catch(error=>{if(error.message!==control.error)Notifications.show('Overdrive',error.message);});
    return game.id+'/'+release.id;
  };
  for(const name of ['pause','resume','cancel','install','register','restart','remove','deleteFromDisk','openBrowser','confirmCapturedFile',
    'cancelBrowserCapture','continueWithURL','syncInstalls','packageInstalled','yieldArchives']) {
    queue[name]=(...values)=>{
      const task=send(name,values);
      // Callers that await an action receive its error; fire-and-forget buttons
      // still report it and never create an unhandled rejection.
      void task.catch(error=>{if(error.message!==control.error)Notifications.show('Overdrive',error.message);});
      return task;
    };
  }
  return queue;
}
