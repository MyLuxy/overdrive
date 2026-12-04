import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep,basename} from 'node:path';
import {createRelay} from '../relay.mjs';
import {createRemoteServer} from '../server.mjs';
import {createDispatcher} from '../service/dispatcher.js';

const snapshot={protocol:1,version:'1.1.3',name:'PS5',drives:[{root:'/data',name:'Internal',free:123}],jobs:[]};
async function fixture(options={}) {
  let time=1000;const relay=createRelay({now:()=>time,...options});
  const call=(method,path,body={},token,extra={})=>relay.dispatch({method,path:'/api/remote/'+path,body,headers:token?{authorization:'Bearer '+token,...extra}:extra,ip:'test'});
  const console=await call('POST','consoles',{protocol:1});
  const consoleCall=(method,path,body)=>call(method,'console/'+path,body,console.token);
  await consoleCall('POST','exchange',{snapshot,results:[]});
  async function pair(name='Phone') {
    const code=await consoleCall('POST','pair',{});
    const claim=await call('POST','pair',{code:code.code,name});
    return call('POST','pair/status',claim);
  }
  return {relay,call,console,consoleCall,pair,setTime:value=>time=value};
}

test('result waits wake on delivery, time out, and recheck device access after revocation',async()=>{
  const f=await fixture(),device=await f.pair();
  const enqueue=id=>f.call('POST','device/command',{id,method:'catalog.list',args:{query:id}},device.token);
  const wait=(id,signal,waitMs=1000)=>f.relay.dispatch({method:'GET',path:'/api/remote/device/result/'+id,
    headers:{authorization:'Bearer '+device.token},ip:'test',waitMs,signal});
  await enqueue('fast-result');let returned=false;
  const result=wait('fast-result').then(value=>{returned=true;return value;});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(returned,false);
  await f.consoleCall('POST','exchange',{snapshot,results:[{id:'fast-result',ok:true,value:{games:[]}}]});
  assert.deepEqual((await result).result,{ok:true,value:{games:[]}});
  await enqueue('timeout');assert.equal((await wait('timeout',undefined,5)).result,null);
  const abort=new AbortController(),cancelled=wait('timeout',abort.signal);abort.abort();assert.equal((await cancelled).result,null);
  const pending=wait('timeout'),revoked=assert.rejects(pending,{status:401});
  await f.consoleCall('POST','revoke',{id:device.id});await revoked;
});

test('long result waits are bounded per device and remain private to that device',async()=>{
  const f=await fixture(),device=await f.pair(),other=await f.pair('Other');
  for(let i=0;i<5;i++)await f.call('POST','device/command',{id:'bounded-'+i,method:'catalog.home',args:{}},device.token);
  const abort=new AbortController();
  const waits=Array.from({length:4},(_,i)=>f.relay.dispatch({method:'GET',path:'/api/remote/device/result/bounded-'+i,
    headers:{authorization:'Bearer '+device.token},ip:'test',waitMs:1000,signal:abort.signal}));
  const capped=await f.relay.dispatch({method:'GET',path:'/api/remote/device/result/bounded-4',headers:{authorization:'Bearer '+device.token},ip:'test',waitMs:1000});
  assert.equal(capped.result,null);
  await assert.rejects(f.call('GET','device/result/bounded-0',{},other.token),{status:404});
  abort.abort();await Promise.all(waits);
});
test('a valid code pairs immediately without console approval; code and final grant are single use',async()=>{
  const f=await fixture();
  const code=await f.consoleCall('POST','pair',{});
  const claim=await f.call('POST','pair',{code:code.code});
  await assert.rejects(f.call('POST','pair',{code:code.code}),{status:404});
  const device=await f.call('POST','pair/status',claim);assert.equal(device.state,'paired');
  const pending=await f.consoleCall('POST','exchange',{snapshot,results:[]});
  assert.deepEqual(pending.pairing,[]);
  assert.equal(pending.pairingResult.code,code.code);
  assert.equal(pending.pairingResult.id,device.id);
  await assert.rejects(f.call('POST','pair/status',claim),{status:404});
  assert.equal((await f.call('GET','device/state',{},device.token)).online,true);
});

