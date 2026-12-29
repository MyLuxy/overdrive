import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createMailbox} from '../service/mailbox.js';
import {createDiagnostics} from '../diagnostics.js';

function clientFixture(){
  const files=new Map(),notices=[],logs=[],intervals=[];
  const fs={mkdir(){},readFile:p=>{if(!files.has(p))throw new Error('Missing');return files.get(p);},
    writeFile:(p,s)=>files.set(p,s),chmod(){},rename:(a,b)=>{files.set(b,files.get(a));files.delete(a);}};
  let starts=0;
  const packages={startService:async()=>{starts++;throw new Error('Loader failed');}};
  let source=readFileSync(new URL('../../app/state/remote-service.js',import.meta.url),'utf8');
  source=source.replace(/^import .*;\r?\n/gm,'').replaceAll('export ','');
  const context=vm.createContext({FileSystem:fs,Packages:packages,Platform:{OS:'desktop'},Notifications:{show(){}},
    createMailbox,createDiagnostics,setInterval:callback=>{intervals.push(callback);return intervals.length;},clearInterval(){},
    console:{log:line=>logs.push(line)},setTimeout});
  vm.runInContext(source+'\nthis.makeClient=createServiceClient;this.makeQueue=createServiceQueue;',context);
  const client=context.makeClient({fs,packages,notify:line=>notices.push(line),now:()=>1000,diagnostics:createDiagnostics('test',{write:line=>logs.push(line),now:()=>1000})});
  return {client,files,notices,logs,makeQueue:context.makeQueue,get starts(){return starts;},tick:()=>intervals.forEach(callback=>callback())};
}

test('one failed automatic launch is logged once; queue refreshes do not relaunch or repeat its notification',async()=>{
  const f=clientFixture();
  try{
    await assert.rejects(f.client.ensure(),/Loader failed/);
    for(let i=0;i<4;i++)await assert.rejects(f.client.request('queue.syncInstalls'),/Loader failed/);
    assert.equal(f.starts,1);assert.equal(f.notices.length,1);
    assert.equal(f.logs.filter(line=>JSON.parse(line).event==='startup.failed').length,1);
    await assert.rejects(f.client.request('service.enable',{enabled:true}),/Loader failed/);
    assert.equal(f.starts,2);assert.equal(f.notices.length,1);
  }finally{f.client.dispose();}
});

test('a fresh service heartbeat recovers after failure without uploading another ELF',async()=>{
  const f=clientFixture();
  try{
    await assert.rejects(f.client.ensure(),/Loader failed/);
    f.files.set('/data/ps5-react/PPSA99058/service/ipc/status.json',JSON.stringify({protocol:1,heartbeat:1000,jobs:[]}));
    f.tick();await f.client.ensure();
    assert.equal(f.starts,1);assert.equal(f.client.error,'');assert.equal(f.client.state.protocol,1);
  }finally{f.client.dispose();}
});

test('TV queue forwards source recovery and completed-row actions instead of throwing not a function',async()=>{
  const f=clientFixture(),calls=[];
  try{
    const queue=f.makeQueue({state:{jobs:[]},request:async(method,args)=>{calls.push({method,args});return true;},subscribe:()=>()=>{}});
    for(const method of ['restart','remove','deleteFromDisk','cancelBrowserCapture','continueWithURL','schedule','clearSchedule']){
      assert.equal(typeof queue[method],'function');
      await queue[method]('game/source','https://example.com/file.pkg');
      assert.equal(calls.at(-1).method,'queue.'+method);
      assert.deepEqual(Array.from(calls.at(-1).args.values),['game/source','https://example.com/file.pkg']);
    }
    assert.equal(queue.installs,true);
    const refused=f.makeQueue({state:{jobs:[]},request:async()=>{throw new Error('Rejected by service');}});
    await assert.rejects(refused.remove('job'),/Rejected by service/);
  }finally{f.client.dispose();}
});
