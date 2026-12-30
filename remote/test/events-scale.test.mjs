import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRelay} from '../relay.mjs';
import {createRemoteServer} from '../server.mjs';
import {catalogueRow,catalogueListing,catalogueDigest} from '../catalogue-manifest.js';
import {createSharedCatalogue} from '../shared-catalogue.mjs';
import {snapshotDelta,applySnapshotDelta} from '../state-delta.js';
import WebSocket from 'ws';
import {HERO_POOL,cataloguePage,catalogueHome} from '../catalogue.js';
import {createDisconnectSignal} from '../disconnect.mjs';
const quiet={emit(){},error(){}},snapshot={protocol:1,version:'test',jobs:[],drives:[]};
test('disconnect cancellation is immediate and idempotent and removes completed wait listeners',()=>{
  const {signal,cancel}=createDisconnectSignal();let called=0;const listener=()=>called++,removed=()=>called+=100;
  signal.addEventListener('abort',listener);signal.addEventListener('abort',removed);signal.removeEventListener('abort',removed);
  assert.equal(signal.aborted,false);cancel();cancel();assert.equal(signal.aborted,true);assert.equal(called,1);
});
async function setup(options={}){
  const relay=createRelay({diagnostics:quiet,...options});let i=0;
  const call=(path,body,token)=>relay.dispatch({method:body===undefined?'GET':'POST',path:'/api/remote/'+path,body:body||{},headers:token?{authorization:'Bearer '+token}:{},ip:String(++i)});
  const console=await call('consoles',{protocol:1});
  const exchange=body=>call('console/exchange',{snapshot,results:[],...body},console.token);await exchange();
  const pair=async()=>{const code=await call('console/pair',{},console.token);return call('pair/status',await call('pair',{code:code.code}));};
  return {relay,call,console,exchange,pair,device:await pair()};
}
test('portable manifest hash matches Node SHA-256 including Unicode and padded blocks',()=>{
  for(const text of ['','abc','x'.repeat(55),'x'.repeat(64),'x'.repeat(100000),'gioco 🎮 日本語'])assert.equal(catalogueDigest(text),createHash('sha256').update(text).digest('hex'));
});
test('manifest publication reads only featured summaries and never loads release/detail pages for every game',()=>{
  let summaries=0;const prototype={get shortDescription(){summaries++;return 'Summary '+this.id;},get releases(){throw new Error('Release pages must remain lazy.');}};
  const games=Array.from({length:4000},(_,i)=>Object.assign(Object.create(prototype),{id:'g'+i,title:'Game '+i,platform:'ps5',genres:['Action'],providers:['synthetic'],recommendations:i,art:{cover:'https://example.test/cover',hero:'https://example.test/hero'}}));
  const rows=catalogueListing(games,()=>['pkg']);assert.equal(summaries,HERO_POOL);assert.equal(rows.length,4000);
  assert.deepEqual(catalogueHome(rows,()=>0.5),catalogueHome(games,()=>0.5));assert.equal(summaries,HERO_POOL+5);
});
test('public catalogue requires canonical bytes and hash, shares listings, excludes private source details',()=>{
  const store=createSharedCatalogue(),rows=[catalogueRow({id:'game',title:'Game',platform:'ps5',genres:['Action'],providers:['vikingfile'],recommendations:5,releases:[{url:'https://private',archivePassword:'secret'}]},['pkg'])];
  const revision=catalogueDigest(JSON.stringify(rows));
  assert.equal(store.upload('a',{revision,total:1}).offset,0);
  assert.equal(store.upload('b',{revision,total:1}).retryMs,5000);
  assert.throws(()=>store.upload('a',{revision,total:1,offset:0,rows:[{...rows[0],password:'secret'}]}),{status:400});
  assert.equal(store.upload('a',{revision,total:1,offset:0,rows}).ready,true);
  assert.equal(store.upload('b',{revision,total:1}).ready,true);
  const page=store.read(revision,{method:'catalog.list',args:{platform:'all',query:'',offset:0,format:'pkg'}});
  assert.equal(page.value.games[0].id,'game');assert.ok(!JSON.stringify(page).includes('secret'));assert.equal(store.read(revision,{method:'catalog.game',args:{id:'game'}}),undefined);
  assert.throws(()=>createSharedCatalogue().upload('x',{revision:'0'.repeat(64),total:1,offset:0,rows}),{status:400});
});
test('indexed shared search preserves console sorting, filters, pagination and Unicode matching',()=>{
  const rows=Array.from({length:80},(_,i)=>catalogueRow({id:'g'+i,title:i%2?'Café '+i:'Game '+i,platform:i%3?'ps5':'ps4',genres:i%2?['Action']:['Indie'],recommendations:i%7,sizeGb:80-i,metacritic:i,added:'2026-01-'+String(i%28+1).padStart(2,'0')},i%2?['pkg']:['7z']));
  const revision=catalogueDigest(JSON.stringify(rows)),store=createSharedCatalogue();store.upload('one',{revision,total:rows.length,offset:0,rows});
  for(const sort of ['newest','title','rating','popular','size'])for(const query of ['','cafe','g4'])for(const offset of [0,20]){
    const args={sort,query,offset,platform:'all',genre:'all',format:'all'};
    assert.deepEqual(store.read(revision,{method:'catalog.list',args}).value,cataloguePage(rows,args));
  }
  const args={sort:'title',query:'',offset:0,platform:'ps5',genre:'Action',format:'pkg'};
  assert.deepEqual(store.read(revision,{method:'catalog.list',args}).value,cataloguePage(rows,args));
});
test('state deltas preserve reordered jobs, removal, optional file metadata and progress without repeating art',()=>{
  const before={...snapshot,jobs:[{id:'one',cover:'https://example.test/a.jpg',written:0},{id:'remove',state:'done'}]};
  const after={...before,drives:[{root:'/data',free:4}],jobs:[{id:'new',written:0},{...before.jobs[0],written:99,capturedFile:{name:'a.pkg',bytes:100}}]};
  const delta=snapshotDelta(before,after);assert.deepEqual(applySnapshotDelta(before,delta),after);
  assert.equal(delta.jobs.upsert.find(job=>job.id==='one').cover,undefined);
});
test('authenticated events deliver state and own results, then close immediately on revocation',async()=>{
  const f=await setup(),other=await f.pair(),events=[],controller=new AbortController();
  try{
    await f.relay.subscribe({headers:{authorization:'Bearer '+f.device.token},ip:'events',signal:controller.signal,send:(type,value)=>events.push({type,value})});
    assert.equal(f.relay.stats().subscribers,1);assert.equal(events[0].type,'state');
    await f.call('device/command',{id:'own',method:'catalog.home',args:{}},f.device.token);
    await f.call('device/command',{id:'other',method:'catalog.list',args:{}},other.token);
    await f.exchange({snapshot:{...snapshot,jobs:[{id:'job',written:42}]},results:[{id:'own',ok:true,value:1},{id:'other',ok:true,value:2}]});
    assert.equal(events.filter(event=>event.type==='result').length,1);assert.equal(events.find(event=>event.type==='result').value.id,'own');
    assert.ok(events.some(event=>event.type==='state'&&event.value.patch));
    await f.call('console/revoke',{id:f.device.id},f.console.token);assert.equal(events.at(-1).type,'revoked');assert.equal(f.relay.stats().subscribers,0);
  }finally{controller.abort();await f.relay.close();}
});
test('console snapshot patches require the acknowledged base and recover with a full snapshot',async()=>{
  const f=await setup();try{
    const first=await f.exchange();
    const next={...snapshot,jobs:[{id:'one',written:10}]};
    await f.exchange({snapshot:undefined,delta:{base:first.snapshotRevision,patch:snapshotDelta(snapshot,next)}});
    assert.equal((await f.call('device/state',undefined,f.device.token)).snapshot.jobs[0].written,10);
    await assert.rejects(f.exchange({snapshot:undefined,delta:{base:'stale',patch:snapshotDelta(snapshot,next)}}),{status:409});
    await f.exchange({snapshot});assert.equal((await f.call('device/state',undefined,f.device.token)).snapshot.jobs.length,0);
  }finally{await f.relay.close();}
});
test('worker persistence commits mutations before console delivery; another console cannot revoke the device',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'relay-async-'));const f=await setup({sqliteFile:join(dir,'relay.sqlite'),asyncWrites:true});
  try{
    const queued=f.call('device/command',{id:'durable',method:'downloads.pause',args:{id:'job'}},f.device.token);
    assert.ok(f.relay.stats().storage.pendingWrites>0);
    assert.equal((await f.exchange()).commands.length,0);await queued;
    assert.equal((await f.exchange()).commands[0].id,'durable');
    const outsider=await f.call('consoles',{protocol:1});await f.call('console/revoke',{id:f.device.id},outsider.token);
    assert.equal((await f.call('device/state',undefined,f.device.token)).online,true);
    assert.equal((await f.call('device/command',{id:'read',method:'catalog.home',args:{}},f.device.token)).result,null);
  }finally{await f.relay.close();rmSync(dir,{recursive:true,force:true});}
});
test('one-use pairing remains single use while asynchronous persistence is in flight',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'relay-pair-race-'));const f=await setup({sqliteFile:join(dir,'relay.sqlite'),asyncWrites:true});
  try{
    const code=await f.call('console/pair',{},f.console.token);
    const results=await Promise.allSettled([f.call('pair',{code:code.code}),f.call('pair',{code:code.code})]);
    assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
    assert.equal(results.find(result=>result.status==='rejected').reason.status,404);
  }finally{await f.relay.close();rmSync(dir,{recursive:true,force:true});}
});
test('HTTP event stream uses header authentication and disables proxy buffering',async()=>{
  const server=createRemoteServer({diagnostics:quiet,httpDiagnostics:quiet});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const call=async(path,body,token)=>{const response=await fetch(origin+'/api/remote/'+path,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});assert.equal(response.status,200);return response.json();};
  const abort=new AbortController();
  try{
    const console=await call('consoles',{protocol:1});await call('console/exchange',{snapshot,results:[]},console.token);
    const code=await call('console/pair',{},console.token),device=await call('pair/status',await call('pair',{code:code.code}));
    const response=await fetch(origin+'/api/remote/device/events',{headers:{authorization:'Bearer '+device.token},signal:abort.signal});
    assert.equal(response.status,200);assert.equal(response.headers.get('x-accel-buffering'),'no');assert.match(response.headers.get('content-type'),/text\/event-stream/);
    const reader=response.body.getReader(),first=await reader.read();assert.match(new TextDecoder().decode(first.value),/event: state/);await reader.cancel();
  }finally{abort.abort();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await server.relayClosed;}
});

