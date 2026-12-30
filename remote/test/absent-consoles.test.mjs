import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createRelay} from '../relay.mjs';
import {createBridge} from '../service/bridge.js';
import {countAbsent} from '../store-admin.mjs';

const quiet={emit(){},error(){}},DAY=86400000,START=20000*DAY,cleanup={unlinkedDays:30,linkedDays:60};
const snapshot={protocol:1,version:'1.2.1',drives:[],jobs:[]};
async function world(options,run){
  const dir=mkdtempSync(join(tmpdir(),'relay-absent-')),file=join(dir,'relay.sqlite'),clock={now:START};let relay,ip=0;
  const w={file,clock,events:[],
    open(more={}){relay=createRelay({sqliteFile:file,now:()=>clock.now,diagnostics:{...quiet,emit:(event,fields)=>w.events.push([event,fields])},...options,...more});return relay;},
    async restart(more){await relay.close();return w.open(more);},
    call:(path,body,token)=>relay.dispatch({method:body===undefined?'GET':'POST',path:'/api/remote/'+path,body:body||{},headers:token?{authorization:'Bearer '+token}:{},ip:String(++ip)}),
    console:()=>w.call('consoles',{protocol:1}),
    async phone(console){const code=await w.call('console/pair',{},console.token);return w.call('pair/status',await w.call('pair',{code:code.code}));},
    alive:token=>w.call('console/devices',undefined,token).then(()=>true,error=>{assert.equal(error.status,401);return false;}),
    // Days go by one at a time, as they do for a running relay.
    async days(count,each){for(let i=0;i<count;i++){clock.now+=DAY;await each?.();await relay.maintain();}},
    rows(kind){const db=new DatabaseSync(file);try{return db.prepare('SELECT data FROM rows WHERE kind=?').all(kind).map(row=>JSON.parse(row.data));}finally{db.close();}},
    relay:()=>relay};
  w.open();
  try{await run(w);}finally{await relay.close();rmSync(dir,{recursive:true,force:true});}
}

test('the last day a console connected is kept, one write a day, and survives a restart',()=>world({},async w=>{
  const one=await w.console();
  assert.equal(w.rows('consoles')[0].seen,20000);
  w.clock.now+=3*DAY;
  for(let i=0;i<5;i++)await w.call('console/exchange',{snapshot,results:[]},one.token);
  assert.equal(w.rows('consoles')[0].seen,20000,'not written request by request');
  await w.relay().maintain();
  assert.equal(w.rows('consoles')[0].seen,20003);
  w.clock.now+=DAY;await w.call('console/devices',undefined,one.token);
  await w.restart();
  assert.equal(w.rows('consoles')[0].seen,20004,'the once-per-start question counts, and closing writes it');
}));
test('nothing is removed unless the cleanup is configured',()=>world({},async w=>{
  const one=await w.console();await w.days(200);assert.equal(await w.alive(one.token),true);
}));
test('a month without a linked device, two with one, and whoever connects stays',()=>world({cleanup},async w=>{
  const alone=await w.console(),linked=await w.console(),used=await w.console();
  const phone=await w.phone(linked);await w.phone(used);
  const daily=()=>w.call('console/exchange',{snapshot,results:[]},used.token);
  await w.days(30,daily);assert.equal(w.rows('consoles').length,3);
  assert.deepEqual([countAbsent(w.file,{now:()=>w.clock.now+DAY}).removeUnlinked,countAbsent(w.file,{now:()=>w.clock.now+DAY}).removeLinked],[1,0]);
  await w.days(1,daily);assert.equal(w.rows('consoles').length,2);
  await assert.rejects(w.call('console/devices',undefined,alone.token),{status:401});
  await w.days(29,daily);assert.equal(w.rows('devices').length,2);
  // The phone's visits do not keep a console that is never there.
  await w.call('device/state',undefined,phone.token);
  await w.days(1,daily);
  assert.deepEqual([w.rows('consoles').length,w.rows('devices').length],[1,1]);
  await assert.rejects(w.call('device/state',undefined,phone.token),{status:401});
  assert.equal(await w.alive(used.token),true);
  assert.deepEqual(w.events.filter(([name])=>name==='consoles.removed').map(([,fields])=>fields),[{count:1,linked:0},{count:1,linked:1}]);
  await w.restart();assert.equal(await w.alive(used.token),true);assert.equal(await w.alive(linked.token),false);
}));
test('consoles from before the recording count from the day it starts',()=>world({cleanup},async w=>{
  const old=await w.console();await w.relay().close();
  const db=new DatabaseSync(w.file);const row=db.prepare("SELECT id,data FROM rows WHERE kind='consoles'").get(),{seen,...data}=JSON.parse(row.data);
  db.prepare('UPDATE rows SET data=? WHERE id=?').run(JSON.stringify(data),row.id);db.exec("DELETE FROM metadata WHERE key LIKE 'seen_%'");db.close();
  w.clock.now+=300*DAY;w.open();
  await w.days(30);assert.equal(w.rows('consoles').length,1);await w.days(1);assert.equal(w.rows('consoles').length,0);
  assert.equal(await w.alive(old.token),false);
}));
test('days nobody recorded, or a clock that jumps, never remove anyone',()=>world({cleanup},async w=>{
  const one=await w.console();
  w.clock.now+=100*DAY;await w.relay().maintain();assert.equal(w.rows('consoles').length,1,'the clock jumped');
  await w.relay().close();w.clock.now+=100*DAY;w.open();await w.relay().maintain();
  assert.equal(await w.alive(one.token),true,'the relay was away, or an older one ran');
}));
test('thousands of consoles changing day at once are one write, and a removed one links again by itself',()=>world({cleanup,asyncWrites:true},async w=>{
  const all=[];for(let i=0;i<3;i++)all.push(...await Promise.all(Array.from({length:1000},()=>w.console())));
  w.clock.now+=DAY;await Promise.all(all.map(item=>w.call('console/devices',undefined,item.token)));
  assert.equal(w.relay().stats().storage.pendingWrites,0,'nothing written while they ask');
  await w.relay().maintain();assert.ok(w.rows('consoles').every(row=>row.seen===20001));
  const values=new Map([['relay',all[0]],['paired-device',{linked:true,name:'Phone'}]]);
  await w.days(31);assert.equal(w.rows('consoles').length,0);
  const bridge=createBridge({origin:'https://relay.invalid',diagnostics:quiet,now:()=>w.clock.now,
    store:{get:key=>values.get(key),set:(key,value)=>values.set(key,structuredClone(value))},dispatcher:{snapshot:()=>snapshot},
    delay:ms=>ms>60000?new Promise(()=>{}):new Promise(resolve=>setTimeout(resolve,3)),
    http:{async request(url,options){try{const body=await w.relay().dispatch({method:options.method,path:new URL(url).pathname,headers:{authorization:options.headers.Authorization},body:options.body?JSON.parse(options.body):{},ip:'one'});return {ok:true,status:200,headers:{},json:async()=>JSON.parse(JSON.stringify(body))};}catch(error){return {ok:false,status:error.status||500};}}}});
  bridge.start();
  try{
    await new Promise(resolve=>setTimeout(resolve,50));
    const code=await bridge.pair('again',{reuse:true});assert.ok(code?.code,'a new code');
    assert.equal((await w.call('pair/status',await w.call('pair',{code:code.code}))).state,'paired');
    assert.notEqual(values.get('relay').id,all[0].id);
  }finally{bridge.stop();}
}));
