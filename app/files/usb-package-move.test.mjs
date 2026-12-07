import assert from 'node:assert/strict';
import test from 'node:test';
import {createUsbPackageMover,isPs4Package,usbRoots} from './usb-package-move.js';
import {scanDrive} from './scan.js';

const SOURCE='/data/downloads/packages/CUSA00001-demo.pkg';
const ROOT='/mnt/usb0',DEST=ROOT+'/CUSA00001-demo.pkg';
const BYTES=Buffer.concat([Buffer.from('\x7fCNT','latin1'),Buffer.alloc(4092,27)]);
function fixture({same=false,defer=false,space=1e9,header='\x7fCNT',deleteFails=false,incomplete=false,source=SOURCE}={}){
  let inode=10,complete,cancelled=false;
  const entries=new Map(),events=[],requests=[],proxies=new Map();
  const roots=['/data',ROOT,'/mnt/ext0'];
  const put=(path,data,device=path.startsWith(ROOT)&&!same?'usb':'data')=>entries.set(path,{data,size:Buffer.byteLength(data),device,inode:String(++inode),modified:1,isFile:true});
  for(const path of roots)entries.set(path,{isDirectory:true,device:path===ROOT&&!same?'usb':'data',inode:String(++inode),size:0,modified:1});
  put(source,BYTES);put(source+'.complete','original receipt');
  const jobs=[{id:'completed',state:'downloaded',artifact:{destination:source}}];
  const fs={
    exists:path=>entries.has(path),stat:path=>{const entry=entries.get(path);return entry?{...entry}:null;},
    readFile:path=>{if(!entries.has(path))throw new Error('missing');return entries.get(path).data.toString();},
    writeFile:(path,data)=>{put(path,data);if(path.startsWith(ROOT+'/'))entries.get(ROOT).modified++;},
    mkdir(){},rename(from,to){events.push('rename:'+from);assert.ok(entries.has(from));entries.set(to,entries.get(from));entries.delete(from);},
    remove:path=>entries.delete(path),
    async removeAsync(path){events.push('remove:'+path);if(deleteFails&&path===source)throw new Error('read only');entries.delete(path);},
    diskUsage:()=>({free:space,total:1e12}),
    readDir:path=>[...entries.entries()].filter(([name])=>name.startsWith(path+'/')&&!name.slice(path.length+1).includes('/')).map(([name,value])=>({name:name.slice(path.length+1),...value}))
  };
  const queue={snapshot:()=>jobs,remove:id=>{events.push('history:'+id);const index=jobs.findIndex(job=>job.id===id);if(index>=0)jobs.splice(index,1);}};
  const packages={proxyFiles:true,proxy:({path})=>{proxies.set('token',path);return {token:'token',localUrl:'http://127.0.0.1:1234/token/pkg'};},proxyRemove:token=>{events.push('proxy.close');proxies.delete(token);}};
  const downloads={enqueue(options){
    requests.push(options);let resolve,reject,listener=()=>{};
    const done=new Promise((yes,no)=>{resolve=yes;reject=no;});done.catch(()=>{});
    complete=()=>{if(cancelled)return;put(options.destination,incomplete?BYTES.subarray(0,100):BYTES);put(options.destination+'.complete','copy receipt');listener({written:BYTES.length,total:BYTES.length});resolve({written:BYTES.length});};
    if(!defer)queueMicrotask(()=>complete());
    return {done,subscribe(fn){listener=fn;fn({written:0});return()=>{};},cancel(){events.push('copy.cancel');cancelled=true;reject(new Error('cancelled'));}};
  }};
  const mover=createUsbPackageMover({fs,queue,downloads,packages,http:{request:async()=>({status:206,text:async()=>header})},roots:()=>roots,dataDir:'/data/service',onBusy:value=>events.push('busy:'+value),log:()=>{}});
  return {mover,fs,entries,jobs,events,requests,proxies,roots,put,complete:()=>complete(),source};
}
async function until(check){for(let i=0;i<200;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,2));}throw new Error('Move did not reach expected state');}
async function settled(f){await until(()=>!f.mover.awake);return f.mover.snapshot();}

