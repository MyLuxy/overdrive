// Lookups and pending work are scoped to a console, never scanned globally.
export function createCommandIndex(initial=[]){
  const all=new Map(),consoles=new Map(),leaders=new Map(),followers=new Map();
  const key=(consoleId,id)=>consoleId+':'+id;
  const readKey=item=>key(item.consoleId,JSON.stringify(item.command));
  function add(item){
    all.set(key(item.consoleId,item.id),item);
    if(!consoles.has(item.consoleId))consoles.set(item.consoleId,new Map());
    consoles.get(item.consoleId).set(item.id,item);
    if(item.leaderId){const id=key(item.consoleId,item.leaderId);if(!followers.has(id))followers.set(id,new Set());followers.get(id).add(item);}
    else if(!item.result&&item.command.method.startsWith('catalog.'))leaders.set(readKey(item),item);
  }
  function remove(item){
    if(all.get(key(item.consoleId,item.id))!==item)return;
    all.delete(key(item.consoleId,item.id));const group=consoles.get(item.consoleId);group?.delete(item.id);if(!group?.size)consoles.delete(item.consoleId);
    if(leaders.get(readKey(item))===item)leaders.delete(readKey(item));
    if(item.leaderId)followers.get(key(item.consoleId,item.leaderId))?.delete(item);
    const children=followers.get(key(item.consoleId,item.id));followers.delete(key(item.consoleId,item.id));
    if(children)for(const child of children){delete child.leaderId;if(!child.result)leaders.set(readKey(child),child);}
  }
  function complete(item,result){
    item.result=result;if(leaders.get(readKey(item))===item)leaders.delete(readKey(item));
    const children=followers.get(key(item.consoleId,item.id));
    if(children)for(const child of children){child.result=result;delete child.leaderId;}
    followers.delete(key(item.consoleId,item.id));
    return [item,...(children||[])];
  }
  for(const item of initial)add(item);
  return {add,remove,complete,values:()=>all.values(),size:()=>all.size,
    get:(consoleId,id)=>all.get(key(consoleId,id)),
    group:consoleId=>consoles.get(consoleId)?.values()||[],
    leader:(consoleId,command)=>leaders.get(key(consoleId,JSON.stringify(command)))};
}
