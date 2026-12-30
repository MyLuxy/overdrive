import test from 'node:test';
import assert from 'node:assert/strict';
import {command,publicSnapshot} from '../protocol.js';
import {createDispatcher} from '../service/dispatcher.js';
function fixture(){
 const game={id:'GAME',title:'Game',platform:'ps5',releases:[{id:'release'}]},jobs=[{id:'done',gameId:game.id,title:game.title,state:'installed'}],calls=[],journal=new Map();let blocked=false,fail=false;
 const queue={snapshot:()=>jobs,remove(id){calls.push('remove');if(fail)throw Error('Disk failure');if(!blocked)jobs.splice(jobs.findIndex(j=>j.id===id),1);},cancel(){calls.push('cancel');},enqueue(game){jobs.push({id:'new',gameId:game.id,state:'queued'});return 'new';}};
 const dispatcher=createDispatcher({queue,listGames:()=>[game],getGame:()=>game,storageRoots:()=>['/data'],freeBytes:()=>1000,driveName:()=>'',journal,diagnostics:{emit(){},error(){}}});
 let serial=0;return {jobs,calls,dispatcher,block(value){blocked=value;},fail(value){fail=value;},send(method,args,id=String(++serial)){return dispatcher.dispatch({id,method,args});}};
}
test('removing a completed entry updates the console snapshot and permits re-downloading; replay cannot remove a new task',async()=>{
 const f=fixture();assert.deepEqual(f.dispatcher.snapshot().capabilities,['downloads.remove']);
 assert.deepEqual(command({method:'downloads.remove',args:{id:'done'}}).args,{id:'done'});
 const result=await f.send('downloads.remove',{id:'done'},'remove-once');assert.equal(result.ok,true);assert.equal(result.value.removed,'done');assert.deepEqual(f.calls,['remove']);assert.deepEqual(f.dispatcher.snapshot().jobs,[]);
 assert.equal((await f.send('downloads.enqueue',{gameId:'GAME',releaseId:'release',root:'/data'})).ok,true);assert.equal(f.jobs[0].state,'queued');
 await f.send('downloads.remove',{id:'done'},'remove-once');assert.deepEqual(f.calls,['remove']);assert.equal(f.jobs.length,1);
 assert.equal((await f.send('downloads.remove',{id:'missing'})).ok,true);
});
test('active entries, persistence errors and declined queue removals cannot be reported as removed',async()=>{
 const f=fixture();for(const state of ['resolving','queued','downloading','extracting','installing','awaiting-browser','paused']){f.jobs[0].state=state;assert.equal((await f.send('downloads.remove',{id:'done'})).ok,false);}assert.deepEqual(f.calls,[]);
 f.jobs[0].state='installed';f.fail(true);assert.equal((await f.send('downloads.remove',{id:'done'})).ok,false);assert.equal(f.jobs.length,1);
 f.fail(false);f.block(true);assert.equal((await f.send('downloads.remove',{id:'done'})).ok,false);assert.equal(f.jobs.length,1);
});
test('capability is optional for older snapshots and cannot expose unrelated fields',()=>{
 const base={protocol:1,name:'PS5',drives:[],jobs:[]};assert.equal(publicSnapshot(base).capabilities,undefined);
 assert.deepEqual(publicSnapshot({...base,capabilities:['downloads.remove','https://private.invalid/token']}).capabilities,['downloads.remove']);
});

test('removal travels through the authenticated relay and updates every paired device',async()=>{
 const {createRelay}=await import('../relay.mjs');const relay=createRelay({origin:'https://relay.invalid',diagnostics:{emit(){},error(){}}});const f=fixture();
 const send=(method,path,body={},token)=>relay.dispatch({method,path:'/api/remote/'+path,body,headers:token?{authorization:'Bearer '+token}:{},ip:'removal-test'});
 const console=await send('POST','consoles',{protocol:1});const exchange=(body)=>send('POST','console/exchange',body,console.token);
 await exchange({snapshot:f.dispatcher.snapshot(),results:[]});const devices=[];
 for(const name of ['Phone','Tablet']){const code=await send('POST','console/pair',{},console.token);const claim=await send('POST','pair',{code:code.code,name});devices.push(await send('POST','pair/status',claim));}
 for(const device of devices)assert.equal((await send('GET','device/state',{},device.token)).snapshot.jobs.length,1);
 await send('POST','device/command',{id:'remove-done',method:'downloads.remove',args:{id:'done'}},devices[0].token);
 const pending=await exchange({snapshot:f.dispatcher.snapshot(),results:[]});assert.equal(pending.commands.length,1);
 const result=await f.dispatcher.dispatch(pending.commands[0]);assert.equal(result.ok,true);
 await exchange({snapshot:f.dispatcher.snapshot(),results:[result]});
 const confirmed=await send('GET','device/result/remove-done',{},devices[0].token);assert.equal(confirmed.result.value.removed,'done');
 for(const device of devices){const state=await send('GET','device/state',{},device.token);assert.deepEqual(state.snapshot.jobs,[]);assert.deepEqual(state.snapshot.capabilities,['downloads.remove']);}
 relay.close?.();
});
test('what a service is still getting reaches Link as its name and a percentage only',()=>{
 const job={id:'a',title:'Game',state:'resolving',preparing:{service:'TorBox',percent:42.4,url:'https://private.invalid/token'}};
 const [shown]=publicSnapshot({protocol:1,name:'PS5',drives:[],jobs:[job]}).jobs;
 assert.deepEqual(shown.preparing,{service:'TorBox',percent:42});
 assert.equal(publicSnapshot({protocol:1,name:'PS5',drives:[],jobs:[{...job,preparing:undefined}]}).jobs[0].preparing,undefined);
});
