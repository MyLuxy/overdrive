import test from 'node:test';
import assert from 'node:assert/strict';
import {localPairing} from '../service/pairing.js';
import {createBridge} from '../service/bridge.js';
import {createRelay} from '../relay.mjs';

const server=Date.UTC(2026,11,1,15);
const reply={code:'ABCD1234',expires:server+300000,url:'https://relay.invalid/connect#ABCD1234'};

const quiet={emit(){},error(){}};
async function until(check){
  for(let end=Date.now()+1500;Date.now()<end;){if(check())return;await new Promise(resolve=>setImmediate(resolve));}
  assert.fail('Bridge did not reach the expected pairing state');
}

test('code-only relay pairing updates the running service and preserves a second unused code',async()=>{
  const origin='https://relay.invalid',relay=createRelay({origin,diagnostics:quiet}),values=new Map(),calls=[];
  let wake;
  const bridge=createBridge({origin,diagnostics:quiet,store:{get:key=>values.get(key),set:(key,value)=>values.set(key,value)},
    dispatcher:{snapshot:()=>({protocol:1,version:'1.1.4',name:'PS5',drives:[],jobs:[]})},
    delay:()=>new Promise(resolve=>{wake=resolve;}),http:{request:async(url,options)=>{
      calls.push(url);
      const body=await relay.dispatch({method:options.method,path:new URL(url).pathname,
        headers:Object.fromEntries(Object.entries(options.headers).map(([key,value])=>[key.toLowerCase(),value])),
        body:options.body?JSON.parse(options.body):{}});
      return {ok:true,status:200,json:async()=>body};
    }}});
  async function cycle(){const next=wake;wake=null;next();await until(()=>wake);}
  async function connect(code,name){
    const claim=await relay.dispatch({method:'POST',path:'/api/remote/pair',body:{code:code.code,name}});
    const device=await relay.dispatch({method:'POST',path:'/api/remote/pair/status',body:claim});
    assert.equal(device.state,'paired');
    await cycle();
  }
  bridge.start();
  try{
    // The code starts the connection: before it, a console without a device keeps none.
    const first=await bridge.pair();await until(()=>wake);await connect(first,'Phone');
    assert.equal(bridge.snapshot().linked,true);assert.equal(bridge.snapshot().code,null);
    assert.deepEqual(values.get('paired-device'),{linked:true,name:'Phone'});
    const second=await bridge.pair();await cycle();
    assert.equal(bridge.snapshot().code.code,second.code,'an existing device must not consume the new code');
    await connect(second,'Laptop');
    assert.equal(bridge.snapshot().code,null);assert.equal(bridge.snapshot().deviceName,'Laptop');
    await cycle();assert.equal(bridge.snapshot().deviceName,'Laptop');
    assert.equal(calls.some(url=>url.endsWith('/console/approve')),false);
  }finally{bridge.stop();wake?.();}
});

test('pending requests from an older relay are completed without a console action',async()=>{
  const values=new Map([['relay',{token:'legacy'}]]),calls=[];let accepted=false,wake;
  const bridge=createBridge({origin:'https://relay.invalid',diagnostics:quiet,
    store:{get:key=>values.get(key),set:(key,value)=>values.set(key,value)},dispatcher:{snapshot:()=>({})},
    delay:()=>new Promise(resolve=>{wake=resolve;}),http:{request:async(url,options)=>{
      calls.push(url);let value={};
      if(url.endsWith('/pair'))value={...reply,expiresInMs:300000};
      if(url.endsWith('/exchange'))value={commands:[],pairing:accepted?[]:[{id:'legacy-request',name:'Phone'}]};
      if(url.endsWith('/approve')){assert.deepEqual(JSON.parse(options.body),{id:'legacy-request',approved:true});accepted=true;}
      if(url.endsWith('/devices'))value={devices:accepted?[{id:'phone',name:'Phone'}]:[]};
      return {ok:true,status:200,json:async()=>value};
    }}});
  await bridge.pair();bridge.start();
  try{
    await until(()=>wake);
    assert.equal(accepted,true);assert.equal(bridge.snapshot().linked,true);assert.equal(bridge.snapshot().code,null);
    assert.deepEqual(bridge.snapshot().pairing,[]);
    assert.equal(calls.filter(url=>url.endsWith('/approve')).length,1);
  }finally{bridge.stop();wake?.();}
});

