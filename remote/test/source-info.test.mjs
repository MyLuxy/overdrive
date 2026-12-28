import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {command,publicSnapshot} from '../protocol.js';
import {sourceInfo} from '../source-info.js';
import {gameDetail} from '../catalogue.js';
import {createDispatcher} from '../service/dispatcher.js';
import {isDlc,isPatchOnly} from '../../app/state/release-sets.js';

const info=label=>sourceInfo({label});
test('a label says what the source holds, and an empty one says nothing',()=>{
  assert.deepEqual(info('USA 12.xx BackPort 4.xx - Akirabox'),{region:'USA',backport:true,firmware:'4.xx'});
  assert.deepEqual(info('USA 4.xx Base - Akirabox'),{kind:'game',region:'USA',firmware:'4.xx'});
  assert.deepEqual(info('EUR Update v1.12 BackPort 5.05 - Vikingfile'),{kind:'update',version:'1.12',region:'EUR',backport:true,firmware:'5.05'});
  assert.deepEqual(info('EUR Update v1.12 9.00+'),{kind:'update',version:'1.12',region:'EUR',firmware:'9.00'});
  assert.deepEqual(info('EUR Base (v1.02)'),{kind:'game',version:'1.02',region:'EUR'});
  assert.equal(info('USA 9.xx DLC').kind,'dlc');assert.equal(info('Game + DLC').kind,'game');
  assert.equal(info('VikingFile'),null);assert.equal(sourceInfo({}),null);
});
test('it reads every label of the catalogue as the app does',()=>{
  const folder=new URL('../../app/data/releases/',import.meta.url);let seen=0;
  const walk=value=>{
    if(Array.isArray(value))return value.forEach(walk);
    if(!value||typeof value!=='object')return;
    if(typeof value.label==='string'){
      seen++;const kind=sourceInfo(value)?.kind;
      if(isPatchOnly(value))assert.equal(kind,'files',value.label);
      else assert.equal(kind==='dlc',isDlc(value),value.label);
    }
    Object.values(value).forEach(walk);
  };
  for(const name of readdirSync(folder))if(name.endsWith('.json'))walk(JSON.parse(readFileSync(new URL(name,folder),'utf8')));
  assert.ok(seen>1000);
});
test('the details carry it without the label or the link',()=>{
  const release={id:'r',provider:'VikingFile',label:'EUR 9.xx Base',url:'https://secret.invalid/x'};
  const detail=gameDetail({id:'G',title:'G',platform:'ps5',releases:[release]});
  assert.deepEqual(detail.releases[0].info,{kind:'game',region:'EUR',firmware:'9.xx'});
  assert.ok(!JSON.stringify(detail).includes('secret'));
});
test('an expired background PKG is reported and Reconnect reaches the queue',async()=>{
  const job={id:'j',gameId:'G',title:'G',state:'installed',streamed:true,proxy:{expired:true,halted:{delivered:1,requests:1},origin:'https://secret.invalid/x'}},calls=[];
  const dispatcher=createDispatcher({queue:{snapshot:()=>[job],reconnect(id){calls.push(id);}},listGames:()=>[],getGame:()=>null,storageRoots:()=>[],freeBytes:()=>0,driveName:()=>'',journal:new Map(),diagnostics:{emit(){},error(){}}});
  const link=()=>dispatcher.snapshot().jobs[0].link;
  assert.equal(link(),'expired');assert.ok(!JSON.stringify(dispatcher.snapshot()).includes('secret'));
  assert.deepEqual(command({method:'downloads.reconnect',args:{id:'j'}}).args,{id:'j'});
  assert.equal((await dispatcher.dispatch({id:'1',method:'downloads.reconnect',args:{id:'j'}})).ok,true);assert.deepEqual(calls,['j']);
  job.reconnecting=true;assert.equal(link(),'reconnecting');delete job.reconnecting;
  job.proxy.refusal='failed';assert.equal(link(),'failed');delete job.proxy.refusal;
  delete job.proxy.expired;assert.equal(link(),'reconnected');
  delete job.proxy.halted;assert.equal(link(),undefined);
  assert.equal(publicSnapshot({protocol:1,jobs:[{id:'x',link:'https://a.invalid'}]}).jobs[0].link,undefined);
});
