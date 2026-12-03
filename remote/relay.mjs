import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,mkdirSync,chmodSync} from 'node:fs';
import {dirname} from 'node:path';
import {command,publicSnapshot,PROTOCOL,record,text} from './protocol.js';
import {createDiagnostics} from './diagnostics.js';

const token=()=>randomBytes(32).toString('base64url');
const digest=value=>createHash('sha256').update(value).digest('hex');
const equal=(a,b)=>typeof a==='string' && typeof b==='string' && a.length===b.length && timingSafeEqual(Buffer.from(a),Buffer.from(b));
const failure=(status,message)=>Object.assign(new Error(message),{status});
const PAIR_MS=5*60*1000, RESULT_MS=10*60*1000, ONLINE_MS=15000;

// A single relay process owns this store. Atomic persistence survives ordinary restarts;
// horizontal deployment requires a shared transactional store, not multiple JSON writers.
export function createRelay({file=null,origin='https://overdriveps5.dev',now=Date.now,maxConsoles=1000,diagnostics=createDiagnostics('relay',{now})}={}) {
  let state={consoles:[],devices:[],commands:[]},storeFailed=false;
  if(file) { try {state=JSON.parse(readFileSync(file,'utf8'));} catch(e){if(e.code!=='ENOENT')throw e;} }
  if(!Array.isArray(state.consoles)||!Array.isArray(state.devices)||!Array.isArray(state.commands))throw new Error('Invalid relay store.');
  // Pairing grants intentionally expire on server restart. Existing devices do not.
  const pairs=new Map(),claims=new Map(),approvals=new Map(),live=new Map(),rates=new Map();
  const waiters=new Set();
  function waitResult(device,id,ms,signal){
    if(signal?.aborted||waiters.size>=32||[...waiters].filter(w=>w.deviceId===device.id).length>=4)return Promise.resolve();
    return new Promise(resolve=>{
      const waiter={deviceId:device.id,consoleId:device.consoleId,id,done:null};
      const done=()=>{clearTimeout(timer);signal?.removeEventListener('abort',done);waiters.delete(waiter);resolve();};
      const timer=setTimeout(done,Math.min(10000,ms));waiter.done=done;waiters.add(waiter);
      signal?.addEventListener('abort',done,{once:true});
    });
  }
  const wake=consoleId=>{for(const waiter of [...waiters])if(waiter.consoleId===consoleId)waiter.done();};
  const save=()=>{
    if(!file)return;
    try{
      mkdirSync(dirname(file),{recursive:true,mode:0o700});
      writeFileSync(file+'.tmp',JSON.stringify(state),{mode:0o600});
      chmodSync(file+'.tmp',0o600);renameSync(file+'.tmp',file);
    }catch(error){storeFailed=true;diagnostics.error('store.failed',error);throw failure(503,'The connection service needs maintenance. Downloads continue on your console.');}
  };
  const sweep=()=>{
    const time=now();
    let expired=0;
    for(const [key,p] of pairs)if(p.expires<=time){pairs.delete(key);expired++;}
    for(const [key,c] of claims)if(c.expires<=time){claims.delete(key);expired++;}
    if(expired)diagnostics.emit('pair.expired',{count:expired});
    for(const [key,c] of approvals)if(c.expires<=time)approvals.delete(key);
    for(const [key,r] of rates)if(r.until<=time)rates.delete(key);
    const remaining=state.commands.filter(c=>c.expires>time);
    if(remaining.length<state.commands.length)diagnostics.emit('commands.expired',{count:state.commands.length-remaining.length});
    state.commands=remaining;
  };
  const auth=(headers,kind)=>{
    const raw=headers.authorization;
    if(typeof raw!=='string'||!/^Bearer [A-Za-z0-9_-]{43}$/.test(raw))throw failure(401,'Reconnect your device.');
    const hash=digest(raw.slice(7));
    const row=state[kind].find(r=>equal(r.hash,hash));
    if(!row)throw failure(401,'Reconnect your device.');
    return row;
  };
  function rate(key,max=120) {
    if(!rates.has(key)) {
      if(rates.size>=10000)throw failure(503,'Please try again shortly.');
      rates.set(key,{count:0,until:now()+60000});
    }
    if(++rates.get(key).count>max)throw failure(429,'Too many requests. Please wait a minute.');
  }
  function approve(consoleId,body,requestId) {
    const claim=[...claims.values()].find(c=>c.consoleId===consoleId&&c.id===body.id);
    if(!claim||claim.approved)throw failure(404,'The pairing request expired.');
    if(body.approved!==true){claims.delete(claim.hash);diagnostics.emit('pair.rejected',{requestId,consoleId,deviceId:claim.id});return {ok:true};}
    if(state.devices.filter(d=>d.consoleId===consoleId).length>=10)throw failure(409,'Remove a paired device first.');
    const secret=token(),id=token();
    state.devices.push({id,consoleId,name:claim.name,hash:digest(secret),created:now()});
    claim.approved={id,token:secret};save();diagnostics.emit('pair.approved',{requestId,consoleId,deviceId:id});return {ok:true};
  }
  async function dispatch({method,path,headers={},body={},ip='local',requestId,waitMs=0,signal}) {
    const audit=(event,fields={})=>diagnostics.emit(event,{requestId,...fields});
    if(storeFailed)throw failure(503,'The connection service needs maintenance.');
    sweep();
    if(headers.origin && headers.origin!==origin)throw failure(403,'This origin is not allowed.');
    if(headers['sec-fetch-site']==='cross-site')throw failure(403,'Open Overdrive directly.');
    if(!record(body))throw failure(400,'Expected a JSON object.');
    rate('ip:'+ip,300);
    if(method==='POST' && path==='/api/remote/consoles') {
      rate('register:'+ip,5);
      if(body.protocol!==PROTOCOL)throw failure(409,'Update the console service.');
      if(state.consoles.length>=maxConsoles)throw failure(503,'The pairing service is full.');
      const secret=token(),id=token();
      state.consoles.push({id,hash:digest(secret),name:text(body.name,60)?body.name:'My PS5',created:now()});save();
      audit('console.registered',{consoleId:id,protocol:PROTOCOL});
      return {id,token:secret,protocol:PROTOCOL};
    }
    if(path.startsWith('/api/remote/console/')) {
      const console=auth(headers,'consoles');rate(console.id,120);
      if(method==='POST' && path==='/api/remote/console/exchange') {
        let snapshot;
        try{snapshot=publicSnapshot(body.snapshot);}catch{throw failure(409,'Incompatible console service.');}
        const previous=live.get(console.id);
        if(!previous||now()-previous.seen>=ONLINE_MS)audit('console.online',{consoleId:console.id,reused:!!previous});
        live.set(console.id,{snapshot,seen:now()});
        if(!Array.isArray(body.results)||body.results.length>16)throw failure(400,'Invalid results.');
        let changed=false;
        for(const result of body.results) {
          const item=state.commands.find(c=>c.consoleId===console.id&&c.id===result.id);
          if(!item||item.result)continue;
          const encoded=JSON.stringify(result);
          if(encoded.length>128*1024)throw failure(413,'Result too large.');
          // Results must be DTOs returned by the service dispatcher, never raw native objects.
          item.result={ok:result.ok===true,...(result.ok===true?{value:result.value}:{error:'The console could not complete this action.'})};
          audit('command.result',{commandId:item.id,consoleId:console.id,deviceId:item.deviceId,method:item.command.method,ok:result.ok===true});
          changed=true;
        }
        const pending=state.commands.filter(c=>c.consoleId===console.id&&!c.result);
        if(changed){save();wake(console.id);}
        const devices=state.devices.filter(d=>d.consoleId===console.id).map(({id,name,created})=>({id,name,created}));
        const paired=[...approvals.values()].find(p=>p.consoleId===console.id&&p.device&&devices.some(d=>d.id===p.device.id));
        return {commands:pending.slice(0,8).map(c=>({id:c.id,...c.command})),
          pairing:[],devices,...(paired?{pairingResult:{code:paired.code,...paired.device}}:{})};
      }
      if(method==='POST' && path==='/api/remote/console/pair') {
        for(const [key,p] of pairs)if(p.consoleId===console.id)pairs.delete(key);
        let code;
        do {code=randomBytes(5).toString('hex').toUpperCase().slice(0,8);}while(pairs.has(code));
        const expires=now()+PAIR_MS;pairs.set(code,{consoleId:console.id,expires});
        for(const [key,p] of approvals)if(p.consoleId===console.id)approvals.delete(key);
        const grant=token();approvals.set(digest(grant),{consoleId:console.id,expires,code});
        audit('pair.created',{consoleId:console.id,expiresInMs:PAIR_MS});
        return {code,expires,expiresInMs:PAIR_MS,url:origin+'/connect#'+code,approvalUrl:origin+'/connect/approve#'+grant};
      }
      if(method==='POST' && path==='/api/remote/console/approve') {
        return approve(console.id,body,requestId);
      }
      if(method==='GET' && path==='/api/remote/console/devices')return {devices:state.devices.filter(d=>d.consoleId===console.id).map(({id,name,created})=>({id,name,created}))};
      if(method==='POST' && path==='/api/remote/console/revoke') {
        state.devices=state.devices.filter(d=>!(d.consoleId===console.id&&d.id===body.id));
        state.commands=state.commands.filter(c=>!(c.consoleId===console.id&&c.deviceId===body.id));save();wake(console.id);audit('device.revoked',{consoleId:console.id,deviceId:body.id});return {ok:true};
      }
      throw failure(404,'Unknown console operation.');
    }
    if(method==='POST' && ['/api/remote/pair/console-state','/api/remote/pair/console-approve'].includes(path)) {
      if(!text(body.grant,43))throw failure(401,'Request a new pairing page on the PS5.');
      const approval=approvals.get(digest(body.grant));
      if(!approval)throw failure(401,'This pairing page expired. Request a new code.');
      if(path.endsWith('console-approve'))return approve(approval.consoleId,body,requestId);
      const paired=!!approval.device&&state.devices.some(d=>d.id===approval.device.id);
      return {code:approval.code,expires:approval.expires,requests:[],paired,deviceName:paired?approval.device.name:''};
    }
    if(method==='POST' && path==='/api/remote/pair') {
      rate('pair:'+ip,10);
      if(typeof body.code!=='string')throw failure(400,'Enter the code shown on your PS5.');
      const code=body.code.replace(/[- ]/g,'').toUpperCase(),pair=pairs.get(code);
      if(!pair)throw failure(404,'This code is invalid or expired.');
      if(claims.size>=1000)throw failure(503,'Please try again shortly.');
      if(state.devices.filter(d=>d.consoleId===pair.consoleId).length>=10)throw failure(409,'Remove a paired device first.');
      const secret=token(),hash=digest(secret),id=token();
      const name=text(body.name,60)?body.name:'Browser';
      claims.set(hash,{id,hash,consoleId:pair.consoleId,name,expires:pair.expires});
      // Possession of the live, one-use code authorizes this device. Retain the
      // claim/status response shape for existing browser clients, without a TV prompt.
      try{approve(pair.consoleId,{id,approved:true},requestId);}catch(error){claims.delete(hash);throw error;}
      const device=claims.get(hash).approved;
      for(const page of approvals.values())if(page.consoleId===pair.consoleId&&page.code===code)page.device={id:device.id,name};
      pairs.delete(code);audit('pair.requested',{consoleId:pair.consoleId,deviceId:device.id});return {claim:secret};
    }
    if(method==='POST' && path==='/api/remote/pair/status') {
      if(!text(body.claim,43))throw failure(400,'Invalid pairing request.');
      const hash=digest(body.claim),claim=claims.get(hash);
      if(!claim)throw failure(404,'Pairing expired. Request a new code.');
      if(!claim.approved)return {state:'waiting'};
      claims.delete(hash);audit('pair.claimed',{consoleId:claim.consoleId,deviceId:claim.approved.id});return {state:'paired',...claim.approved};
    }
    if(path.startsWith('/api/remote/device/')) {
      const device=auth(headers,'devices');rate(device.id,120);
      if(method==='POST' && path==='/api/remote/device/disconnect') {
        // A browser may revoke only its own grant, including while its PS5 is offline.
        state.devices=state.devices.filter(item=>item.id!==device.id);
        state.commands=state.commands.filter(item=>item.deviceId!==device.id);
        save();wake(device.consoleId);audit('device.disconnected',{consoleId:device.consoleId,deviceId:device.id});return {ok:true};
      }
      if(method==='GET' && path==='/api/remote/device/state') {
        const current=live.get(device.consoleId);
        return {online:!!current&&now()-current.seen<ONLINE_MS,snapshot:current?.snapshot||null};
      }
      if(method==='POST' && path==='/api/remote/device/command') {
        if(!text(body.id,80)||!/^[a-zA-Z0-9_-]+$/.test(body.id))throw failure(400,'Invalid command ID.');
        let parsed;
        try{parsed=command(body);}catch(error){throw failure(400,error.message);}
        const previous=state.commands.find(c=>c.id===body.id&&c.deviceId===device.id);
        if(previous) {
          if(JSON.stringify(previous.command)!==JSON.stringify(parsed))throw failure(409,'Command ID already used.');
          audit('command.duplicate',{commandId:body.id,deviceId:device.id,method:parsed.method});return {id:body.id,result:previous.result||null};
        }
        if(state.commands.some(c=>c.consoleId===device.consoleId&&c.id===body.id))throw failure(409,'Command ID already used.');
        const current=live.get(device.consoleId);
        if(!current||now()-current.seen>=ONLINE_MS)throw failure(409,'Your PS5 is offline. Start Overdrive or its service.');
        if(state.commands.filter(c=>c.consoleId===device.consoleId&&!c.result).length>=32)throw failure(429,'Wait for the previous actions to finish.');
        state.commands.push({id:body.id,deviceId:device.id,consoleId:device.consoleId,command:parsed,expires:now()+RESULT_MS});
        save();audit('command.queued',{commandId:body.id,consoleId:device.consoleId,deviceId:device.id,method:parsed.method});return {id:body.id,result:null};
      }
      if(method==='GET' && path.startsWith('/api/remote/device/result/')) {
        const id=path.slice('/api/remote/device/result/'.length);
        let item=state.commands.find(c=>c.deviceId===device.id&&c.id===id);
        if(!item)throw failure(404,'Command expired. Refresh the console state before trying again.');
        if(!item.result&&waitMs>0){
          await waitResult(device,id,waitMs,signal);
          // A grant can be revoked while the HTTP response is waiting.
          auth(headers,'devices');sweep();
          item=state.commands.find(c=>c.deviceId===device.id&&c.id===id);
          if(!item)throw failure(404,'Command expired. Refresh the console state before trying again.');
        }
        return {id,result:item.result||null};
      }
      throw failure(404,'Unknown device operation.');
    }
    throw failure(404,'Not found.');
  }
  return {dispatch};
}
