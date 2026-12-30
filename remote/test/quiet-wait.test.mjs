import test from 'node:test';
import assert from 'node:assert/strict';
import {createRelay} from '../relay.mjs';
import {createRemoteServer} from '../server.mjs';

const quietLog={emit(){},error(){},warn(){}};
const jobs=state=>[{id:'job',gameId:'PPSA1',title:'Game',state,written:1,total:2}];
const soon=()=>new Promise(resolve=>setTimeout(resolve,20));

async function setup(){
  let time=1_000_000,ip=0;const relay=createRelay({now:()=>time,diagnostics:quietLog});
  const call=(path,body,token,extra={})=>relay.dispatch({method:body===undefined?'GET':'POST',path:'/api/remote/'+path,body:body||{},headers:token?{authorization:'Bearer '+token}:{},ip:String(++ip),...extra});
  const owner=await call('consoles',{protocol:1});
  const code=await call('console/pair',{},owner.token),phone=await call('pair/status',await call('pair',{code:code.code}));
  const exchange=(state,waitMs,extra={idleWait:true,quietWait:true},signal)=>call('console/exchange',{snapshot:{protocol:1,version:'1.2.1',drives:[],jobs:state?jobs(state):[]},results:[],wait:waitMs>0,...extra},owner.token,{waitMs,signal});
  // How long the relay means to hold an exchange, without living through it.
  const held=async(...args)=>{
    const real=globalThis.setTimeout,seen=[];globalThis.setTimeout=(done,ms,...rest)=>{seen.push(ms);return real(done,ms,...rest);};
    const cancel=new AbortController();let waiting;
    try{waiting=exchange(...args,undefined,cancel.signal);await new Promise(resolve=>setImmediate(resolve));}finally{globalThis.setTimeout=real;}
    cancel.abort();await waiting.catch(()=>{});return Math.max(...seen);
  };
  const state=()=>call('device/state',undefined,phone.token);
  await exchange('',0);
  return {relay,call,exchange,held,state,owner,phone,later:ms=>{time+=ms;}};
}

test('with nobody watching a console is held as long as it can be, even while it downloads or is paused',async()=>{
  const f=await setup();
  for(const job of ['','downloading','extracting','paused','queued']){assert.equal(await f.held(job,60000),60000,job);assert.equal(await f.held(job,25000),25000,job);}
  f.relay.close();
});

test('while someone watches the timing is the one of before',async()=>{
  const f=await setup();await f.state();
  assert.equal(await f.held('downloading',60000),2000);
  assert.equal(await f.held('',60000),20000);assert.equal(await f.held('',25000),20000);
  f.relay.close();
});

test('opening the page wakes a quiet console at once',async()=>{
  const f=await setup();f.later(20000);
  let answered=false;const waiting=f.exchange('downloading',60000).then(value=>{answered=true;return value;});
  await soon();assert.equal(answered,false);
  assert.equal((await f.state()).online,true);await soon();assert.equal(answered,true);await waiting;
  f.relay.close();
});

test('an action sent to a quiet console reaches it at once',async()=>{
  const f=await setup();const waiting=f.exchange('',60000);await soon();
  await f.call('device/command',{id:'cmd-1',method:'downloads.pause',args:{id:'job'}},f.phone.token);
  assert.deepEqual((await waiting).commands.map(item=>item.id),['cmd-1']);f.relay.close();
});

test('a phone linked while the console was between two messages is announced at once, and only once',async()=>{
  const f=await setup();const code=await f.call('console/pair',{},f.owner.token);await f.exchange('',0);
  const second=await f.call('pair/status',await f.call('pair',{code:code.code,name:'Second'}));assert.equal(second.state,'paired');
  const started=Date.now(),reply=await f.exchange('paused',60000);
  assert.ok(Date.now()-started<1000);assert.equal(reply.pairingResult.code,code.code);
  assert.equal(await f.held('paused',60000),60000);f.relay.close();
});

test('a quiet console stays online for its whole wait, and one turned off is shown off soon after the page opens',async()=>{
  const f=await setup();f.later(20000);
  const lost=f.exchange('',60000);await soon();
  f.later(59000);assert.equal((await f.state()).online,true);await lost;
  // It was turned off meanwhile: no new exchange follows.
  f.later(14000);assert.equal((await f.state()).online,true);
  f.later(2000);assert.equal((await f.state()).online,false);
  // Asking again and again must not keep it alive.
  f.later(1000);assert.equal((await f.state()).online,false);
  // And it is back as soon as it answers.
  await f.exchange('',0);assert.equal((await f.state()).online,true);f.relay.close();
});

test('a console off for longer than its wait is off from the first look',async()=>{
  const f=await setup();f.later(20000);const cancel=new AbortController(),waiting=f.exchange('',60000,undefined,cancel.signal);await soon();
  cancel.abort();await waiting.catch(()=>{});f.later(80000);assert.equal((await f.state()).online,false);f.relay.close();
});

test('apps that cannot hold a request open past 30 seconds are answered before that',async()=>{
  const real=globalThis.setTimeout,seen=[];
  const server=createRemoteServer({diagnostics:quietLog});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/api/remote/';
  const post=(path,body,token,signal)=>fetch(base+path,{method:'POST',signal,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
  try{
    const owner=await(await post('consoles',{protocol:1})).json(),snapshot={protocol:1,version:'1.2.0',drives:[],jobs:jobs('paused')};
    for(const [extra,from,to]of [[{idleWait:true},24000,25000],[{idleWait:true,quietWait:true},60000,60000]]){
      seen.length=0;globalThis.setTimeout=(done,ms,...rest)=>{seen.push(ms);return real(done,ms,...rest);};
      const cancel=new AbortController(),asked=post('console/exchange',{snapshot,results:[],wait:true,...extra},owner.token,cancel.signal).catch(()=>{});
      await new Promise(resolve=>real(resolve,150));globalThis.setTimeout=real;cancel.abort();await asked;
      assert.ok(seen.some(ms=>ms>=from&&ms<=to),JSON.stringify([extra,seen]));await new Promise(resolve=>real(resolve,50));
    }
  }finally{globalThis.setTimeout=real;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
