import {DatabaseSync} from 'node:sqlite';
import {writeFileSync,renameSync,chmodSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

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
if(process.argv[1]===fileURLToPath(import.meta.url)){
  if(process.argv.length!==5||process.argv[2]!=='export')throw new Error('Usage: node store-admin.mjs export <sqlite> <private-json>');
  exportStore(process.argv[3],process.argv[4]);
  console.log('Private relay snapshot exported.');
}
