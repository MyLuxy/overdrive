import {DatabaseSync} from 'node:sqlite';
import {existsSync,readFileSync,mkdirSync,chmodSync} from 'node:fs';
import {dirname} from 'node:path';

export const DAY_MS=86400000;
export const dayOf=time=>Math.floor(time/DAY_MS);
// Days nobody recorded (an older relay, a machine turned off, a clock that jumped) say nothing about a
// console: past this many, everyone counts as seen on the day recording goes on.
export const SEEN_GAP_DAYS=2;

// One process owns the database. JSON is an import source only, never a second writer.
export function openRelayStore(file,{legacyFile,now=Date.now}={}) {
  mkdirSync(dirname(file),{recursive:true,mode:0o700});
  const db=new DatabaseSync(file);
  chmodSync(file,0o600);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000; CREATE TABLE IF NOT EXISTS rows (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(kind,id)); CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const upsert=db.prepare('INSERT INTO rows VALUES (?,?,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data');
  const remove=db.prepare('DELETE FROM rows WHERE kind=? AND id=?');
  const encodings=new WeakMap();
  // Row by row: a second copy of every console, kept only for save(), stopped the relay from starting
  // once a few hundred thousand of them had registered.
  const rows=db.prepare('SELECT kind,id,data FROM rows');
  let stored=null;
  const state={consoles:[],devices:[],commands:[]};
  for(const row of rows.iterate()){if(!state[row.kind])throw new Error('Invalid relay database.');state[row.kind].push(JSON.parse(row.data));}
  function save(value,initialize=false){
    if(!stored){stored=new Map();for(const row of rows.iterate())stored.set(row.kind+':'+row.id,row.data);}
    const next=new Map();
    for(const kind of Object.keys(state))for(const item of value[kind]){
      // Read requests may safely run again after a restart. Large catalogue DTOs
      // stay in bounded memory; mutation results remain durable for idempotency.
      const read=kind==='commands'&&item.command.method.startsWith('catalog.');
      let encoded=encodings.get(item);
      const result=read?undefined:item.result;
      if(!encoded||encoded.result!==result||encoded.leaderId!==item.leaderId){
        const row=read?{...item,result:undefined,resultBytes:undefined}:item;
        encoded={result,leaderId:item.leaderId,data:JSON.stringify(row)};encodings.set(item,encoded);
      }
      // Command IDs are unique within a console, not globally. Keep identical
      // request IDs from different consoles as independent durable records.
      const id=kind==='commands'?item.consoleId+':'+item.id:item.id;
      next.set(kind+':'+id,encoded.data);
    }
    db.exec('BEGIN IMMEDIATE');
    try{
      for(const [key,data] of next)if(stored.get(key)!==data){const split=key.indexOf(':');upsert.run(key.slice(0,split),key.slice(split+1),data);}
      for(const key of stored.keys())if(!next.has(key)){const split=key.indexOf(':');remove.run(key.slice(0,split),key.slice(split+1));}
      if(initialize)db.prepare("INSERT INTO metadata VALUES ('initialized','1')").run();
      db.exec('COMMIT');stored=next;
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  // The marker is committed only after the complete import. Existing JSON is
  // untouched so operators can retain an independent, private rollback backup.
  if(!db.prepare("SELECT value FROM metadata WHERE key='initialized'").get()){
    if(Object.values(state).some(list=>list.length))throw new Error('Uninitialized relay database is not empty.');
    if(legacyFile&&existsSync(legacyFile)){
      const previous=JSON.parse(readFileSync(legacyFile,'utf8'));
      if(!['consoles','devices','commands'].every(key=>Array.isArray(previous[key])))throw new Error('Invalid relay import.');
      Object.assign(state,previous);state.commands=state.commands.filter(item=>item.expires>now());
    }
    save(state,true);
  }
  // Not in `rows`: a relay from before this refuses a kind it does not know, and a rollback must start.
  const putMeta=db.prepare('INSERT INTO metadata VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const meta=key=>{const value=db.prepare('SELECT value FROM metadata WHERE key=?').get(key)?.value;return value===undefined?null:Number(value);};
  const today=dayOf(now()),recorded=meta('seen_day');
  let seenSince=meta('seen_since');
  if(seenSince===null||recorded===null||today-recorded>SEEN_GAP_DAYS){seenSince=today;putMeta.run('seen_since',String(today));}
  if(recorded!==today)putMeta.run('seen_day',String(today));
  return {state,seenSince,save,apply(ops){
    if(!ops.length)return;db.exec('BEGIN IMMEDIATE');
    try{
      for(const op of ops)op.meta?putMeta.run(op.meta,op.data):op.data===undefined?remove.run(op.kind,op.id):upsert.run(op.kind,op.id,op.data);
      db.exec('COMMIT');stored=null;
    }catch(error){db.exec('ROLLBACK');throw error;}
  },close:()=>db.close()};
}
