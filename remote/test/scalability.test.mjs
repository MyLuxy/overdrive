import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createRelay} from '../relay.mjs';
import {openRelayStore} from '../sqlite-store.mjs';
import {createReadCache} from '../read-cache.mjs';
import {exportStore} from '../store-admin.mjs';

const quiet={emit(){},error(){}};
const snapshot={protocol:1,version:'1.1.4',drives:[],jobs:[]};
async function setup(options={}){
  let time=1000;const relay=createRelay({now:()=>time,diagnostics:quiet,...options});
  let ip=0;
  const call=(path,body,token,extra={})=>relay.dispatch({method:body===undefined?'GET':'POST',path:'/api/remote/'+path,
    body:body||{},headers:token?{authorization:'Bearer '+token}:{},ip:String(++ip),...extra});
  const console=await call('consoles',{protocol:1});
  const exchange=(results=[],extra={})=>call('console/exchange',{snapshot,results},console.token,extra);
  await exchange();
  async function pair(){const code=await call('console/pair',{},console.token);const claim=await call('pair',{code:code.code});return call('pair/status',claim);}
  const device=await pair();
  await exchange(); // The console learns of the new phone; from here on it waits.
  const enqueue=(id,method='catalog.home',args={})=>call('device/command',{id,method,args},device.token);
  return {relay,call,console,device,exchange,pair,enqueue,setTime:value=>time=value};
}

test('SQLite imports JSON once, leaves the original intact and writes only changed rows',()=>{
  const dir=mkdtempSync(join(tmpdir(),'relay-sqlite-'));
  try{
    const file=join(dir,'relay.sqlite'),legacyFile=join(dir,'relay.json');
    const original=JSON.stringify({consoles:[{id:'one',hash:'test'}],devices:[],commands:[]});writeFileSync(legacyFile,original);
    let store=openRelayStore(file,{legacyFile});assert.equal(store.state.consoles.length,1);
    const inspector=new DatabaseSync(file);const before=inspector.prepare('PRAGMA data_version').get().data_version;
    store.save(store.state);assert.equal(inspector.prepare('PRAGMA data_version').get().data_version,before);
    store.state.devices.push({id:'two',consoleId:'one'});store.save(store.state);
    assert.ok(inspector.prepare('PRAGMA data_version').get().data_version>before);
    assert.equal(readFileSync(legacyFile,'utf8'),original);store.close();
    writeFileSync(legacyFile,'invalid');store=openRelayStore(file,{legacyFile});assert.equal(store.state.devices.length,1);
    store.close();inspector.close();
    const exported=join(dir,'rollback.json');exportStore(file,exported);
    const rollback=JSON.parse(readFileSync(exported,'utf8'));assert.equal(rollback.devices[0].id,'two');
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('mutation acknowledgements survive SQLite restart; large read results do not reach disk',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'relay-durable-'));
  let relay;
  try{
    const file=join(dir,'relay.sqlite'),f=await setup({sqliteFile:file});relay=f.relay;
    await f.enqueue('read');await f.enqueue('write','downloads.pause',{id:'job'});
    await f.exchange([{id:'read',ok:true,value:{payload:'private-catalogue-payload'}},{id:'write',ok:true,value:{ok:true}}]);
    const inspector=new DatabaseSync(file);
    const rows=inspector.prepare("SELECT data FROM rows WHERE kind='commands'").all().map(row=>JSON.parse(row.data));
    assert.equal(rows.find(row=>row.id==='read'),undefined);assert.equal(rows.find(row=>row.id==='write').result.ok,true);
    inspector.close();relay.close();relay=createRelay({sqliteFile:file,now:()=>1000,diagnostics:quiet});
    const send=(path,body)=>relay.dispatch({method:body?'POST':'GET',path:'/api/remote/'+path,body:body||{},headers:{authorization:'Bearer '+f.device.token}});
    assert.equal((await send('device/command',{id:'write',method:'downloads.pause',args:{id:'job'}})).result.ok,true);
    await assert.rejects(send('device/command',{id:'write',method:'downloads.cancel',args:{id:'job'}}),{status:409});
    await assert.rejects(send('device/result/read'),{status:404});
  }finally{relay?.close();rmSync(dir,{recursive:true,force:true});}
});

