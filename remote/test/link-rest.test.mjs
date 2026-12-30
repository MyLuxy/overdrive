import test from 'node:test';
import assert from 'node:assert/strict';
import {createBridge} from '../service/bridge.js';
import {createRelay} from '../relay.mjs';

const quiet={emit(){},error(){}},origin='https://relay.invalid';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,what){for(const end=Date.now()+2000;Date.now()<end;){if(check())return;await pause(2);}assert.fail(what||'Timed out');}

// One console service and one relay; `clock` moves both, and every wait of the service is a few ms.
function fixture({relay,values=new Map(),clock={now:1_800_000_000_000}}={}){
  relay??=createRelay({origin,diagnostics:quiet,now:()=>clock.now});
  const calls=[],delays=[],net={down:false,refuse:false};
  const make=()=>createBridge({origin,diagnostics:quiet,now:()=>clock.now,random:()=>0.5,
    store:{get:key=>values.get(key),set:(key,value)=>values.set(key,structuredClone(value))},
    dispatcher:{snapshot:()=>({protocol:1,version:'1.2.1',name:'PS5',drives:[],jobs:[]})},
    // A wait of minutes (a relay that refuses this console) stays pending, as it would.
    delay:ms=>{delays.push(ms);return ms>60000?new Promise(()=>{}):pause(3);},
    http:{async request(url,options){
      const path=new URL(url).pathname.replace('/api/remote/','');calls.push(path);
      if(net.down)throw new Error('No network');
      if(net.refuse&&path!=='consoles')return {ok:false,status:401};
      try{
        const body=await relay.dispatch({method:options.method,path:'/api/remote/'+path,headers:{authorization:options.headers.Authorization},body:options.body?JSON.parse(options.body):{},ip:'10.0.0.1'});
        return {ok:true,status:200,headers:{},json:async()=>JSON.parse(JSON.stringify(body))};
      }catch(error){return {ok:false,status:error.status||500};}
    }}});
  const phone=async(code,name='Phone')=>{
    const claim=await relay.dispatch({method:'POST',path:'/api/remote/pair',body:{code:code.code,name}});
    return relay.dispatch({method:'POST',path:'/api/remote/pair/status',body:claim});
  };
  const state=device=>relay.dispatch({method:'GET',path:'/api/remote/device/state',headers:{authorization:'Bearer '+device.token}});
  return {relay,values,calls,delays,net,clock,make,phone,state,count:path=>calls.filter(call=>call===path).length};
}
// The service is resting: it asks the relay for nothing.
async function resting(f){await pause(30);const before=f.calls.length;await pause(60);assert.equal(f.calls.length,before,'still asking: '+f.calls.slice(before));}

