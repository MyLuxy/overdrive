import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {DatabaseSync} from 'node:sqlite';
import {openRelayStore} from './sqlite-store.mjs';

if(!isMainThread&&workerData?.relayStore){
  const db=new DatabaseSync(workerData.file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000');
  const put=db.prepare('INSERT INTO rows VALUES (?,?,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data');
  const del=db.prepare('DELETE FROM rows WHERE kind=? AND id=?');
  const meta=db.prepare('INSERT INTO metadata VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  let queue=[],scheduled=false;
  function flush(){
    scheduled=false;const batch=queue;queue=[];
    if(!batch.length)return;
    try{
      db.exec('BEGIN IMMEDIATE');
      for(const {ops}of batch)for(const op of ops)op.meta?meta.run(op.meta,op.data):op.data===undefined?del.run(op.kind,op.id):put.run(op.kind,op.id,op.data);
      db.exec('COMMIT');for(const {id}of batch)parentPort.postMessage({id,ok:true});
    }catch{try{db.exec('ROLLBACK');}catch{}for(const {id}of batch)parentPort.postMessage({id,ok:false});}
  }
  parentPort.on('message',message=>{
    if(message.close){if(queue.length)flush();db.close();parentPort.postMessage({closed:true});parentPort.close();return;}
    queue.push(message);if(!scheduled){scheduled=true;setTimeout(flush,2);}
  });
}else{
  // Initialization/import is a startup operation. Runtime transactions and disk
  // syncs are owned by one dedicated worker, outside the HTTP event loop.
}

export function openAsyncStore(file,options){
  const initial=openRelayStore(file,options),state=initial.state;initial.close();
  const worker=new Worker(new URL(import.meta.url),{workerData:{relayStore:true,file},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:32,maxYoungGenerationSizeMb:4}});
  const pending=new Map();let sequence=0,failed=false,closed=false;
  const fail=()=>{failed=true;for(const {reject}of pending.values())reject(new Error('Relay persistence unavailable.'));pending.clear();};
  worker.on('error',fail);worker.on('exit',()=>{if(!closed)fail();});
  worker.on('message',reply=>{const task=pending.get(reply.id);if(!task)return;pending.delete(reply.id);reply.ok?task.resolve():task.reject(new Error('Relay persistence unavailable.'));});
  return {state,seenSince:initial.seenSince,async apply(ops){
    if(!ops.length)return;if(failed||closed||pending.size>=2048)throw new Error('Relay persistence unavailable.');
    const id=++sequence;return new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});worker.postMessage({id,ops});});
  },async close(){
    if(closed)return;closed=true;
    if(failed){await worker.terminate();return;}
    await Promise.all([...pending.values()].map(task=>new Promise(resolve=>{const done=task.resolve,failed=task.reject;task.resolve=()=>{done();resolve();};task.reject=error=>{failed(error);resolve();};})));
    const exited=new Promise(resolve=>worker.once('exit',resolve));worker.postMessage({close:true});await exited;
  },stats:()=>({pendingWrites:pending.size,failed})};
}
