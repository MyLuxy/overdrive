// Only sanitized, read-only catalogue DTOs are cached. Never cache queue actions.
export function createReadCache({now=Date.now,maxBytes=8*1024*1024,maxEntries=1024,ttl=30000}={}){
  const entries=new Map();let bytes=0;
  const drop=key=>{const entry=entries.get(key);if(entry){bytes-=entry.bytes;entries.delete(key);}};
  const key=(consoleId,version,command)=>JSON.stringify([consoleId,version,command]);
  return {
    get(consoleId,version,command){
      if(!command.method.startsWith('catalog.'))return;
      const id=key(consoleId,version,command),entry=entries.get(id);
      if(!entry)return;if(entry.expires<=now()){drop(id);return;}
      entries.delete(id);entries.set(id,entry);return entry.result;
    },
    set(consoleId,version,command,result){
      if(!command.method.startsWith('catalog.')||result?.ok!==true)return;
      const id=key(consoleId,version,command),size=Buffer.byteLength(JSON.stringify(result));drop(id);
      if(size>maxBytes)return;
      entries.set(id,{consoleId,result,bytes:size,expires:now()+ttl});bytes+=size;
      while(bytes>maxBytes||entries.size>maxEntries)drop(entries.keys().next().value);
    },
    invalidate(consoleId){for(const [id,entry]of entries)if(entry.consoleId===consoleId)drop(id);},
    stats:()=>({entries:entries.size,bytes})
  };
}
