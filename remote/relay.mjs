import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,mkdirSync,chmodSync} from 'node:fs';
import {dirname} from 'node:path';
import {command,publicSnapshot,PROTOCOL,record,text} from './protocol.js';
import {createDiagnostics} from './diagnostics.js';
import {openRelayStore,dayOf,SEEN_GAP_DAYS} from './sqlite-store.mjs';
import {createReadCache} from './read-cache.mjs';
import {openAsyncStore} from './async-store.mjs';
import {createCommandIndex} from './command-index.mjs';
import {createTextInbox} from './text-inbox.mjs';
import {createSharedCatalogue} from './shared-catalogue.mjs';
import {snapshotDelta,applySnapshotDelta} from './state-delta.js';

const token=()=>randomBytes(32).toString('base64url');
const digest=value=>createHash('sha256').update(value).digest('hex');
const equal=(a,b)=>typeof a==='string' && typeof b==='string' && a.length===b.length && timingSafeEqual(Buffer.from(a),Buffer.from(b));
const failure=(status,message)=>Object.assign(new Error(message),{status});
const PAIR_MS=5*60*1000, RESULT_MS=10*60*1000, ONLINE_MS=15000, IDLE_ONLINE_MS=35000, OBSERVED_WAIT_MS=20000, MAX_WAIT_MS=60000, MAINTENANCE_MS=20000, CLEANUP_MS=3600000;

