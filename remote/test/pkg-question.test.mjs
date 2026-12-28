import test from 'node:test';
import assert from 'node:assert/strict';
import {command,publicSnapshot} from '../protocol.js';
import {createDispatcher} from '../service/dispatcher.js';

const game={id:'CUSA12345',title:'A PKG game',platform:'ps4',genres:[],releases:[{id:'pkg',format:'pkg'},{id:'rar',format:'rar'}]};
function setup(saved='ask'){
  let mode=saved;const jobs=[],started=[];let serial=0;
  const dispatcher=createDispatcher({queue:{snapshot:()=>jobs,enqueue(item,release,root,options){started.push([release.id,options.streamMode]);return item.id+'/'+release.id;}},
    listGames:()=>[game],getGame:()=>game,storageRoots:()=>['/data'],freeBytes:()=>1000,driveName:()=>'',journal:new Map(),diagnostics:{emit(){},error(){}},
    asksWhere:release=>release.format==='pkg',pkgMode:()=>mode,setPkgMode:next=>{mode=next;}});
  return {jobs,started,mode:()=>mode,snapshot:dispatcher.snapshot,call:(method,args)=>dispatcher.dispatch({id:String(++serial),method,args})};
}
const start=(extra={})=>({gameId:game.id,releaseId:'pkg',root:'/data',...extra});

test('only a PKG asks, and the answer reaches the queue',async()=>{
  const {call,started,mode}=setup();
  const {releases}=(await call('catalog.game',{id:game.id})).value;
  assert.deepEqual(releases.map(release=>release.asksWhere),[true,undefined]);
  for(const answer of ['here','console'])assert.equal((await call('downloads.enqueue',start({mode:answer}))).ok,true);
  await call('downloads.enqueue',start());
  assert.deepEqual(started,[['pkg','here'],['pkg','console'],['pkg',undefined]]);
  assert.equal(mode(),'ask','nothing is remembered unless asked to');
});

test('a remembered answer is saved on the console, stops the question and is followed',async()=>{
  for(const [answer,saved] of [['here','overdrive'],['console','console']]){
    const {call,started,mode}=setup();
    await call('downloads.enqueue',start({mode:answer,remember:true}));
    assert.equal(mode(),saved);
    assert.equal((await call('catalog.game',{id:game.id})).value.releases.some(release=>release.asksWhere),false);
    await call('downloads.enqueue',start());
    assert.deepEqual(started,[['pkg',answer],['pkg',answer]]);
  }
});

test('the protocol refuses other answers and keeps old requests as they were',()=>{
  const args=extra=>command({method:'downloads.enqueue',args:start(extra)}).args;
  assert.deepEqual(args(),start());
  assert.deepEqual(args({mode:'console',remember:true}),start({mode:'console',remember:true}));
  assert.deepEqual(args({mode:'here',remember:false}),start({mode:'here'}));
  for(const bad of [{mode:'elsewhere'},{remember:true},{mode:'here',remember:'yes'}])assert.throws(()=>args(bad));
});

test('a PKG the PS5 took is told apart from an installed one',()=>{
  const {jobs,snapshot}=setup();
  jobs.push({id:'a',title:'A',state:'installed',streamed:true},{id:'b',title:'B',state:'installed'},{id:'c',title:'C',state:'installing',streamed:true});
  assert.deepEqual(publicSnapshot(snapshot()).jobs.map(job=>job.streamed),[true,undefined,undefined]);
});