test('WebSocket authenticates through a header subprotocol, never echoes the token, rejects foreign origins',async()=>{
  const server=createRemoteServer({diagnostics:quiet,httpDiagnostics:quiet});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const call=async(path,body,token)=>{const response=await fetch(origin+'/api/remote/'+path,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});return response.json();};
  let socket;
  try{
    const console=await call('consoles',{protocol:1});await call('console/exchange',{snapshot,results:[]},console.token);
    const code=await call('console/pair',{},console.token),device=await call('pair/status',await call('pair',{code:code.code}));
    socket=new WebSocket(origin.replace('http:','ws:')+'/api/remote/device/socket',['overdrive-v1',device.token],{origin:'https://overdriveps5.dev',perMessageDeflate:false});
    const first=await new Promise((resolve,reject)=>{socket.once('message',value=>resolve(JSON.parse(value.toString())));socket.once('error',reject);});
    assert.equal(socket.protocol,'overdrive-v1');assert.equal(first.event,'state');assert.ok(!JSON.stringify(first).includes(device.token));
    const rejected=new WebSocket(origin.replace('http:','ws:')+'/api/remote/device/socket',['overdrive-v1',device.token],{origin:'https://other.invalid'});
    await new Promise(resolve=>{rejected.once('error',resolve);});
    const revoked=new Promise(resolve=>socket.once('message',value=>resolve(JSON.parse(value.toString()))));
    await call('console/revoke',{id:device.id},console.token);assert.equal((await revoked).event,'revoked');
  }finally{socket?.terminate();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await server.relayClosed;}
});
