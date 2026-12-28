import test from 'node:test';
import assert from 'node:assert/strict';
import {command} from '../protocol.js';
import {createDispatcher} from '../service/dispatcher.js';

const game={id:'CUSA12345',title:'A game',platform:'ps4',genres:[],releases:[{id:'pkg',format:'pkg',provider:'FileKeeper'},{id:'copy',format:'pkg',provider:'www.AkiraBox'},{id:'folder',format:'rar',manual:true}]};
function setup({linked='torbox',mode='ask',pkgMode='ask',fetches=true}={}){
  const jobs=[],started=[];let serial=0,saved=mode;
  const dispatcher=createDispatcher({queue:{snapshot:()=>jobs,enqueue(item,release,root,options){started.push([release.id,options]);return item.id+'/'+release.id;}},
    listGames:()=>[game],getGame:id=>id===game.id?game:null,storageRoots:()=>['/data'],freeBytes:()=>1000,driveName:()=>'',journal:new Map(),diagnostics:{emit(){},error(){}},
    asksWhere:release=>release.format==='pkg',pkgMode:()=>pkgMode,debridMode:()=>saved,
    debrid:{linked:()=>linked,mode:()=>saved,setMode:next=>{saved=next;},supports:release=>!release.manual,serviceFor:async release=>fetches&&linked&&saved!=='off'&&!release.manual?linked:''}});
  return {started,mode:()=>saved,call:async(method,args)=>dispatcher.dispatch({id:String(++serial),method,args})};
}
const start=(extra={})=>({gameId:game.id,releaseId:'pkg',root:'/data',...extra});
const ask={gameId:game.id,releaseId:'pkg'};

test('only a source TorBox can be given is flagged, and only with TorBox linked and on',async()=>{
  const flags=async options=>(await setup(options).call('catalog.game',{id:game.id})).value.releases.map(release=>release.asksDebrid);
  assert.deepEqual(await flags(),[true,true,undefined]);
  assert.deepEqual(await flags({mode:'torbox'}),[true,true,undefined]);
  assert.deepEqual(await flags({mode:'off'}),[undefined,undefined,undefined]);
  assert.deepEqual(await flags({linked:''}),[undefined,undefined,undefined]);
});

test('the question comes only for a source TorBox can fetch, and says nothing otherwise',async()=>{
  const value=async options=>(await setup(options).call('downloads.debrid',ask)).value;
  assert.deepEqual(await value(),{mode:'ask'});
  assert.deepEqual(await value({mode:'torbox'}),{mode:'torbox'});
  for(const options of [{fetches:false},{mode:'torbox',fetches:false},{mode:'off'},{linked:''}])assert.deepEqual(await value(options),{mode:'off'});
});

test('a PKG through TorBox goes where the player said, now or for every PKG',async()=>{
  const sent=async(options,extra)=>{const {call,started}=setup(options);await call('downloads.enqueue',start({debrid:'torbox',...extra}));return started[0][1];};
  assert.deepEqual(await sent({},{mode:'console'}),{streamMode:'console',debrid:'torbox'});
  assert.deepEqual(await sent({},{mode:'here'}),{streamMode:'here',debrid:'torbox'});
  assert.deepEqual(await sent({pkgMode:'console'}),{streamMode:'console',debrid:'torbox'});
  assert.deepEqual(await sent({pkgMode:'overdrive'}),{streamMode:'here',debrid:'torbox'});
  assert.deepEqual(await sent({pkgMode:'console'},{releaseId:'folder'}),{streamMode:'here',debrid:'torbox'},'an archive downloads in Overdrive');
});

test('TorBox takes the chosen source, in Overdrive when a page sends no answer about the PKG',async()=>{
  const {call,started,mode}=setup();
  assert.equal((await call('downloads.enqueue',start({debrid:'torbox',rememberDebrid:true}))).ok,true);
  assert.deepEqual(started,[['pkg',{streamMode:'here',debrid:'torbox'}]]);assert.equal(mode(),'torbox');
});

test('a normal download never goes through TorBox and keeps the PKG answer',async()=>{
  const {call,started,mode}=setup();
  await call('downloads.enqueue',start({debrid:'none',mode:'console'}));assert.equal(mode(),'ask');
  await call('downloads.enqueue',start({debrid:'none',rememberDebrid:true}));assert.equal(mode(),'off');
  assert.deepEqual(started,[['pkg',{streamMode:'console',debrid:'none'}],['pkg',{streamMode:undefined,debrid:'none'}]]);
});

test('TorBox unlinked in the meantime starts nothing',async()=>{
  const {call,started}=setup({linked:''});
  assert.equal((await call('downloads.enqueue',start({debrid:'torbox'}))).ok,false);assert.deepEqual(started,[]);
});

test('the protocol refuses other answers and keeps old requests as they were',()=>{
  const args=extra=>command({method:'downloads.enqueue',args:start(extra)}).args;
  assert.deepEqual(args(),start());
  assert.deepEqual(args({debrid:'torbox',rememberDebrid:true}),start({debrid:'torbox',rememberDebrid:true}));
  assert.deepEqual(command({method:'downloads.debrid',args:{...ask,url:'x'}}).args,ask);
  for(const bad of [{debrid:'other'},{rememberDebrid:true},{debrid:'none',rememberDebrid:'yes'}])assert.throws(()=>args(bad));
  assert.throws(()=>command({method:'downloads.debrid',args:{gameId:game.id}}));
});