test('automatic pairing keeps device limits and preserves the code when capacity is exhausted',async()=>{
  const f=await fixture();let first;
  for(let i=0;i<10;i++){const device=await f.pair('Device '+i);first??=device;}
  const code=await f.consoleCall('POST','pair',{});f.setTime(61000);
  await assert.rejects(f.call('POST','pair',{code:code.code}),{status:409});
  await f.consoleCall('POST','revoke',{id:first.id});
  const claim=await f.call('POST','pair',{code:code.code,name:'Replacement'});
  assert.equal((await f.call('POST','pair/status',claim)).state,'paired');
  assert.equal((await f.consoleCall('GET','devices')).devices.length,10);
});

test('invalid pairing codes retain the attempt limit',async()=>{
  const f=await fixture();
  for(let i=0;i<10;i++)await assert.rejects(f.call('POST','pair',{code:'INVALID'}),{status:404});
  await assert.rejects(f.call('POST','pair',{code:'INVALID'}),{status:429});
});

test('a browser can revoke only its own access while the console is offline; revocation survives restart',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'overdrive-disconnect-'));
  try{
    const file=join(dir,'relay.json'),f=await fixture({file});
    const phone=await f.pair('Phone'),laptop=await f.pair('Laptop');
    await f.call('POST','device/command',{id:'phone_job',method:'catalog.list',args:{}},phone.token);
    await f.call('POST','device/command',{id:'laptop_job',method:'catalog.list',args:{}},laptop.token);
    f.setTime(20000);
    assert.equal((await f.call('GET','device/state',{},phone.token)).online,false);
    await f.call('POST','device/disconnect',{id:laptop.id},phone.token);
    await assert.rejects(f.call('GET','device/state',{},phone.token),{status:401});
    assert.equal((await f.consoleCall('GET','devices')).devices.length,1);
    assert.equal((await f.consoleCall('GET','devices')).devices[0].id,laptop.id);
    const exchange=await f.consoleCall('POST','exchange',{snapshot,results:[]});
    assert.deepEqual(exchange.commands.map(command=>command.id),['laptop_job']);
    const restored=createRelay({file,now:()=>20000});
    await assert.rejects(restored.dispatch({method:'GET',path:'/api/remote/device/state',headers:{authorization:'Bearer '+phone.token}}),{status:401});
    assert.equal((await restored.dispatch({method:'GET',path:'/api/remote/device/state',headers:{authorization:'Bearer '+laptop.token}})).online,false);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('console auth cannot be used as device auth and revoked devices cannot read or send commands',async()=>{
  const f=await fixture(),device=await f.pair();
  await assert.rejects(f.call('GET','device/state',{},f.console.token),{status:401});
  await f.consoleCall('POST','revoke',{id:device.id});
  await assert.rejects(f.call('GET','device/state',{},device.token),{status:401});
});
test('ELF-only pairing page displays automatic connection status but cannot act as a device or console',async()=>{
  const f=await fixture();
  const code=await f.consoleCall('POST','pair',{}),grant=new URL(code.approvalUrl).hash.slice(1);
  const claim=await f.call('POST','pair',{code:code.code,name:'Phone without TV app'});
  const page=await f.call('POST','pair/console-state',{grant});assert.equal(page.code,code.code);assert.deepEqual(page.requests,[]);
  assert.equal(page.paired,true);assert.equal(page.deviceName,'Phone without TV app');
  await assert.rejects(f.call('GET','device/state',{},grant),{status:401});
  await assert.rejects(f.call('POST','console/exchange',{snapshot,results:[]},grant),{status:401});
  assert.equal((await f.call('POST','pair/status',claim)).state,'paired');
  f.setTime(400000);await assert.rejects(f.call('POST','pair/console-state',{grant}),{status:401});
});
test('snapshot allowlist strips signed URLs, passwords, paths and account credentials',async()=>{
  const f=await fixture(),device=await f.pair();
  const unsafe={...snapshot,secret:'account',jobs:[{id:'one',title:'Game',state:'downloading',url:'https://private',archivePassword:'password',release:{url:'https://signed'},artifact:{destination:'/private'},written:5,total:10}]};
  await f.consoleCall('POST','exchange',{snapshot:unsafe,results:[]});
  const data=JSON.stringify(await f.call('GET','device/state',{},device.token));
  for(const secret of ['private','signed','password','account','destination'])assert.ok(!data.includes(secret),secret);
});
test('commands survive restart, are scoped to one device and duplicate submission is idempotent',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'overdrive-relay-'));
  try{
    const file=join(dir,'relay.json'),f=await fixture({file}),device=await f.pair();
    const task={id:'request_1',method:'catalog.list',args:{query:'Game'}};
    await f.call('POST','device/command',task,device.token);
    await f.call('POST','device/command',task,device.token);
    let reply=await f.consoleCall('POST','exchange',{snapshot,results:[]});assert.equal(reply.commands.length,1);
    const restored=createRelay({file,now:()=>1000});
    reply=await restored.dispatch({method:'POST',path:'/api/remote/console/exchange',headers:{authorization:'Bearer '+f.console.token},body:{snapshot,results:[{id:'request_1',ok:true,value:{games:[]}}]}});
    assert.equal(reply.commands.length,0);
    const result=await restored.dispatch({method:'GET',path:'/api/remote/device/result/request_1',headers:{authorization:'Bearer '+device.token}});
    assert.deepEqual(result.result,{ok:true,value:{games:[]}});
    const other=await f.pair('PC');
    await assert.rejects(f.call('GET','device/result/request_1',{},other.token),{status:404});
  }finally{assert.ok(resolve(dir).startsWith(resolve(tmpdir())+sep)&&basename(dir).startsWith('overdrive-relay-'));rmSync(dir,{recursive:true,force:true});}
});
test('expired codes, forbidden origins, unknown commands and offline console writes fail closed',async()=>{
  const f=await fixture(),device=await f.pair();
  await assert.rejects(f.call('GET','device/state',{},device.token,{origin:'https://other.invalid'}),{status:403});
  await assert.rejects(f.call('POST','device/command',{id:'x',method:'files.delete',args:{}},device.token));
  const code=await f.consoleCall('POST','pair',{});f.setTime(400000);
  await assert.rejects(f.call('POST','pair',{code:code.code}),{status:404});
  await assert.rejects(f.call('POST','device/command',{id:'x',method:'catalog.list',args:{}},device.token),{status:409});
});
test('dispatcher uses the existing queue, validates sources/drives and journals before mutations',async()=>{
  let enqueues=0;const entries=new Map();const game={id:'G',title:'Game',platform:'ps5',releases:[{id:'R',url:'https://private',archivePassword:'secret',provider:'vikingfile',format:'7z'}]};
  const queue={snapshot:()=>[],enqueue:()=>{enqueues++;return 'G/R';}};
  const dispatcher=createDispatcher({queue,listGames:()=>[game],getGame:id=>id==='G'?game:null,storageRoots:()=>['/data'],freeBytes:()=>10,driveName:()=> 'Internal',version:'1.1.3',journal:{get:id=>entries.get(id),set:(id,value)=>entries.set(id,value)}});
  const task={id:'once',method:'downloads.enqueue',args:{gameId:'G',releaseId:'R',root:'/data'}};
  assert.equal((await dispatcher.dispatch(task)).ok,true);await dispatcher.dispatch(task);assert.equal(enqueues,1);
  assert.equal((await dispatcher.dispatch({...task,id:'bad',args:{...task.args,root:'/etc'}})).ok,false);
  const detail=await dispatcher.dispatch({id:'detail',method:'catalog.game',args:{id:'G'}});
  assert.ok(!JSON.stringify(detail).includes('private'));assert.ok(!JSON.stringify(detail).includes('secret'));
  entries.set('interrupted',{state:'started'});assert.equal((await dispatcher.dispatch({...task,id:'interrupted'})).ok,false);assert.equal(enqueues,1);
});
test('HTTP handler requires JSON and returns no-store security headers',async()=>{
  const server=createRemoteServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{
    const base='http://127.0.0.1:'+server.address().port;
    let response=await fetch(base+'/api/remote/consoles',{method:'POST',body:'{}'});assert.equal(response.status,415);
    response=await fetch(base+'/api/remote/consoles',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"protocol":1}'});
    assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
    assert.match((await response.json()).token,/^[A-Za-z0-9_-]{43}$/);
    response=await fetch(base+'/connect');assert.equal(response.status,200);assert.ok((await response.text()).includes('pair-form'));
  }finally{await new Promise(r=>server.close(r));}
});
