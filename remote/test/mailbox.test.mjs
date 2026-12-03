import test from 'node:test';
import assert from 'node:assert/strict';
import {createMailbox} from '../service/mailbox.js';
import {createJournal} from '../service/store.js';

function filesystem(){
  const files=new Map();return {files,mkdir(){},writeFile:(p,data)=>files.set(p,data),readFile:p=>{if(!files.has(p))throw new Error('Missing');return files.get(p);},chmod(){},rename:(a,b)=>{files.set(b,files.get(a));files.delete(a);},remove:p=>files.delete(p),readDir:dir=>[...files.keys()].filter(p=>p.startsWith(dir+'/')).map(p=>({name:p.slice(dir.length+1),isFile:true}))};
}
test('file mailbox publishes complete requests and consumes exactly one response',async()=>{
  const fs=filesystem(),mailbox=createMailbox(fs,'/private/ipc');
  mailbox.submit('request_1','queue.pause',{values:['G/R']});
  assert.ok(![...fs.files.keys()].some(name=>name.endsWith('.tmp')));
  let calls=0;await mailbox.drain(async request=>{calls++;assert.equal(request.method,'queue.pause');return {ok:true};});
  assert.equal(calls,1);assert.deepEqual(mailbox.response('request_1'),{id:'request_1',ok:true,value:{ok:true}});
  assert.equal(mailbox.response('request_1'),null);await mailbox.drain(()=>calls++);assert.equal(calls,1);
  assert.throws(()=>mailbox.submit('../escape','queue.pause',{}));
});
test('mailbox preserves only explicitly safe local error messages',async()=>{
  const mailbox=createMailbox(filesystem(),'/private/ipc');mailbox.submit('one','queue.enqueue',{});
  await mailbox.drain(()=>{throw new Error('https://private-token.invalid secret');});
  assert.ok(!mailbox.response('one').error.includes('private-token'));
  mailbox.submit('two','service.stop',{});await mailbox.drain(()=>{throw Object.assign(new Error('private'),{publicMessage:'Pause downloads first.'});});
  assert.equal(mailbox.response('two').error,'Pause downloads first.');
});
test('service journals separate local commands from relay redelivery history',()=>{
  const files=new Map(),store={get:key=>files.get(key),set:(key,value)=>files.set(key,structuredClone(value))};
  const remote=createJournal(store),local=createJournal(store,'local-commands');
  remote.set('r',{state:'done',result:{ok:true}});
  for(let i=0;i<300;i++)local.set('l'+i,{state:'done',value:i});
  assert.equal(remote.get('r').result.ok,true);
  assert.equal(createJournal(store).get('r').result.ok,true);assert.equal(local.get('l0'),undefined);
});
