import test from 'node:test';
import assert from 'node:assert/strict';
import {createDispatcher} from '../service/dispatcher.js';

test('remote enqueue reuses an unfinished game across sources, drives and concurrent clients',async()=>{
  const game={id:'GAME',releases:[{id:'one'},{id:'two'}]},jobs=[],journal=new Map();let serial=0;
  const dispatcher=createDispatcher({
    queue:{snapshot:()=>jobs,enqueue(game,release,root){const id='job-'+(++serial);jobs.push({id,gameId:game.id,state:'queued',root});return id;}},
    listGames:()=>[game],getGame:id=>id===game.id?game:null,storageRoots:()=>['/data','/mnt/usb0'],
    freeBytes:()=>1000,driveName:root=>root,version:'test',journal,
    diagnostics:{emit(){},error(){}}
  });
  let command=0;
  const enqueue=(releaseId='one',root='/data')=>dispatcher.dispatch({id:'command-'+(++command),method:'downloads.enqueue',args:{gameId:game.id,releaseId,root}});
  const [first,second]=await Promise.all([enqueue(),enqueue('two','/mnt/usb0')]);
  assert.equal(first.ok,true);assert.equal(second.ok,true);
  assert.equal(first.value.id,second.value.id);assert.equal(jobs.length,1);
  for(const state of ['downloading','paused','pausing','failed','awaiting-browser','extracting','installing']){
    jobs[0].state=state;assert.equal((await enqueue('two')).value.id,first.value.id);assert.equal(jobs.length,1);
  }
  for(const state of ['installed','downloaded','file-downloaded','extracted','installer-required','extraction-required','cancelled']){
    jobs.splice(1);jobs[0].state=state;
    const result=await enqueue('two');assert.equal(result.ok,true);assert.notEqual(result.value.id,first.value.id);
  }
});