// A single relay process owns this store. Atomic persistence survives ordinary restarts;
// horizontal deployment requires a shared transactional store, not multiple JSON writers.
export function createRelay({file=null,sqliteFile=null,asyncWrites=false,origin='https://overdriveps5.dev',now=Date.now,maxConsoles=50000,maxRegistered=Math.max(500000,maxConsoles),cleanup=null,diagnostics=createDiagnostics('relay',{now})}={}) {
  const database=sqliteFile?(asyncWrites?openAsyncStore:openRelayStore)(sqliteFile,{legacyFile:file,now}):null;
  let state={consoles:[],devices:[],commands:[]},storeFailed=false;
  if(database)state=database.state;
  else if(file) { try {state=JSON.parse(readFileSync(file,'utf8'));} catch(e){if(e.code!=='ENOENT')throw e;} }
  if(!Array.isArray(state.consoles)||!Array.isArray(state.devices)||!Array.isArray(state.commands))throw new Error('Invalid relay store.');
  const commands=createCommandIndex(state.commands),devicesByConsole=new Map();
  const devicesFor=id=>[...(devicesByConsole.get(id)?.values()||[])];
  const addDevice=row=>{if(!devicesByConsole.has(row.consoleId))devicesByConsole.set(row.consoleId,new Map());devicesByConsole.get(row.consoleId).set(row.id,row);};
  for(const row of state.devices)addDevice(row);
  // Pairing grants intentionally expire on server restart. Existing devices do not.
  const pairs=new Map(),claims=new Map(),approvals=new Map(),live=new Map(),rates=new Map();
  const textInbox=createTextInbox({origin,now});
  const subscribers=new Map(),published=new Map();let subscriberCount=0;
  const online=current=>!!current&&now()-current.seen<(current.onlineMs||ONLINE_MS);
  const deviceState=consoleId=>{const current=live.get(consoleId);return {online:online(current),snapshot:current?.snapshot||null,revision:(online(current)?'online:':'offline:')+(current?.revision||''),wait:true,events:true,socket:true};};
  function publish(consoleId){
    const group=subscribers.get(consoleId);if(!group?.size)return;
    const next=deviceState(consoleId),previous=published.get(consoleId);
    if(previous?.revision===next.revision)return;
    const event=previous?.snapshot&&next.snapshot?{online:next.online,revision:next.revision,baseRevision:previous.revision,patch:snapshotDelta(previous.snapshot,next.snapshot)}:next;
    published.set(consoleId,next);for(const subscriber of group)subscriber.send('state',event);
  }
  function checkSubscribers(consoleId){for(const subscriber of [...(subscribers.get(consoleId)||[])])if(!credentials.devices.has(subscriber.hash)){subscriber.send('revoked',{});subscriber.close();}}
  const onlineTimer=setInterval(()=>{for(const id of subscribers.keys())publish(id);},1000);onlineTimer.unref();
  const credentials={consoles:new Map(),devices:new Map()};
  const indexCredentials=()=>{for(const kind of ['consoles','devices'])credentials[kind]=new Map(state[kind].map(row=>[row.hash,row]));};
  indexCredentials();
  const readCache=createReadCache({now});
  const sharedCatalogue=createSharedCatalogue({now});
  const readResults=new Map();let resultBytes=0;
  const rowOp=(kind,row)=>({kind,id:kind==='commands'?row.consoleId+':'+row.id:row.id,data:JSON.stringify({...row,_writing:undefined})});
  const durable=item=>!item.command.method.startsWith('catalog.');
  function forgetRead(item){const key=item.consoleId+':'+item.id;if(readResults.get(key)===item){readResults.delete(key);resultBytes-=item.resultBytes||0;}}
  function resultFor(item){
    if(item._writing)return null;
    if(item.result!==true)return item.result||null;
    return (item.cachedCatalogue?sharedCatalogue.read(item.cachedCatalogue,item.command):readCache.get(item.consoleId,item.cachedVersion,item.command))||{ok:false,error:'This catalogue response expired. Refresh the page.'};
  }
  const removeCommands=deviceId=>{
    const ops=[];for(const item of commands.values())if(item.deviceId===deviceId){commands.remove(item);forgetRead(item);if(durable(item))ops.push({kind:'commands',id:item.consoleId+':'+item.id});}
    return ops;
  };
  // The last day each console connected, and only the day. One write a console a day, gathered: thousands
  // of consoles change day in the same minute, each of them a pending write of the store otherwise.
  const newlySeen=new Set();let seenDay=dayOf(now()),seenSince=database?.seenSince??seenDay,nextCleanup=0;
  const markSeen=row=>{const today=dayOf(now());if(row.seen>=today)return;row.seen=today;newlySeen.add(row);};
  async function saveSeen(){
    const ops=[],today=dayOf(now());
    if(today!==seenDay){
      if(Math.abs(today-seenDay)>SEEN_GAP_DAYS){seenSince=today;ops.push({meta:'seen_since',data:String(today)});}
      seenDay=today;ops.push({meta:'seen_day',data:String(today)});
    }
    for(const row of newlySeen)if(credentials.consoles.get(row.hash)===row)ops.push(rowOp('consoles',row));
    newlySeen.clear();
    if(database&&ops.length)await save(ops);
  }
  // Consoles gone for good leave the database: `cleanup` says after how many days without connecting, with
  // no linked device and with at least one. Off unless configured. Such a console links again as a new one.
  async function removeAbsent(){
    if(!cleanup||now()<nextCleanup)return 0;nextCleanup=now()+CLEANUP_MS;
    const today=dayOf(now()),gone=new Set(),ops=[];let linked=0;
    for(const row of state.consoles){
      const devices=devicesByConsole.get(row.id)?.size||0;
      if(today-Math.max(row.seen??0,seenSince)<=(devices?cleanup.linkedDays:cleanup.unlinkedDays)||live.has(row.id)&&online(live.get(row.id)))continue;
      gone.add(row.id);if(devices)linked++;
      if(gone.size>=5000)break;
    }
    if(!gone.size)return 0;
    for(const row of state.consoles)if(gone.has(row.id)){credentials.consoles.delete(row.hash);newlySeen.delete(row);ops.push({kind:'consoles',id:row.id});}
    state.consoles=state.consoles.filter(row=>!gone.has(row.id));
    for(const row of state.devices)if(gone.has(row.consoleId)){credentials.devices.delete(row.hash);ops.push({kind:'devices',id:row.id},...removeCommands(row.id));}
    state.devices=state.devices.filter(row=>!gone.has(row.consoleId));
    for(const id of gone){devicesByConsole.delete(id);live.delete(id);readCache.invalidate(id);checkSubscribers(id);}
    for(const grants of [pairs,claims,approvals])for(const [key,grant] of grants)if(gone.has(grant.consoleId))grants.delete(key);
    await save(ops);diagnostics.emit('consoles.removed',{count:gone.size,linked});return gone.size;
  }
  const maintain=async()=>{if(storeFailed)return 0;await saveSeen();return removeAbsent();};
  const maintenance=setInterval(()=>{void maintain().catch(()=>{});},MAINTENANCE_MS);maintenance.unref();
  let nextSweep=0;
  const waiters=new Set();
  const waiterGroups=new Map(),waiterCounts=new Map();
  function waitResult(device,id,ms,signal,kind='result'){
    const countKey=device.id+':'+kind;
    if(signal?.aborted||waiters.size>=maxConsoles*6||(waiterCounts.get(countKey)||0)>=(kind==='result'?4:1))return Promise.resolve();
    return new Promise(resolve=>{
      const waiter={deviceId:device.id,consoleId:device.consoleId,id,kind,done:null};
      let finished=false;
      const done=()=>{if(finished)return;finished=true;clearTimeout(timer);signal?.removeEventListener('abort',done);waiters.delete(waiter);const group=waiterGroups.get(device.consoleId);group?.delete(waiter);if(!group?.size)waiterGroups.delete(device.consoleId);const count=(waiterCounts.get(countKey)||1)-1;if(count)waiterCounts.set(countKey,count);else waiterCounts.delete(countKey);resolve();};
      const timer=setTimeout(done,Math.min(MAX_WAIT_MS,ms));waiter.done=done;waiters.add(waiter);
      if(!waiterGroups.has(device.consoleId))waiterGroups.set(device.consoleId,new Set());waiterGroups.get(device.consoleId).add(waiter);waiterCounts.set(countKey,(waiterCounts.get(countKey)||0)+1);
      signal?.addEventListener('abort',done,{once:true});
    });
  }
  const wake=(consoleId,kind)=>{for(const waiter of [...(waiterGroups.get(consoleId)||[])])if(!kind||waiter.kind===kind)waiter.done();};
  const save=async(ops=[])=>{
    if(!file&&!database)return;
    try{
      if(database){await database.apply(ops);return;}
      mkdirSync(dirname(file),{recursive:true,mode:0o700});
      writeFileSync(file+'.tmp',JSON.stringify({...state,commands:[...commands.values()].map(item=>item.result===true?{...item,result:resultFor(item)}:item)}),{mode:0o600});
      chmodSync(file+'.tmp',0o600);renameSync(file+'.tmp',file);
    }catch(error){storeFailed=true;diagnostics.error('store.failed',error);throw failure(503,'The connection service needs maintenance. Downloads continue on your console.');}
  };
  const sweep=()=>{
    const time=now();
    if(time<nextSweep)return;nextSweep=time+1000;
    let expired=0;
    for(const [key,p] of pairs)if(p.expires<=time){pairs.delete(key);expired++;}
    for(const [key,c] of claims)if(c.expires<=time){claims.delete(key);expired++;}
    if(expired)diagnostics.emit('pair.expired',{count:expired});
    for(const [key,c] of approvals)if(c.expires<=time)approvals.delete(key);
    textInbox.sweep();
    for(const [key,r] of rates)if(r.until<=time)rates.delete(key);
    const expiredWrites=[];for(const item of commands.values())if(item.expires<=time){commands.remove(item);forgetRead(item);if(durable(item))expiredWrites.push({kind:'commands',id:item.consoleId+':'+item.id});}
    if(expiredWrites.length)void save(expiredWrites).catch(()=>{});
    // Completed read results are disposable. Bound retained DTOs separately
    // from durable mutation acknowledgements and never evict pending actions.
    trimResults();
  };
  function trimResults(){
    for(const [key,item]of readResults){
      if(resultBytes<=16*1024*1024&&readResults.size<=16000&&item.expires>now())break;
      forgetRead(item);commands.remove(item);
    }
  }
  function rememberResult(item){
    if(durable(item))return;
    const key=item.consoleId+':'+item.id;if(readResults.has(key))return;
    readResults.set(key,item);resultBytes+=item.resultBytes??Buffer.byteLength(JSON.stringify(item.result));
  }
  const auth=(headers,kind)=>{
    const raw=headers.authorization;
    if(typeof raw!=='string'||!/^Bearer [A-Za-z0-9_-]{43}$/.test(raw))throw failure(401,'Reconnect your device.');
    const hash=digest(raw.slice(7));
    const row=credentials[kind].get(hash);
    if(!row||!equal(row.hash,hash))throw failure(401,'Reconnect your device.');
    return row;
  };
  function rate(key,max=120) {
    if(rates.get(key)?.until<=now())rates.delete(key);
    if(!rates.has(key)) {
      if(rates.size>=100000)throw failure(503,'Please try again shortly.');
      rates.set(key,{count:0,until:now()+60000});
    }
    if(++rates.get(key).count>max)throw failure(429,'Too many requests. Please wait a minute.');
  }
  async function approve(consoleId,body,requestId) {
    const claim=[...claims.values()].find(c=>c.consoleId===consoleId&&c.id===body.id);
    if(!claim||claim.approved||claim.approving)throw failure(404,'The pairing request expired.');
    if(body.approved!==true){claims.delete(claim.hash);diagnostics.emit('pair.rejected',{requestId,consoleId,deviceId:claim.id});return {ok:true};}
    if(devicesFor(consoleId).length>=10)throw failure(409,'Remove a paired device first.');
    const secret=token(),id=token();
    claim.approving=true;
    const row={id,consoleId,name:claim.name,hash:digest(secret),created:now()};
    state.devices.push(row);addDevice(row);credentials.devices.set(row.hash,row);
    await save([rowOp('devices',row)]);claim.approved={id,token:secret};wake(consoleId,'exchange');diagnostics.emit('pair.approved',{requestId,consoleId,deviceId:id});return {ok:true};
  }
  // Codes are guessable only as fast as their own small limit; tokens are not guessable, and typing
  // on one phone must not use up the limit of everyone behind the same address.
  function keyboard(action,body,{ip,waitMs,signal}) {
    if(action==='open'){rate('keyboard-open:'+ip,10);return textInbox.open();}
    if(action==='connect'){rate('keyboard-connect:'+ip,10);return textInbox.connect(body);}
    if(!['sync','close','watch','write','leave'].includes(action))throw failure(404,'Unknown keyboard operation.');
    let id;try{id=textInbox.identify(body);}catch(error){rate('ip:'+ip,300);throw error;}
    rate('keyboard:'+id,600);return textInbox[action](body,{waitMs,signal});
  }
  async function dispatch({method,path,headers={},body={},ip='local',requestId,waitMs=0,since,signal}) {
    const audit=(event,fields={})=>diagnostics.emit(event,{requestId,...fields});
    if(storeFailed)throw failure(503,'The connection service needs maintenance.');
    sweep();
    if(headers.origin && headers.origin!==origin)throw failure(403,'This origin is not allowed.');
    if(headers['sec-fetch-site']==='cross-site')throw failure(403,'Open Overdrive directly.');
    if(!record(body))throw failure(400,'Expected a JSON object.');
    if(method==='POST'&&path.startsWith('/api/remote/keyboard/'))return keyboard(path.slice('/api/remote/keyboard/'.length),body,{ip,waitMs,signal});
    // Authenticated people behind the same carrier/NAT have independent limits.
    // Invalid credentials and anonymous pairing requests retain the IP guard.
    if(!path.startsWith('/api/remote/device/')&&!path.startsWith('/api/remote/console/'))rate('ip:'+ip,300);
    if(method==='POST' && path==='/api/remote/consoles') {
      rate('register:'+ip,5);
      if(body.protocol!==PROTOCOL)throw failure(409,'Update the console service.');
      if(state.consoles.length>=maxRegistered)throw failure(503,'The pairing service is full.');
      const secret=token(),id=token();
      const row={id,hash:digest(secret),name:text(body.name,60)?body.name:'My PS5',created:now(),seen:dayOf(now())};
      state.consoles.push(row);await save([rowOp('consoles',row)]);credentials.consoles.set(row.hash,row);
      audit('console.registered',{consoleId:id,protocol:PROTOCOL});
      return {id,token:secret,protocol:PROTOCOL};
    }
    if(path.startsWith('/api/remote/console/')) {
      let console;try{console=auth(headers,'consoles');}catch(error){rate('ip:'+ip,300);throw error;}rate(console.id,120);markSeen(console);
      if(method==='POST' && path==='/api/remote/console/exchange') {
        const previous=live.get(console.id);
        let snapshot;
        try{
          if(body.delta){if(!previous||body.delta.base!==previous.revision)throw new Error();snapshot=publicSnapshot(applySnapshotDelta(previous.snapshot,body.delta.patch));}
          else snapshot=publicSnapshot(body.snapshot);
        }catch{throw failure(409,'Refresh the console snapshot.');}
        const previouslyOnline=online(previous);
        if(!previouslyOnline)audit('console.online',{consoleId:console.id,reused:!!previous});
        const encodedSnapshot=JSON.stringify(snapshot),revision=digest(encodedSnapshot);
        live.set(console.id,{snapshot,seen:now(),revision,catalogueId:sharedCatalogue.has(body.catalogue)?body.catalogue:null,
          onlineMs:body.idleWait===true?IDLE_ONLINE_MS:ONLINE_MS,observedUntil:previous?.observedUntil||0});
        if(previous?.snapshot.version!==snapshot.version||!previouslyOnline)readCache.invalidate(console.id);
        if(previous?.revision!==revision||!previouslyOnline)wake(console.id,'state');
        publish(console.id);
        if(!Array.isArray(body.results)||body.results.length>16)throw failure(400,'Invalid results.');
        let changed=false;const writes=[],completed=[];
        for(const result of body.results) {
          const item=commands.get(console.id,result.id);
          if(!item||item.result)continue;
          const encoded=JSON.stringify(result);
          if(encoded.length>128*1024)throw failure(413,'Result too large.');
          // Results must be DTOs returned by the service dispatcher, never raw native objects.
          const response={ok:result.ok===true,...(result.ok===true?{value:result.value}:{error:'The console could not complete this action.'})};
          const completedRows=commands.complete(item,response);item._writing=durable(item);
          item.resultBytes=Buffer.byteLength(JSON.stringify(item.result));
          readCache.set(console.id,snapshot.version,item.command,item.result);
          for(const row of completedRows){if(!durable(row))row.expires=Math.min(row.expires,now()+60000);row.resultBytes=item.resultBytes;rememberResult(row);completed.push(row);}
          if(durable(item))writes.push(rowOp('commands',item));
          audit('command.result',{commandId:item.id,consoleId:console.id,deviceId:item.deviceId,method:item.command.method,ok:result.ok===true});
          changed=true;
        }
        if(changed){trimResults();await save(writes);for(const row of completed){row._writing=false;for(const subscriber of subscribers.get(console.id)||[])if(subscriber.deviceId===row.deviceId)subscriber.send('result',{id:row.id,result:row.result});}wake(console.id,'result');}
        let waited=false,pending=[...commands.group(console.id)].filter(c=>!c.result&&!c.leaderId&&!c._writing);
        // A phone linked while the console was between two exchanges found nobody to wake.
        const linked=()=>[...approvals.values()].find(p=>p.consoleId===console.id&&p.device&&devicesFor(console.id).some(d=>d.id===p.device.id));
        const unannounced=linked();
        if(!pending.length&&waitMs>0&&!body.results.length&&(!unannounced||unannounced.announced)){
          // While someone watches, an active transfer keeps its two-second cadence. When nobody does,
          // the console stays quiet for as long as its version can hold a request open, whatever its
          // downloads are doing: opening the page wakes it, and so does an incoming action.
          const active=snapshot.jobs.some(job=>!['completed','failed','cancelled','sent','installed','downloaded','file-downloaded','installer-required','extraction-required','extracted'].includes(job.state));
          const observed=(subscribers.get(console.id)?.size||0)>0||(live.get(console.id)?.observedUntil||0)>now();
          const waitingSince=Date.now(),quiet=body.idleWait===true&&!observed,holding=live.get(console.id);
          if(quiet&&holding){holding.quiet=true;holding.onlineMs=Math.max(IDLE_ONLINE_MS,waitMs+ONLINE_MS);}
          await waitResult({id:console.id,consoleId:console.id},null,quiet?waitMs:Math.min(waitMs,active?2000:OBSERVED_WAIT_MS),signal,'exchange');
          if(quiet&&holding){holding.quiet=false;holding.onlineMs=Math.min(holding.onlineMs,IDLE_ONLINE_MS);}
          waited=Date.now()-waitingSince>=900;
          auth(headers,'consoles');sweep();
          const current=live.get(console.id);if(current&&!signal?.aborted)current.seen=now();
          pending=[...commands.group(console.id)].filter(c=>!c.result&&!c.leaderId&&!c._writing);
        }
        const devices=devicesFor(console.id).map(({id,name,created})=>({id,name,created}));
        const paired=linked();if(paired&&!signal?.aborted)paired.announced=true;
        return {commands:pending.slice(0,8).map(c=>({id:c.id,...c.command})),
          pairing:[],devices,waited,snapshotRevision:revision,catalogueSupported:true,...(body.catalogue?{catalogueReady:sharedCatalogue.has(body.catalogue)}:{}),...(paired?{pairingResult:{code:paired.code,...paired.device}}:{})};
      }
      if(method==='POST'&&path==='/api/remote/console/catalogue')return sharedCatalogue.upload(console.id,body);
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
      if(method==='GET' && path==='/api/remote/console/devices')return {devices:devicesFor(console.id).map(({id,name,created})=>({id,name,created}))};
      if(method==='POST' && path==='/api/remote/console/revoke') {
        state.devices=state.devices.filter(d=>!(d.consoleId===console.id&&d.id===body.id));
        const removed=devicesByConsole.get(console.id)?.get(body.id);if(removed)credentials.devices.delete(removed.hash);
        devicesByConsole.get(console.id)?.delete(body.id);
        await save(removed?[{kind:'devices',id:body.id},...removeCommands(body.id)]:[]);checkSubscribers(console.id);wake(console.id);audit('device.revoked',{consoleId:console.id,deviceId:body.id});return {ok:true};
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
      if(claims.size>=maxConsoles)throw failure(503,'Please try again shortly.');
      if(devicesFor(pair.consoleId).length>=10)throw failure(409,'Remove a paired device first.');
      pairs.delete(code);
      const secret=token(),hash=digest(secret),id=token();
      const name=text(body.name,60)?body.name:'Browser';
      claims.set(hash,{id,hash,consoleId:pair.consoleId,name,expires:pair.expires});
      // Possession of the live, one-use code authorizes this device. Retain the
      // claim/status response shape for existing browser clients, without a TV prompt.
      try{await approve(pair.consoleId,{id,approved:true},requestId);}catch(error){claims.delete(hash);throw error;}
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
      let device;try{device=auth(headers,'devices');}catch(error){rate('ip:'+ip,300);throw error;}rate(device.id,120);
      if(method==='POST' && path==='/api/remote/device/disconnect') {
        // A browser may revoke only its own grant, including while its PS5 is offline.
        state.devices=state.devices.filter(item=>item.id!==device.id);
        credentials.devices.delete(device.hash);devicesByConsole.get(device.consoleId)?.delete(device.id);
        await save([{kind:'devices',id:device.id},...removeCommands(device.id)]);checkSubscribers(device.consoleId);wake(device.consoleId);audit('device.disconnected',{consoleId:device.consoleId,deviceId:device.id});return {ok:true};
      }
      if(method==='GET' && path==='/api/remote/device/state') {
        let current=live.get(device.consoleId);
        if(current){
          // A console that was turned off while quiet must not look on for the rest of its long wait:
          // once someone looks, it has a few seconds to answer.
          if(current.quiet&&online(current)){current.quiet=false;current.seen=now();current.onlineMs=ONLINE_MS;}
          if((current.observedUntil||0)<=now())wake(device.consoleId,'exchange');current.observedUntil=now()+15000;}
        const version=()=>((online(current))?'online:':'offline:')+(current?.revision||'');
        if(waitMs>0&&since===version()){
          const remaining=online(current)?Math.max(1,(current.onlineMs||ONLINE_MS)-(now()-current.seen)+1):waitMs;
          await waitResult(device,null,Math.min(waitMs,remaining),signal,'state');auth(headers,'devices');current=live.get(device.consoleId);
        }
        return {...deviceState(device.consoleId),revision:version()};
      }
      if(method==='POST' && path==='/api/remote/device/command') {
        if(!text(body.id,80)||!/^[a-zA-Z0-9_-]+$/.test(body.id))throw failure(400,'Invalid command ID.');
        let parsed;
        try{parsed=command(body);}catch(error){throw failure(400,error.message);}
        const previous=commands.get(device.consoleId,body.id);
        if(previous) {
          if(previous.deviceId!==device.id||JSON.stringify(previous.command)!==JSON.stringify(parsed))throw failure(409,'Command ID already used.');
          audit('command.duplicate',{commandId:body.id,deviceId:device.id,method:parsed.method});return {id:body.id,result:resultFor(previous)};
        }
        const current=live.get(device.consoleId);
        if(!online(current))throw failure(409,'Your PS5 is offline. Start Overdrive or its service.');
        if([...commands.group(device.consoleId)].filter(c=>!c.result).length>=32)throw failure(429,'Wait for the previous actions to finish.');
        const sharedResult=sharedCatalogue.read(current.catalogueId,parsed);
        const cached=sharedResult||readCache.get(device.consoleId,current.snapshot.version,parsed);
        const leader=!cached&&parsed.method.startsWith('catalog.')&&commands.leader(device.consoleId,parsed);
        const item={id:body.id,deviceId:device.id,consoleId:device.consoleId,command:parsed,expires:now()+(cached?30000:RESULT_MS),
          ...(leader?{leaderId:leader.id}:{}),
          ...(cached?{result:true,resultBytes:0,cachedCatalogue:sharedResult?current.catalogueId:null,cachedVersion:current.snapshot.version}:{})};
        item._writing=durable(item);commands.add(item);if(item.result)rememberResult(item);
        if(!parsed.method.startsWith('catalog.'))readCache.invalidate(device.consoleId);
        trimResults();await save(durable(item)?[rowOp('commands',item)]:[]);item._writing=false;if(!cached&&!leader)wake(device.consoleId,'exchange');audit(cached?'command.cached':'command.queued',{commandId:body.id,consoleId:device.consoleId,deviceId:device.id,method:parsed.method});return {id:body.id,result:cached||null};
      }
      if(method==='GET' && path.startsWith('/api/remote/device/result/')) {
        const id=path.slice('/api/remote/device/result/'.length);
        let item=commands.get(device.consoleId,id);
        if(!item||item.deviceId!==device.id)throw failure(404,'Command expired. Refresh the console state before trying again.');
        if((!item.result||item._writing)&&waitMs>0){
          await waitResult(device,id,waitMs,signal);
          // A grant can be revoked while the HTTP response is waiting.
          auth(headers,'devices');sweep();
          item=commands.get(device.consoleId,id);
          if(!item||item.deviceId!==device.id)throw failure(404,'Command expired. Refresh the console state before trying again.');
        }
        return {id,result:resultFor(item)};
      }
      throw failure(404,'Unknown device operation.');
    }
    throw failure(404,'Not found.');
  }
  async function subscribe({headers,ip,signal,send}){
    await dispatch({method:'GET',path:'/api/remote/device/state',headers,ip});
    const device=auth(headers,'devices');
    const group=subscribers.get(device.consoleId)||new Set();
    if(subscriberCount>=maxConsoles*10||[...group].filter(item=>item.deviceId===device.id).length>=2)throw failure(429,'Close another Link tab before reconnecting.');
    publish(device.consoleId);
    const subscriber={deviceId:device.id,hash:device.hash,send,close:null};
    let closed=false;const close=()=>{if(closed)return;closed=true;group.delete(subscriber);subscriberCount--;if(!group.size){subscribers.delete(device.consoleId);published.delete(device.consoleId);}signal?.removeEventListener('abort',close);};
    subscriber.close=close;if(signal?.aborted)return()=>{};
    group.add(subscriber);subscriberCount++;subscribers.set(device.consoleId,group);signal?.addEventListener('abort',close,{once:true});
    const initial=deviceState(device.consoleId);published.set(device.consoleId,initial);send('state',initial);return close;
  }
  return {dispatch,subscribe,maintain,drain(){for(const group of subscribers.values())for(const subscriber of [...group]){subscriber.send('reconnect',{});subscriber.close();}for(const waiter of [...waiters])waiter.done();},async close(){clearInterval(onlineTimer);clearInterval(maintenance);if(newlySeen.size&&!storeFailed)await saveSeen().catch(()=>{});for(const group of subscribers.values())for(const subscriber of [...group])subscriber.close();for(const waiter of [...waiters])waiter.done();await database?.close();},stats:()=>({waiters:waiters.size,subscribers:subscriberCount,readCache:readCache.stats(),sharedCatalogue:sharedCatalogue.stats(),readResults:{entries:readResults.size,bytes:resultBytes},commands:commands.size(),storage:database?.stats?.()})};
}