test('cross-volume copy publishes before removing the source and clears completed history',async()=>{
  const f=fixture();f.mover.start({path:SOURCE,root:ROOT});const status=await settled(f);
  assert.equal(status.state,'completed');assert.equal(status.keptSource,false);
  assert.deepEqual(f.entries.get(DEST).data,BYTES);assert.equal(f.fs.exists(SOURCE),false);assert.equal(f.fs.exists(SOURCE+'.complete'),false);
  assert.deepEqual(f.jobs,[]);assert.ok(f.events.indexOf('remove:'+SOURCE)>f.events.findIndex(value=>value.startsWith('rename:'+ROOT+'/')));
  assert.equal(f.requests[0].connections,1);assert.equal(f.requests[0].adaptive,false);
  assert.equal(f.proxies.size,0);assert.equal([...f.entries.keys()].some(path=>path.includes('.ps5-react-move-')),false);
  assert.deepEqual(f.events.filter(value=>value.startsWith('busy:')),['busy:true','busy:false']);
});
test('same-volume move uses rename and needs no room for a second copy',async()=>{
  const f=fixture({same:true,space:0,source:ROOT+'/downloads/packages/CUSA00001-demo.pkg'});
  f.mover.start({path:f.source,root:ROOT});assert.equal((await settled(f)).state,'completed');
  assert.equal(f.requests.length,0);assert.deepEqual(f.entries.get(DEST).data,BYTES);assert.equal(f.fs.exists(f.source),false);
});
test('PS5 and non-package headers are rejected before files move',async()=>{
  for(const header of ['\x7fFIH','not a package']){
    const f=fixture({header});f.mover.start({path:SOURCE,root:ROOT});assert.equal((await settled(f)).error,'notPs4');
    assert.ok(f.fs.exists(SOURCE));assert.equal(f.fs.exists(DEST),false);assert.equal(f.requests.length,0);assert.equal(f.proxies.size,0);
  }
});
test('existing target is never replaced, including a collision after copying',async()=>{
  for(const late of [false,true]){
    const f=fixture({defer:late});if(!late)f.put(DEST,'existing');
    f.mover.start({path:SOURCE,root:ROOT});
    if(late){await until(()=>f.requests.length);f.put(DEST,'existing');f.complete();}
    assert.equal((await settled(f)).error,'exists');assert.equal(f.entries.get(DEST).data,'existing');assert.ok(f.fs.exists(SOURCE));
  }
});
test('insufficient space and incomplete copies preserve the original',async()=>{
  for(const [options,error] of [[{space:0},'space'],[{incomplete:true},'incomplete']]){
    const f=fixture(options);f.mover.start({path:SOURCE,root:ROOT});assert.equal((await settled(f)).error,error);
    assert.deepEqual(f.entries.get(SOURCE).data,BYTES);assert.equal(f.fs.exists(DEST),false);
  }
});
test('cancel waits for the transfer to stop and removes only its staging files',async()=>{
  const f=fixture({defer:true}),{id}=f.mover.start({path:SOURCE,root:ROOT});await until(()=>f.requests.length);
  f.put(f.requests[0].destination+'.part','partial');f.mover.cancel(id);assert.equal((await settled(f)).state,'cancelled');
  assert.ok(f.fs.exists(SOURCE));assert.equal(f.fs.exists(DEST),false);assert.equal(f.fs.exists(f.requests[0].destination+'.part'),false);assert.equal(f.jobs.length,1);
});
test('if removing the original fails both copies and original history are kept',async()=>{
  const f=fixture({deleteFails:true});f.mover.start({path:SOURCE,root:ROOT});const result=await settled(f);
  assert.equal(result.state,'completed');assert.equal(result.keptSource,true);assert.ok(f.fs.exists(SOURCE));assert.ok(f.fs.exists(DEST));assert.equal(f.jobs.length,1);
});
test('changed sources and disconnected target drives are never committed',async()=>{
  for(const change of ['source','drive']){
    const f=fixture({defer:true});f.mover.start({path:SOURCE,root:ROOT});await until(()=>f.requests.length);
    if(change==='source')f.entries.get(SOURCE).modified++;
    else f.roots.splice(f.roots.indexOf(ROOT),1);
    f.complete();assert.equal((await settled(f)).error,'storageChanged');assert.ok(f.fs.exists(SOURCE));assert.equal(f.fs.exists(DEST),false);
  }
});
test('active owners block moving; a second concurrent move is refused',async()=>{
  const busy=fixture();busy.jobs[0].state='installing';busy.mover.start({path:SOURCE,root:ROOT});assert.equal((await settled(busy)).error,'busyFile');assert.equal(busy.requests.length,0);
  const f=fixture({defer:true});const {id}=f.mover.start({path:SOURCE,root:ROOT});assert.throws(()=>f.mover.start({path:SOURCE,root:ROOT}),{moveCode:'busy'});f.mover.cancel(id);await settled(f);
});
test('recovery only cleans recorded staging on the original USB drive',async()=>{
  for(const sameDrive of [true,false]){
    const f=fixture(),stage='.ps5-react-move-interrupted.pkg';f.put(ROOT+'/.ps5-react-usb-id',sameDrive?'original':'replacement');f.put(ROOT+'/'+stage+'.part','interrupted copy');
    f.put('/data/service/usb-package-move.json',JSON.stringify({root:ROOT,drive:'original',stage}));
    f.mover.start({path:SOURCE,root:ROOT});const result=await settled(f);
    if(sameDrive){assert.equal(result.state,'completed');assert.equal(f.fs.exists(ROOT+'/'+stage+'.part'),false);}
    else{assert.equal(result.error,'recovery');assert.equal(f.entries.get(ROOT+'/'+stage+'.part').data,'interrupted copy');assert.ok(f.fs.exists(SOURCE));}
  }
});
test('unsafe source paths and non-USB destinations are rejected synchronously',()=>{
  const f=fixture();
  for(const path of ['/data/downloads/../private.pkg','/user/private.pkg','/data/downloads/bad\n.pkg'])assert.throws(()=>f.mover.start({path,root:ROOT}),{moveCode:'invalidFile'});
  assert.throws(()=>f.mover.start({path:SOURCE,root:'/mnt/ext0'}),{moveCode:'storageChanged'});assert.equal(f.mover.awake,false);
});
test('root PKGs remain visible in Files without showing unrelated root contents',()=>{
  const f=fixture();f.put(DEST,BYTES);f.put(ROOT+'/notes.txt','private');f.put(ROOT+'/.ps5-react-move-old.pkg',BYTES);
  const files=scanDrive(f.fs,ROOT);assert.deepEqual(files.map(file=>file.path),[DEST]);assert.equal(files[0].atUsbRoot,true);assert.equal(files[0].platform,'ps4');
  assert.equal(isPs4Package(files[0]),true);assert.equal(isPs4Package({name:'PPSA00001.pkg',platform:'ps5'}),false);
  assert.deepEqual(usbRoots(['/data','/mnt/usb0','/mnt/ext0','/mnt/usb1']),['/mnt/usb0','/mnt/usb1']);
});