test('reopening reuses a valid code; explicit renewal requests a new one; concurrent opens share one request',async()=>{
  const calls=[],values=new Map([['relay',{token:'test'}]]);
  const bridge=createBridge({origin:'https://relay.invalid',store:{get:key=>values.get(key),set:(key,value)=>values.set(key,value)},dispatcher:{},
    diagnostics:{emit(){},error(){}},http:{request:async url=>{
      calls.push(url);
      return {ok:true,status:200,json:async()=>url.endsWith('/devices')?{devices:[]}:{...reply,expiresInMs:300000}};
    }}});
  const [first,second]=await Promise.all([bridge.pair('one',{reuse:true}),bridge.pair('two',{reuse:true})]);
  assert.equal(first,second);
  assert.equal(await bridge.pair('reopen',{reuse:true}),first);
  assert.equal(calls.filter(url=>url.endsWith('/pair')).length,1);
  await bridge.pair('explicit');
  assert.equal(calls.filter(url=>url.endsWith('/pair')).length,2);
});

test('approval survives reopening and service restart; existing relay devices are recovered without generating a code',async()=>{
  const values=new Map([['relay',{token:'test'}]]),calls=[];
  const options={origin:'https://relay.invalid',store:{get:key=>values.get(key),set:(key,value)=>values.set(key,value)},dispatcher:{},
    diagnostics:{emit(){},error(){}},http:{request:async url=>{
      calls.push(url);return {ok:true,status:200,json:async()=>url.endsWith('/devices')?{devices:[{name:'Phone'}]}:{ok:true}};
    }}};
  const bridge=createBridge(options);
  assert.equal(await bridge.pair('existing',{reuse:true}),null);
  assert.equal(bridge.snapshot().linked,true);
  await bridge.approve('claim',true);
  assert.equal(bridge.snapshot().code,null);
  const restarted=createBridge(options);
  assert.equal(await restarted.pair('reopen',{reuse:true}),null);
  assert.equal(restarted.snapshot().linked,true);
  assert.equal(calls.filter(url=>url.endsWith('/pair')).length,0);
});

test('existing relay Date header gives a usable code and QR with console clock ahead or behind',async()=>{
  for(const skew of [10*60000,-10*60000,365*86400000]){
    let clock=server+skew;
    const bridge=createBridge({origin:'https://relay.invalid',now:()=>clock,
      store:{get:()=>({token:'test'}),set(){}},dispatcher:{},
      diagnostics:{emit(){},error(){}},http:{request:async()=>{
        clock+=250;
        return {ok:true,status:200,headers:{date:new Date(server).toUTCString()},json:async()=>reply};
      }}});
    const code=await bridge.pair();
    assert.equal(code.expires-clock,299750);
    assert.equal(code.url,reply.url);
    assert.ok(Math.ceil((code.expires-clock)/1000)>0,'UI can display QR/code');
    clock+=1000;
    assert.ok(clock<code.expires,'UI does not immediately renew');
  }
});

test('explicit duration ignores absolute clocks, subtracts request time and caps the lifetime',()=>{
  assert.equal(localPairing({...reply,expiresInMs:300000},{},1000,1500).expires,301000);
  assert.equal(localPairing({...reply,expiresInMs:900000},{},1000,1500).expiresInMs,299500);
  assert.equal(localPairing(reply,new Headers({date:new Date(server).toUTCString()}),1000,1250).expiresInMs,299750);
});

test('expired or malformed pairing responses fail once instead of triggering automatic renewals',async()=>{
  for(const value of [reply,{...reply,expiresInMs:0},{...reply,expiresInMs:NaN},
    {...reply,expiresInMs:300000,code:''},{...reply,expiresInMs:300000,url:null}]){
    const bridge=createBridge({origin:'https://relay.invalid',store:{get:()=>({token:'test'})},dispatcher:{},
      diagnostics:{emit(){},error(){}},http:{request:async()=>({ok:true,status:200,json:async()=>value})}});
    await assert.rejects(bridge.pair(),/unavailable or expired/);
    assert.equal(bridge.snapshot().code,null);
  }
  assert.throws(()=>localPairing(reply,{date:new Date(server+600000).toUTCString()},0,1),/expired/);
  for(const date of ['invalid','Tue, 32 Dec 2026 15:00:00 GMT','Tue, 01 Xxx 2026 15:00:00 GMT',
    'Tue, 01 Dec 2026 25:00:00 GMT'])
    assert.throws(()=>localPairing(reply,{date},0,1),/expired/);
  try{localPairing(reply,{},0,1);}catch(error){assert.match(error.publicMessage,/pairing code/);}
});
