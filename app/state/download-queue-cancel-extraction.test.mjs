import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs',import.meta.url),import.meta.url);
const {createDownloadQueue}=await import('./download-queue.js');

function fixture({format='zip',parts=false,failDelete=false,downloadFailure=false}={}) {
  const files=new Map(),dirs=new Set(['/data']),removed=[],events=[],extractions=[];
  let releaseCancel,failRemoval=failDelete;
  const fs={exists:p=>files.has(p)||dirs.has(p),
    stat:p=>dirs.has(p)?{isDirectory:true,device:'dev',inode:'root'}:files.has(p)?{isFile:true,size:4096}:null,
    mkdir:p=>dirs.add(p),writeFile:(p,data)=>files.set(p,data),readFile:p=>files.get(p)||'',
    rename:(a,b)=>{files.set(b,files.get(a));files.delete(a);},diskUsage:()=>({free:1024**4}),readDir:()=>[],
    async removeAsync(p){
      events.push('remove');if(failRemoval)throw new Error('USB write failed');
      removed.push(p);
      for(const path of [...files.keys()])if(path===p||path.startsWith(p+'/'))files.delete(path);
      for(const path of [...dirs])if(path===p||path.startsWith(p+'/'))dirs.delete(path);
    }};
  const downloads={enqueue({destination}){
    files.set(destination,'archive');files.set(destination+'.complete','receipt');
    return {done:downloadFailure?Promise.reject(new Error('Unverified existing destination')):Promise.resolve({written:4096}),
      snapshot:{state:'completed'},subscribe:()=>()=>{},cancel(){}};
  }};
  const archives={supportsAsyncInspection:true,streams:false,
    inspectAsync:async()=>({kind:format,encrypted:false,entries:1}),
    extract(options){
      extractions.push(options);dirs.add(options.destination);files.set(options.destination+'/partial.bin','partial');
      let reject;
      const done=new Promise((_,no)=>{reject=no;});
      return {done,subscribe:()=>()=>{},cancel(){events.push('cancel');releaseCancel=()=>{events.push('stopped');reject(new Error('Extraction cancelled; downloaded parts are preserved.'));};}};
    }};
  const formats={artifact:(release,root)=>({directory:root+'/downloads/'+(parts?'sets/'+release.filename:'files'),
    destination:root+'/downloads/files/'+release.filename,nextAction:'extraction-required'})};
  const queue=createDownloadQueue({fs,downloads,archives,formats,dataDir:'/data',platform:'desktop',
    notifications:{show(){}},power:{keepAwake(){}},sources:{resolve:async()=>({url:'https://example.com/archive'})}});
  const release={id:'source',filename:'demo.'+format,format,url:'https://example.com/archive',
    ...(parts?{parts:[{number:1,sources:[{url:'https://example.com/part1'}]},{number:2,sources:[{url:'https://example.com/part2'}]}]}:{})};
  const id=queue.enqueue({id:'hb-PPSA11018',title:'Demo'},release,'/data');
  return {queue,id,files,dirs,removed,events,extractions,fs,
    stop:()=>releaseCancel(),allowDelete:()=>{failRemoval=false;}};
}
async function until(check){
  for(let i=0;i<500;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,5));}
  throw new Error('Queue did not reach expected state');
}

for(const format of ['zip','rar','7z'])test(`cancel during ${format} extraction removes its archive, receipt and incomplete output`,async()=>{
  const f=fixture({format});await until(()=>f.extractions.length);
  const archive=f.extractions[0].sources[0],output=f.extractions[0].destination;
  f.files.set('/data/homebrew/installed.ffpkg','installed game');
  f.files.set('/data/downloads/files/unrelated.pkg','other file');
  await f.queue.cancel(f.id);
  assert.ok(f.files.has(archive));assert.equal(f.removed.length,0,'wait for extraction worker to stop');
  f.stop();await until(()=>!f.queue.snapshot().length);
  assert.equal(f.files.has(archive),false);assert.equal(f.files.has(archive+'.complete'),false);
  assert.equal(f.dirs.has(output),false);assert.equal(f.files.has(output+'/partial.bin'),false);
  assert.ok(f.files.has('/data/homebrew/installed.ffpkg'));assert.ok(f.files.has('/data/downloads/files/unrelated.pkg'));
  assert.ok(f.events.indexOf('remove')>f.events.indexOf('stopped'));
});

test('pause during extraction keeps the archive and partial output; explicit cancel then removes them',async()=>{
  const f=fixture();await until(()=>f.extractions.length);
  const {sources:[archive],destination}=f.extractions[0];
  f.queue.pause(f.id);f.stop();await until(()=>f.queue.snapshot()[0]?.state==='paused');
  assert.ok(f.files.has(archive));assert.ok(f.files.has(destination+'/partial.bin'));assert.equal(f.removed.length,0);
  await f.queue.cancel(f.id);assert.equal(f.queue.snapshot().length,0);assert.equal(f.files.has(archive),false);
});

test('failed cleanup keeps the task and can be retried without the final-file refusal',async()=>{
  const f=fixture({failDelete:true});await until(()=>f.extractions.length);
  await f.queue.cancel(f.id);f.stop();await until(()=>f.queue.snapshot()[0]?.error.includes('USB write failed'));
  assert.ok(f.files.has(f.extractions[0].sources[0]));
  f.allowDelete();await f.queue.cancel(f.id);assert.equal(f.queue.snapshot().length,0);
});

test('an unverified final file from a failed transfer still cannot be discarded as partial data',async()=>{
  const f=fixture({downloadFailure:true});await until(()=>f.queue.snapshot()[0]?.state==='failed');
  await assert.rejects(f.queue.cancel(f.id),/A final file exists/);
  assert.equal(f.removed.length,0);assert.equal(f.queue.snapshot().length,1);
});

test('a directory under an archive sidecar name is refused before deleting any files',async()=>{
  const f=fixture();await until(()=>f.extractions.length);
  f.dirs.add(f.extractions[0].sources[0]+'.resume');
  await f.queue.cancel(f.id);f.stop();await until(()=>f.queue.snapshot()[0]?.error.includes('Cannot discard a non-file'));
  assert.equal(f.removed.length,0);assert.ok(f.files.has(f.extractions[0].sources[0]));
});

test('cancelling multipart extraction still removes its set and incomplete output',async()=>{
  const f=fixture({parts:true,format:'rar'});await until(()=>f.extractions.length);
  const {sources,destination}=f.extractions[0];
  await f.queue.cancel(f.id);f.stop();await until(()=>!f.queue.snapshot().length);
  for(const path of sources)assert.equal(f.files.has(path),false);
  assert.equal(f.files.has(destination+'/partial.bin'),false);
});