test('SQLite retains the same command ID independently for two consoles across restart',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'relay-scope-'));let relay;
  try{
    const file=join(dir,'relay.sqlite'),f=await setup({sqliteFile:file});relay=f.relay;
    const second=await f.call('consoles',{protocol:1});await f.call('console/exchange',{snapshot,results:[]},second.token);
    const code=await f.call('console/pair',{},second.token),claim=await f.call('pair',{code:code.code}),other=await f.call('pair/status',claim);
    await f.enqueue('shared-id','downloads.pause',{id:'first'});
    await f.call('device/command',{id:'shared-id',method:'downloads.pause',args:{id:'second'}},other.token);
    await f.exchange([{id:'shared-id',ok:true,value:{console:'first'}}]);
    await f.call('console/exchange',{snapshot,results:[{id:'shared-id',ok:true,value:{console:'second'}}]},second.token);
    relay.close();relay=createRelay({sqliteFile:file,now:()=>1000,diagnostics:quiet});
    for(const [device,value]of [[f.device,'first'],[other,'second']]){
      const result=await relay.dispatch({method:'GET',path:'/api/remote/device/result/shared-id',headers:{authorization:'Bearer '+device.token}});
      assert.equal(result.result.value.console,value);
    }
  }finally{relay?.close();rmSync(dir,{recursive:true,force:true});}
});

test('identical reads coalesce and cache per console; mutations invalidate without being cached',async()=>{
  const f=await setup(),other=await f.pair();
  await f.enqueue('one');await f.call('device/command',{id:'two',method:'catalog.home',args:{}},other.token);
  assert.equal((await f.exchange()).commands.length,1);
  await f.exchange([{id:'one',ok:true,value:{games:['one']}}]);
  assert.deepEqual((await f.call('device/result/two',undefined,other.token)).result.value,{games:['one']});
  assert.equal((await f.enqueue('three')).result.ok,true);assert.equal((await f.exchange()).commands.length,0);
  const second=await setup();assert.equal((await second.enqueue('separate-console')).result,null);
  await f.enqueue('pause','downloads.pause',{id:'job'});assert.equal((await f.enqueue('four')).result,null);
  const commands=(await f.exchange()).commands;assert.ok(commands.some(item=>item.id==='pause'));assert.ok(commands.some(item=>item.id==='four'));
  await f.call('console/revoke',{id:f.device.id},f.console.token);
  // Revoking a leader's device cannot orphan another device's pending read.
  assert.ok((await f.exchange()).commands.every(item=>item.id!=='pause'));
});

test('revoking a pending read leader promotes the remaining authenticated reader',async()=>{
  const f=await setup(),other=await f.pair();await f.enqueue('leader');
  await f.call('device/command',{id:'follower',method:'catalog.home',args:{}},other.token);
  await f.call('console/revoke',{id:f.device.id},f.console.token);
  assert.deepEqual((await f.exchange()).commands.map(item=>item.id),['follower']);
});

test('one relay never shares cached reads or coalesces requests between consoles',async()=>{
  const f=await setup();await f.enqueue('private');await f.exchange([{id:'private',ok:true,value:{games:['console-A']}}]);
  const second=await f.call('consoles',{protocol:1});
  await f.call('console/exchange',{snapshot,results:[]},second.token);
  const code=await f.call('console/pair',{},second.token),claim=await f.call('pair',{code:code.code}),device=await f.call('pair/status',claim);
  const response=await f.call('device/command',{id:'private',method:'catalog.home',args:{}},device.token);
  assert.equal(response.result,null);
  assert.equal((await f.call('console/exchange',{snapshot,results:[]},second.token)).commands.length,1);
  await assert.rejects(f.call('device/result/private',undefined,(await f.pair()).token),{status:404});
});

