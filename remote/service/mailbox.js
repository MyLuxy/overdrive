// Local app/service IPC stays on disk, never on a public TCP port. Both processes are
// already authorized homebrew. Atomic rename publishes a complete command or response.
import {createDiagnostics,diagnosticError} from '../diagnostics.js';
export function createMailbox(fs,directory,diagnostics=createDiagnostics('ipc')) {
  try{fs.mkdir(directory,{recursive:true});}catch(error){diagnostics.error('directory.failed',error);throw error;}
  const valid=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(id);
  const write=(name,value)=>{try{const file=directory+'/'+name;fs.writeFile(file+'.tmp',JSON.stringify(value));fs.chmod(file+'.tmp',0o600);fs.rename(file+'.tmp',file);}catch(error){diagnostics.error('write.failed',error);throw error;}};
  const read=name=>{try{return JSON.parse(fs.readFile(directory+'/'+name));}catch(error){if(diagnosticError(error)!=='missing')diagnostics.error('read.failed',error);return null;}};
  return {
    submit(id,method,args){if(!valid(id))throw new Error('Invalid command ID.');write(id+'.request',{id,method,args});diagnostics.emit('request.submitted',{commandId:id,method},method==='queue.syncInstalls'?30000:0);},
    response(id){if(!valid(id))throw new Error('Invalid command ID.');const result=read(id+'.response');if(result)fs.remove(directory+'/'+id+'.response');return result;},
    publish(value){write('status.json',value);},
    status(){return read('status.json');},
    async drain(dispatch){
      const entries=fs.readDir(directory).filter(e=>e.isFile&&e.name.endsWith('.request')).slice(0,8);
      for(const entry of entries){
        const id=entry.name.slice(0,-8);if(!valid(id))continue;
        const request=read(entry.name);
        if(!request||request.id!==id){diagnostics.emit('request.invalid',{commandId:id},30000);fs.remove(directory+'/'+entry.name);continue;}
        let response;
        const started=Date.now();
        try{response={id,ok:true,value:await dispatch(request)};}catch(error){diagnostics.error('command.failed',error,{commandId:id,method:request.method});response={id,ok:false,error:error.publicMessage||'The service could not complete this action.'};}
        write(id+'.response',response);fs.remove(directory+'/'+entry.name);
        diagnostics.emit('response.published',{commandId:id,method:request.method,ok:response.ok,durationMs:Date.now()-started},request.method==='queue.syncInstalls'?30000:0);
      }
    },
  };
}
