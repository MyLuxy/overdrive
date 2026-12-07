import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function fixture({available=true,error}={}) {
  const calls=[];
  let listener;
  const client={state:null,subscribe(fn){listener=fn;},async request(method,args){calls.push({method,args});if(error)throw new Error(error);return {id:'move-1'};}};
  const source=readFileSync(new URL('./usb-package-move-client.js',import.meta.url),'utf8')
    .replace(/^import .*;\r?\n/gm,'').replaceAll('export ','');
  const context=vm.createContext({serviceAvailable:()=>available,serviceClient:()=>client});
  vm.runInContext(source+'\nthis.api={watchUsbPackageMove,movePs4Package,cancelUsbPackageMove,usbPackageMoveState};',context);
  return {api:context.api,calls,client,emit(fileMove){client.state={fileMove};listener(client.state);}};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('USB move waits for console completion and forwards cancellation',async()=>{
  const f=fixture(),seen=[];
  const off=f.api.watchUsbPackageMove(state=>seen.push(state));
  const result=f.api.movePs4Package('/data/downloads/game.pkg','/mnt/usb0');
  await tick();
  f.emit({id:'move-1',state:'moving'});
  await assert.rejects(f.api.movePs4Package('/data/downloads/other.pkg','/mnt/usb0'),{moveCode:'busy'});
  f.api.cancelUsbPackageMove();
  assert.equal(f.calls[1].method,'files.cancelMove');
  assert.equal(f.calls[1].args.id,'move-1');
  f.emit({id:'move-1',state:'completed',destination:'/mnt/usb0/game.pkg'});
  assert.equal((await result).destination,'/mnt/usb0/game.pkg');
  off();assert.equal(seen.at(-1).state,'completed');
});

test('completion received before the command reply is still consumed',async()=>{
  const f=fixture();
  f.client.state={fileMove:{id:'move-1',state:'completed'}};
  assert.equal((await f.api.movePs4Package('/data/downloads/game.pkg','/mnt/usb0')).state,'completed');
});

test('service restart interrupts a pending move instead of leaving UI busy forever',async()=>{
  const f=fixture();
  const result=f.api.movePs4Package('/data/downloads/game.pkg','/mnt/usb0');
  const rejected=assert.rejects(result,{moveCode:'interrupted'});
  await tick();f.emit({id:'move-1',state:'moving'});f.emit(null);
  await rejected;assert.equal(f.api.usbPackageMoveState().state,'failed');
});

test('service errors retain actionable codes and unavailable builds refuse movement',async()=>{
  await assert.rejects(fixture({error:'USB package move: space'}).api.movePs4Package('a','b'),{moveCode:'space'});
  const f=fixture({available:false});
  await assert.rejects(f.api.movePs4Package('a','b'),{moveCode:'unsupported'});
  assert.equal(f.calls.length,0);
});