test('cache TTL, byte bounds, entry bounds, version and console isolation',()=>{
  let time=0;const cache=createReadCache({now:()=>time,maxBytes:150,maxEntries:2,ttl:10});
  const command={method:'catalog.home',args:{}},result={ok:true,value:'small'};
  cache.set('a','1',command,result);assert.equal(cache.get('b','1',command),undefined);assert.equal(cache.get('a','2',command),undefined);
  assert.equal(cache.get('a','1',command),result);time=11;assert.equal(cache.get('a','1',command),undefined);
  for(let i=0;i<5;i++)cache.set(String(i),'1',command,result);
  assert.ok(cache.stats().entries<=2);assert.ok(cache.stats().bytes<=150);
  cache.set('large','1',command,{ok:true,value:'x'.repeat(300)});assert.equal(cache.get('large','1',command),undefined);
  cache.set('a','1',{method:'downloads.pause',args:{}},result);assert.equal(cache.stats().entries,2);
});

test('state long waits wake only on changed snapshots, abort cleanly and recheck revocation',async()=>{
  const f=await setup();const initial=await f.call('device/state',undefined,f.device.token);
  let finished=false;const waiting=f.call('device/state',undefined,f.device.token,{since:initial.revision,waitMs:1000}).then(result=>{finished=true;return result;});
  await f.exchange();await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false);
  await f.call('console/exchange',{snapshot:{...snapshot,jobs:[{id:'job',state:'downloading',written:12}]},results:[]},f.console.token);
  assert.equal((await waiting).snapshot.jobs[0].written,12);
  const state=await f.call('device/state',undefined,f.device.token),abort=new AbortController();
  const cancelled=f.call('device/state',undefined,f.device.token,{since:state.revision,waitMs:1000,signal:abort.signal});abort.abort();await cancelled;
  assert.equal(f.relay.stats().waiters,0);
  const revoked=assert.rejects(f.call('device/state',undefined,f.device.token,{since:state.revision,waitMs:1000}),{status:401});
  await f.call('console/revoke',{id:f.device.id},f.console.token);await revoked;assert.equal(f.relay.stats().waiters,0);
});

test('idle console exchange wakes immediately for new commands; legacy exchange stays immediate',async()=>{
  const f=await setup();let finished=false;
  const waiting=f.exchange([],{waitMs:1000}).then(result=>{finished=true;return result;});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false);
  await f.enqueue('wake');assert.equal((await waiting).commands[0].id,'wake');
  await f.exchange([{id:'wake',ok:true,value:{games:[]}}]);
  assert.equal((await f.exchange()).commands.length,0);
  const controller=new AbortController(),cancelled=f.exchange([],{waitMs:1000,signal:controller.signal});controller.abort();await cancelled;
  assert.equal(f.relay.stats().waiters,0);
});

test('cached reads do not wake an idle console; uncached work still wakes it immediately',async()=>{
  const f=await setup();await f.enqueue('first');await f.exchange([{id:'first',ok:true,value:{games:[]}}]);
  let finished=false;const idle=f.exchange([],{waitMs:1000}).then(value=>{finished=true;return value;});
  assert.equal((await f.enqueue('cached')).result.ok,true);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false);
  await f.enqueue('new','catalog.game',{id:'new-game'});assert.equal((await idle).commands[0].id,'new');
});

test('aborting a console wait does not extend its last confirmed heartbeat',async()=>{
  const f=await setup(),controller=new AbortController();const idle=f.exchange([],{waitMs:1000,signal:controller.signal});
  f.setTime(10000);controller.abort();await idle;f.setTime(17000);
  assert.equal((await f.call('device/state',undefined,f.device.token)).online,false);
});
