import test from 'node:test';
import assert from 'node:assert/strict';
import {createDispatcher} from '../service/dispatcher.js';
import {createJournal} from '../service/store.js';

const quiet={emit(){},error(){}};
function console_(saved){
  const writes=[],files=new Map(saved?[['commands',saved]]:[]),paused=[];
  const store={get:key=>files.get(key)??null,set(key,value){files.set(key,JSON.parse(JSON.stringify(value)));writes.push(JSON.stringify(value).length);}};
  const game={id:'PPSA00001',title:'Game',platform:'ps5',genres:[],releases:[]};
  const queue={snapshot:()=>[{id:'job',gameId:game.id,state:'downloading'}],pause:async id=>{paused.push(id);}};
  const make=()=>createDispatcher({queue,listGames:()=>[game],getGame:id=>id===game.id?game:null,storageRoots:()=>[],freeBytes:()=>0,driveName:()=>'',version:'1.2.1',journal:createJournal(store),diagnostics:quiet});
  return {make,writes,files,paused};
}

test('opening pages never writes to the drive, and asking again answers again',async()=>{
  const c=console_(),d=c.make();
  for(const [method,args]of[['catalog.home',{}],['catalog.list',{}],['catalog.game',{id:'PPSA00001'}],['catalog.game',{id:'PPSA00001'}]]){
    const result=await d.dispatch({id:'same',method,args});assert.equal(result.ok,true,method);
  }
  assert.deepEqual(c.writes,[]);
});

test('an action is still recorded before and after, and never repeated, even after a restart',async()=>{
  const c=console_(),command={id:'one',method:'downloads.pause',args:{id:'job'}};
  const first=await c.make().dispatch(command);
  assert.equal(c.writes.length,2);
  assert.deepEqual(await c.make().dispatch(command),first);
  assert.deepEqual(c.paused,['job']);
});

test('pages an older version kept leave the journal, its actions stay',async()=>{
  const done=value=>({state:'done',result:{ok:true,value}});
  const c=console_([['page',done({releases:[],title:'x'.repeat(50000)})],['list',done({games:[]})],['home',done({sections:[]})],['kept',done({ok:true})],['cut',{state:'started'}]]);
  await c.make().dispatch({id:'new',method:'downloads.pause',args:{id:'job'}});
  assert.deepEqual(c.files.get('commands').map(([id])=>id),['kept','cut','new']);
  assert.ok(c.writes.every(size=>size<1000));
});
