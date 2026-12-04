import test from 'node:test';
import assert from 'node:assert/strict';
import {gameCard,cataloguePage} from '../catalogue.js';
import {createDispatcher} from '../service/dispatcher.js';

test('dual-platform cards and filters retain both editions without flattening sources',async()=>{
 const ps4={id:'CUSA12345',title:'Both editions',platform:'ps4',platforms:['ps4','ps5'],genres:[],releases:[{id:'same',platform:'ps4',url:'https://private.invalid/secret'}]};
 const ps5={...ps4,id:'PPSA12345',platform:'ps5',releases:[{id:'same',platform:'ps5'},{id:'wrong',platform:'ps4'}]};
 assert.deepEqual(gameCard(ps4).platforms,['ps4','ps5']);
 assert.equal(cataloguePage([ps4],{platform:'ps5'}).total,1);
 const games=[ps4,ps5],jobs=[];
 const dispatcher=createDispatcher({queue:{snapshot:()=>jobs,enqueue(game,release){jobs.push({id:String(jobs.length),gameId:game.id,state:'queued',source:release.id});return jobs.at(-1).id;}},
 listGames:()=>[ps4],getGame:id=>games.find(g=>g.id===id),editionsOf:()=>games,storageRoots:()=>['/data'],freeBytes:()=>1000,driveName:()=>'',journal:new Map(),diagnostics:{emit(){},error(){}}});
 let serial=0;const call=(method,args)=>dispatcher.dispatch({id:String(++serial),method,args});
 const detail=(await call('catalog.game',{id:ps4.id})).value;
 assert.deepEqual(detail.editions,[{id:ps4.id,platform:'ps4'},{id:ps5.id,platform:'ps5'}]);
 assert.equal(detail.releases.length,1);assert.equal(detail.releases[0].gameId,ps4.id);assert.equal(JSON.stringify(detail).includes('secret'),false);
 const enqueue=(gameId,platform,releaseId='same',listingId=ps4.id)=>call('downloads.enqueue',{gameId,platform,releaseId,listingId,root:'/data'});
 assert.equal((await enqueue(ps5.id,'ps4')).ok,false);
 assert.equal((await enqueue(ps5.id,'ps5','wrong')).ok,false);
 assert.equal((await enqueue(ps5.id,'ps5','same','unrelated')).ok,false);
 assert.equal(jobs.length,0);
 assert.equal((await enqueue(ps5.id,'ps5')).ok,true);assert.equal(jobs[0].gameId,ps5.id);
 assert.equal((await enqueue(ps4.id,'ps4')).ok,true);assert.equal(jobs.length,2);
});
