import {DatabaseSync} from 'node:sqlite';
import {writeFileSync,renameSync,chmodSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dayOf} from './sqlite-store.mjs';

// Stop the owning relay before using the exported JSON for rollback. Never
// expose the output: it contains credential hashes and private command args.
export function exportStore(database,file){
  const db=new DatabaseSync(database,{readOnly:true}),state={consoles:[],devices:[],commands:[]};
  try{
    db.exec('BEGIN');
    if(!db.prepare("SELECT value FROM metadata WHERE key='initialized'").get())throw new Error('Relay import was not completed.');
    for(const row of db.prepare('SELECT kind,data FROM rows').all()){
      if(!Object.hasOwn(state,row.kind))throw new Error('Invalid relay database.');
      state[row.kind].push(JSON.parse(row.data));
    }
    db.exec('COMMIT');
    writeFileSync(file+'.tmp',JSON.stringify(state),{mode:0o600});chmodSync(file+'.tmp',0o600);renameSync(file+'.tmp',file);
  }finally{db.close();}
}
// How many consoles a cleanup would remove today. Reads only counts, and is safe beside a running relay.
export function countAbsent(database,{unlinkedDays=30,linkedDays=60,now=Date.now}={}){
  const db=new DatabaseSync(database,{readOnly:true});
  try{
    const since=Number(db.prepare("SELECT value FROM metadata WHERE key='seen_since'").get()?.value??NaN);
    if(!Number.isFinite(since))throw new Error('This database does not record the last connections yet.');
    const today=dayOf(now()),linked=new Set(),out={consoles:0,linked:0,recordingDays:today-since,seenLast7Days:0,removeUnlinked:0,removeLinked:0};
    for(const row of db.prepare("SELECT json_extract(data,'$.consoleId') AS id FROM rows WHERE kind='devices'").iterate())linked.add(row.id);
    for(const row of db.prepare("SELECT id,json_extract(data,'$.seen') AS seen FROM rows WHERE kind='consoles'").iterate()){
      const has=linked.has(row.id),absent=today-Math.max(row.seen??0,since);out.consoles++;if(has)out.linked++;
      if(row.seen!==null&&today-row.seen<7)out.seenLast7Days++;
      if(absent>(has?linkedDays:unlinkedDays))out[has?'removeLinked':'removeUnlinked']++;
    }
    return out;
  }finally{db.close();}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  if(process.argv[2]==='absent'&&process.argv.length===4)console.log(JSON.stringify(countAbsent(process.argv[3]),null,2));
  else{
  if(process.argv.length!==5||process.argv[2]!=='export')throw new Error('Usage: node store-admin.mjs export <sqlite> <private-json> | absent <sqlite>');
  exportStore(process.argv[3],process.argv[4]);
  console.log('Private relay snapshot exported.');
  }
}
