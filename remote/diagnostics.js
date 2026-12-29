// Shared by QuickJS, Node and the website. Never serialize arguments or raw errors.
const numeric=new Set(['durationMs','status','bytes','commands','results','pending','attempt','backoffMs','jobs','count','limit','ageMs','expiresInMs','suppressed','protocol']);
const boolean=new Set(['ok','enabled','connected','reused','accepted','duplicate','stopped','awake']);
const identifiers=new Set(['requestId','commandId','consoleId','deviceId','jobId']);
const methods=new Set(('catalog.home catalog.list catalog.game downloads.enqueue queue.schedule queue.clearSchedule downloads.debrid downloads.pause downloads.resume downloads.cancel downloads.remove downloads.openBrowser downloads.reconnect downloads.confirmCapturedFile downloads.continueWithURL service.enable service.connect service.pair service.approve service.devices service.revoke service.stop queue.snapshot queue.enqueue queue.pause queue.resume queue.cancel queue.install queue.register queue.openBrowser queue.confirmCapturedFile queue.cancelBrowserCapture queue.reconnect queue.continueWithURL queue.syncInstalls queue.packageInstalled queue.yieldArchives GET POST').split(' '));
const errors=new Set(['unknown','http','auth','timeout','network','tls','json','storage','missing','permission','memory','loader','unavailable','invalid','aborted']);
const routes=new Set(('consoles console/exchange console/pair console/approve console/devices console/revoke pair pair/status pair/console-state pair/console-approve device/state device/command device/disconnect device/result/:id keyboard/open keyboard/connect keyboard/sync keyboard/close keyboard/watch keyboard/write keyboard/leave static unknown').split(' '));
export function diagnosticRoute(path) {
  const route=String(path).split('?')[0].replace(/^\/api\/remote\//,'');
  if(route.startsWith('device/result/'))return 'device/result/:id';
  if(route==='/connect'||route.startsWith('/connect/'))return 'static';
  return routes.has(route)?route:'unknown';
}
// Non-secret entity IDs are fingerprinted consistently across processes. This is
// a support correlation label, not a credential hash or an authentication primitive.
export function diagnosticRef(value) {
  let hash=2166136261;const text=String(value).slice(0,512);
  for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619)>>>0;
  return hash.toString(16).padStart(8,'0');
}
export function diagnosticTrace() {
  return (Date.now()>>>0).toString(16).padStart(8,'0')+Math.floor(Math.random()*4294967296).toString(16).padStart(8,'0');
}
export function diagnosticError(error) {
  const code=String(error?.code||''),message=String(error?.message||'').toLowerCase();
  if(code==='ENOSPC'||code==='EIO'||/free space|disk full|storage|could not be saved/.test(message))return 'storage';
  if(code==='ENOENT'||/missing|not found|no such file|errno[= :]+2\b/.test(message))return 'missing';
  if(code==='EACCES'||code==='EPERM'||/permission denied/.test(message))return 'permission';
  if(code==='ENOMEM'||/out of memory/.test(message))return 'memory';
  if(error?.name==='AbortError'||/aborted/.test(message))return 'aborted';
  if(code==='ETIMEDOUT'||/timed? out|timeout|not answered/.test(message))return 'timeout';
  if(/ssl|tls|certificate/.test(message)||/CERT|TLS/.test(code))return 'tls';
  if(error?.name==='SyntaxError'||/json/.test(message))return 'json';
  if(error?.status===401||error?.status===403||/linked again/.test(message))return 'auth';
  if(error?.status)return 'http';
  if(/loader|payload|did not become ready/.test(message))return 'loader';
  if(/could not connect|failed to fetch|fetch failed|load failed|network|resolve host|connection reset|connection refused/.test(message)||/^E(?:CONN|HOST|NET|AI_)/.test(code)||code==='ENOTFOUND')return 'network';
  if(/invalid|unsupported/.test(message))return 'invalid';
  if(/unavailable|not connected/.test(message))return 'unavailable';
  return 'unknown';
}
export function createDiagnostics(component,{write=line=>console.log(line),now=Date.now,maxRecords=200,session=diagnosticTrace()}={}) {
  const records=[],throttles=new Map();let totalBytes=0;
  const emit=(event,fields={},intervalMs=0)=>{
    try{
      if(!/^[a-z][a-z0-9._-]{0,63}$/.test(event))return;
      const clean={};
      for(const [key,value] of Object.entries(fields)) {
        if(numeric.has(key)&&typeof value==='number'&&Number.isFinite(value))clean[key]=Math.max(0,Math.round(value));
        else if(boolean.has(key)&&typeof value==='boolean')clean[key]=value;
        else if(identifiers.has(key)&&typeof value==='string')clean[key]=diagnosticRef(value);
        else if(key==='method'&&methods.has(value))clean[key]=value;
        else if(key==='route'&&routes.has(value))clean[key]=value;
        else if(key==='errorType'&&errors.has(value))clean[key]=value;
      }
      const time=now(),key=event+'|'+(clean.route||'')+'|'+(clean.method||'')+'|'+(clean.status||'')+'|'+(clean.errorType||'');
      if(intervalMs>0){
        const previous=throttles.get(key);
        if(previous&&time-previous.time<intervalMs){previous.suppressed++;return;}
        if(previous?.suppressed)clean.suppressed=previous.suppressed;
        if(throttles.size>=256)throttles.delete(throttles.keys().next().value);
        throttles.set(key,{time,suppressed:0});
      }
      const record={time,component,session,event,...clean};
      const encoded=JSON.stringify(record);records.push({record,bytes:encoded.length});totalBytes+=encoded.length;
      while(records.length>maxRecords||totalBytes>65536)totalBytes-=records.shift().bytes;
      try{write(encoded);}catch{}
    }catch{} // Diagnostics must never break a transfer or authentication path.
  };
  return {emit,error(event,error,fields={},intervalMs=30000){emit(event,{...fields,errorType:diagnosticError(error)},intervalMs);},
    snapshot:()=>records.map(({record})=>({...record})),export:()=>JSON.stringify({format:'overdrive-connection-log-v1',records:records.map(({record})=>record)},null,2)};
}
