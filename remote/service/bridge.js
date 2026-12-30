import {PROTOCOL} from '../protocol.js';
import {localPairing} from './pairing.js';
import {createDiagnostics,diagnosticError,diagnosticTrace,diagnosticRoute} from '../diagnostics.js';
import {snapshotDelta} from '../state-delta.js';

// Outbound HTTPS only. Closing the browser or losing the relay never stops the local engine.
export function createBridge({http,store,dispatcher,origin,delay=ms=>new Promise(r=>setTimeout(r,ms)),onChange=()=>{},now=Date.now,random=Math.random,diagnostics=createDiagnostics('elf.bridge')}) {
  if(!/^https:\/\/[^/?#]+$/.test(origin))throw new Error('The connection service must use an HTTPS origin.');
  const savedPairing=store.get('paired-device');
  let stopped=true,generation=0,registering=null,credentials=store.get('relay'),results=[],pairing=[],state={connected:false,error:'',code:null,linked:savedPairing?.linked===true,deviceName:savedPairing?.name||''};
  let pairRequest=null,lastDevices=null,devicesRequest=null,pairingRevision=0;
  // Only a console someone uses from a phone or PC keeps a connection. `verified`: the relay said, since
  // this start, whether a device is linked. `rejected`: it no longer knows this console.
  let verified=false,rejected=false,wakeLoop=null;
  const CODE_GRACE_MS=60000,REJECTED_MS=600000;
  const needed=()=>state.linked||results.length>0||pairRequest!==null||(state.code!==null&&now()<state.code.expires+CODE_GRACE_MS);
  const wake=()=>{const resume=wakeLoop;wakeLoop=null;resume?.();};
  const untilWoken=()=>new Promise(resolve=>{wakeLoop=resolve;});
  let publication=null,lastPublication=-Infinity,catalogueId='',lastSnapshot=null,lastRevision='';
  const remember=(linked,name='')=>{
    if(state.linked===linked&&state.deviceName===name)return;
    state.linked=linked;state.deviceName=name;store.set('paired-device',{linked,name});
  };
  const emit=()=>onChange({...state,pairing:[...pairing]});
  async function request(path,body,authenticated=true,commandId,options={}) {
    const used=credentials;
    const requestId=diagnosticTrace(),started=now(),route=diagnosticRoute(path);
    let status=0;
    try{
    const response=await http.request(origin+'/api/remote/'+path,{method:body===undefined?'GET':'POST',
      headers:{'Content-Type':'application/json','X-Overdrive-Trace':requestId,...(authenticated?{Authorization:'Bearer '+credentials.token}:{})},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),maxBytes:1024*1024,...options});
    status=response.status;
    if(status===401&&authenticated&&used===credentials)rejected=true;
    if(status===401)throw Object.assign(new Error('This console needs to be linked again.'),{status});
    if(!response.ok)throw Object.assign(new Error('The connection service is unavailable.'),{status});
    if(authenticated)rejected=false;
    let result=await response.json();
    if(path==='console/pair')result=localPairing(result,response.headers,started,now());
    diagnostics.emit('http.complete',{requestId,commandId,route,status,durationMs:Date.now()-started},path==='console/exchange'?30000:0);
    return result;
    }catch(error){diagnostics.error('http.failed',error,{requestId,commandId,route,status,durationMs:Date.now()-started});throw error;}
  }
  async function register() {
    if(credentials)return;
    registering??=(async()=>{diagnostics.emit('register.started');credentials=await request('consoles',{protocol:PROTOCOL,name:'My PS5'},false);store.set('relay',credentials);diagnostics.emit('register.complete',{consoleId:credentials.id});})();
    try{await registering;}finally{registering=null;}
  }
  async function refreshDevices(){
    if(devicesRequest)return devicesRequest;
    const revision=pairingRevision;
    devicesRequest=(async()=>{
      await register();
      const devices=(await request('console/devices')).devices;
      if(Array.isArray(devices)&&revision===pairingRevision)remember(devices.length>0,devices.find(d=>d.name===state.deviceName)?.name||devices[0]?.name||'');
      lastDevices=now();verified=true;
    })();
    try{await devicesRequest;}finally{devicesRequest=null;}
  }
  // The relay lost this console: registering again gives it a new identity, so every phone has to be
  // linked again. Only on the player's own request: a relay answering 401 by mistake for a moment
  // must not unlink every console by itself.
  async function registerAgain(){
    const previous=credentials;credentials=null;
    try{await register();}catch(error){credentials??=previous;throw error;}
    rejected=false;pairingRevision++;remember(false);lastSnapshot=null;lastRevision='';catalogueId='';
    diagnostics.emit('register.replaced',{});
  }
  async function approve(id,approved,commandId){
    await request('console/approve',{id,approved},true,commandId);
    diagnostics.emit('pair.approved',{commandId,deviceId:id,accepted:approved===true});
    if(approved){pairingRevision++;remember(true,pairing.find(p=>p.id===id)?.name||'');state.code=null;}
    pairing=pairing.filter(p=>p.id!==id);emit();
  }
  async function loop(epoch) {
    let backoff=2000,attempt=0,idleDelay=2000;
    while(!stopped&&epoch===generation) {
      try {
        if(!needed()){
          // Once per start for a console that has registered: what was saved here may be out of date.
          if(credentials&&!verified)await refreshDevices();
          if(stopped||epoch!==generation)return;
          if(!needed()){
            state.connected=false;state.error='';lastSnapshot=null;lastRevision='';emit();
            diagnostics.emit('connection.resting',{registered:!!credentials});
            await untilWoken();attempt=0;backoff=2000;continue;
          }
        }
        attempt++;
        await register();
        if(stopped||epoch!==generation)return;
        const pending=[];let resultBytes=0;
        for(const result of results){const bytes=JSON.stringify(result).length;if(resultBytes+bytes>512*1024)break;pending.push(result);resultBytes+=bytes;}
        const currentSnapshot=dispatcher.snapshot();
        const reply=await request('console/exchange',{...(lastSnapshot&&lastRevision?{delta:{base:lastRevision,patch:snapshotDelta(lastSnapshot,currentSnapshot)}}:{snapshot:currentSnapshot}),results:pending,wait:true,idleWait:true,quietWait:true,catalogue:catalogueId},true,undefined,
          // The relay answers within a minute when nobody is watching; past this the connection is dead.
          {timeoutSeconds:75});
        lastSnapshot=currentSnapshot;lastRevision=reply.snapshotRevision||'';
        if(catalogueId&&reply.catalogueReady===false){catalogueId='';lastPublication=-Infinity;}
        if(reply.catalogueSupported&&dispatcher.catalogueManifest&&!publication&&now()-lastPublication>=300000){
          lastPublication=now();
          publication=(async()=>{
            const manifest=dispatcher.catalogueManifest();let offset=0;
            let status=await request('console/catalogue',{revision:manifest.revision,total:manifest.rows.length});
            while(!stopped&&epoch===generation&&!status.ready&&status.retryMs===undefined){
              offset=status.offset||0;
              status=await request('console/catalogue',{revision:manifest.revision,total:manifest.rows.length,offset,rows:manifest.rows.slice(offset,offset+100)});
            }
            if(status.ready)catalogueId=manifest.revision;
            else lastPublication=now()-295000;
          })().catch(error=>{diagnostics.error('catalogue.publish_failed',error);lastPublication=now()-270000;}).finally(()=>{publication=null;});
        }
        idleDelay=reply.waited===true?0:2000;
        if(stopped||epoch!==generation)return;
        results=results.filter(item=>!pending.includes(item));pairing=reply.pairing||[];
        // Older relays still send pending claims; the code already authorized
        // them, so the service completes pairing without a console dialog.
        for(const claim of [...pairing]){
          if(stopped||epoch!==generation)return;
          await approve(claim.id,true);
        }
        if(Array.isArray(reply.devices)){
          pairingRevision++;lastDevices=now();verified=true;
          remember(reply.devices.length>0,reply.devices.find(d=>d.name===state.deviceName)?.name||reply.devices[0]?.name||'');
        }
        if(state.code&&reply.pairingResult?.code===state.code.code){
          pairingRevision++;remember(true,reply.pairingResult.name||'');state.code=null;
          diagnostics.emit('pair.connected',{deviceId:reply.pairingResult.id});
        }
        if(lastDevices===null||now()-lastDevices>=60000){
          try{await refreshDevices();}catch(error){lastDevices=now();diagnostics.error('devices.refresh_failed',error);}
        }
        if(stopped||epoch!==generation)return;
        for(const task of reply.commands||[]){
          if(stopped||epoch!==generation)return;
          if(results.some(result=>result.id===task.id)){diagnostics.emit('command.duplicate',{commandId:task.id,method:task.method});continue;}
          const result=await dispatcher.dispatch(task);
          results.push(JSON.stringify(result).length>120*1024?{id:task.id,ok:false,error:'The result is too large.'}:result);
        }
        if(!state.connected)diagnostics.emit('connection.ready',{attempt,consoleId:credentials?.id});
        diagnostics.emit('exchange.summary',{commands:reply.commands?.length||0,results:pending.length,pending:pairing.length},reply.commands?.length||pending.length?0:60000);
        state.connected=true;state.error='';backoff=2000;attempt=0;emit();
      }catch(error){lastSnapshot=null;lastRevision='';if(stopped||epoch!==generation)return;state.connected=false;state.error='Connection unavailable. Downloads continue on this console.';emit();backoff=Math.min(backoff*2,30000);diagnostics.emit('connection.retry',{attempt,backoffMs:backoff,errorType:diagnosticError(error)},30000);}
      // Flush newly executed commands immediately. Once acknowledged, return to
      // the normal idle interval; never increase idle polling or replay actions.
      // After a failure each console waits a little more or less than the others, so they do not all
      // come back at the same moment when the relay does.
      if(state.connected)await delay(results.length?0:idleDelay);
      else if(rejected)await Promise.race([delay(REJECTED_MS),untilWoken()]);
      else await delay(Math.round(backoff+random()*Math.min(backoff,15000)));
    }
  }
  return {
    start(){if(stopped){stopped=false;diagnostics.emit('bridge.started',{reused:!!credentials});void loop(++generation);}},
    stop(){stopped=true;generation++;state.connected=false;diagnostics.emit('bridge.stopped');emit();wake();},
    snapshot:()=>({...state,pairing:[...pairing]}),
    async pair(commandId,{reuse=false}={}){
      if(pairRequest)return pairRequest;
      if(reuse&&state.code?.expires>now()){diagnostics.emit('pair.reused',{commandId});return state.code;}
      if(reuse&&state.linked&&!rejected)return null;
      if(reuse&&lastDevices===null&&credentials&&!rejected){try{await refreshDevices();}catch(error){if(error.status!==401)throw error;}if(state.linked&&!rejected)return null;}
      if(pairRequest)return pairRequest;
      pairRequest=(async()=>{
        await register();
        try{state.code=await request('console/pair',{},true,commandId);}
        catch(error){
          if(error.status!==401)throw error;
          await registerAgain();state.code=await request('console/pair',{},true,commandId);
        }
        diagnostics.emit('pair.created',{commandId,expiresInMs:state.code.expires-now()});emit();return state.code;})();
      try{return await pairRequest;}finally{pairRequest=null;if(state.code)wake();}
    },
    approve,
    async devices(){await register();return (await request('console/devices')).devices;},
    async revoke(id){await request('console/revoke',{id});diagnostics.emit('device.revoked',{deviceId:id});},
  };
}
