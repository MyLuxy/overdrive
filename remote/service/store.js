import {createDiagnostics,diagnosticError} from '../diagnostics.js';
export function createStore(fs,directory,diagnostics=createDiagnostics('elf.store')) {
  try{fs.mkdir(directory,{recursive:true});}catch(error){diagnostics.error('directory.failed',error);throw error;}
  const path=key=>{
    if(!/^[a-z0-9-]+$/.test(key))throw new Error('Invalid service record.');
    return directory+'/'+key+'.json';
  };
  return {
    get(key){try{return JSON.parse(fs.readFile(path(key)));}catch(error){if(diagnosticError(error)!=='missing')diagnostics.error('read.failed',error);return null;}},
    set(key,value){try{const file=path(key);fs.writeFile(file+'.tmp',JSON.stringify(value),{sync:true});fs.chmod(file+'.tmp',0o600);fs.rename(file+'.tmp',file);}catch(error){diagnostics.error('write.failed',error);throw error;}},
  };
}
// Up to 1.2.0 the journal also kept every catalogue page answered, megabytes rewritten at each command.
const cataloguePage=([,record])=>{const value=record?.result?.value;return !!value&&['games','sections','releases'].some(name=>Array.isArray(value[name]));};
export function createJournal(store,key='commands') {
  let values=(store.get(key)||[]).filter(entry=>!cataloguePage(entry));
  return {
    get:id=>values.find(v=>v[0]===id)?.[1],
    set(id,value){values=values.filter(v=>v[0]!==id);values.push([id,value]);values=values.slice(-256);store.set(key,values);},
  };
}