test('a console that never linked a device does not register or connect',async()=>{
  const f=fixture(),bridge=f.make();bridge.start();
  try{await resting(f);assert.deepEqual(f.calls,[]);assert.equal(f.values.has('relay'),false);}finally{bridge.stop();}
});
test('the linking screen connects it at once, and it stays connected with a device',async()=>{
  const f=fixture(),bridge=f.make();bridge.start();
  try{
    await resting(f);
    const device=await f.phone(await bridge.pair('one',{reuse:true}));assert.equal(device.state,'paired');
    await until(()=>bridge.snapshot().linked&&bridge.snapshot().connected,'not linked');
    assert.equal((await f.state(device)).online,true);
    f.clock.now+=3600000;const before=f.count('console/exchange');await until(()=>f.count('console/exchange')>before+3,'stopped asking');
  }finally{bridge.stop();}
});
test('a code nobody uses lets the console rest again once it expires, and a later one works',async()=>{
  const f=fixture(),bridge=f.make();bridge.start();
  try{
    await bridge.pair();await until(()=>f.count('console/exchange')>2);
    f.clock.now+=5*60000+30000;const before=f.count('console/exchange');await until(()=>f.count('console/exchange')>before+2,'no time for a claim made at the last moment');
    f.clock.now+=60000;await resting(f);assert.equal(bridge.snapshot().connected,false);
    await f.phone(await bridge.pair('two',{reuse:true}));await until(()=>bridge.snapshot().linked);
  }finally{bridge.stop();}
});
test('an already linked console connects by itself after a restart, with nothing opened',async()=>{
  const f=fixture(),first=f.make();first.start();const device=await f.phone(await first.pair());await until(()=>first.snapshot().linked);first.stop();
  f.clock.now+=86400000;const again=f.make();again.start();
  try{await until(()=>again.snapshot().connected);assert.equal((await f.state(device)).online,true);}finally{again.stop();}
});
test('a linked console whose saved state says otherwise is asked about once, also after a start without network',async()=>{
  for(const saved of [undefined,{linked:false,name:''}]){
    const f=fixture(),first=f.make();first.start();const device=await f.phone(await first.pair());await until(()=>first.snapshot().linked);first.stop();
    if(saved)f.values.set('paired-device',saved);else f.values.delete('paired-device');
    f.net.down=true;const again=f.make();again.start();
    try{
      await until(()=>f.delays.length>3);assert.equal(again.snapshot().connected,false);
      f.net.down=false;await until(()=>again.snapshot().connected,'never came back');assert.equal((await f.state(device)).online,true);
    }finally{again.stop();}
  }
});
test('a registered console without devices asks once at start, then rests',async()=>{
  const f=fixture(),first=f.make();await first.pair();first.stop();f.calls.length=0;f.clock.now+=86400000;
  const again=f.make();again.start();
  try{await until(()=>f.calls.length>0);await resting(f);assert.deepEqual(f.calls,['console/devices']);}finally{again.stop();}
});
test('removing the last device stops the connection',async()=>{
  const f=fixture(),bridge=f.make();bridge.start();
  try{
    await f.phone(await bridge.pair());await until(()=>bridge.snapshot().linked);
    const [device]=await bridge.devices();await bridge.revoke(device.id);
    // Its code may still be good for another phone: the console rests once that is over too.
    await until(()=>!bridge.snapshot().linked);f.clock.now+=7*60000;await resting(f);assert.deepEqual(f.values.get('paired-device'),{linked:false,name:''});
  }finally{bridge.stop();}
});
test('a relay refusing a linked console for a while never makes it forget its registration',async()=>{
  const f=fixture(),bridge=f.make();bridge.start();
  try{
    const device=await f.phone(await bridge.pair());await until(()=>bridge.snapshot().linked);
    const before=structuredClone(f.values.get('relay'));f.net.refuse=true;
    await until(()=>f.delays.includes(600000),'keeps asking a relay that refuses it');await resting(f);
    assert.deepEqual(f.values.get('relay'),before);assert.equal(f.values.get('paired-device').linked,true);assert.equal(f.count('consoles'),1);
    bridge.stop();f.net.refuse=false;bridge.start();await until(()=>bridge.snapshot().connected);assert.equal((await f.state(device)).online,true);
  }finally{bridge.stop();}
});
test('a relay that lost the console: the linking screen registers it again and a phone links',async()=>{
  const f=fixture(),bridge=f.make();bridge.start();await f.phone(await bridge.pair());await until(()=>bridge.snapshot().linked);bridge.stop();
  const old=f.values.get('relay').id,g=fixture({values:f.values,clock:f.clock}),again=g.make();again.start();
  try{
    await until(()=>g.delays.includes(600000));
    const code=await again.pair('screen',{reuse:true});assert.ok(code,'the screen must show a code, not "connected"');
    assert.notEqual(g.values.get('relay').id,old);
    const device=await g.phone(code);await until(()=>again.snapshot().linked&&again.snapshot().connected);assert.equal((await g.state(device)).online,true);
  }finally{again.stop();}
});
test('a failed registration keeps the identity it was going to replace',async()=>{
  const f=fixture(),bridge=f.make();bridge.start();await f.phone(await bridge.pair());await until(()=>bridge.snapshot().linked);bridge.stop();
  const before=structuredClone(f.values.get('relay')),relay={dispatch(){throw Object.assign(new Error('full'),{status:f.full?503:401});}};
  relay.dispatch=async({path})=>{throw Object.assign(new Error('no'),{status:path.endsWith('/consoles')?503:401});};
  const g=fixture({relay,values:f.values,clock:f.clock}),again=g.make();
  await assert.rejects(again.pair());assert.deepEqual(g.values.get('relay'),before);
});
test('after a failure consoles come back at different moments',async()=>{
  const waits=[];
  for(const random of [0,0.5,1]){
    let done;const first=new Promise(resolve=>{done=resolve;});
    const bridge=createBridge({origin,diagnostics:quiet,random:()=>random,store:{get:key=>({relay:{token:'t'},'paired-device':{linked:true,name:'Phone'}})[key],set(){}},dispatcher:{snapshot:()=>({})},
      delay:ms=>{done(ms);return new Promise(()=>{});},http:{async request(){return {ok:false,status:502};}}});
    bridge.start();waits.push(await first);bridge.stop();
  }
  assert.deepEqual(waits,[4000,6000,8000]);
});
