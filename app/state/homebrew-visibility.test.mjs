import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';
import {hiddenHomebrew} from './homebrew-visibility.js';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {FileSystem,Http}=await import('@ps5-react/core');
const record=(id,name)=>({id,titleid:id,name,status:'available',format:'zip',released:'2026-12-03',category:'utilities'});
const excluded=[record('PPSA11453','BlackBox'),record('PPSA98520','FuckDLPSTeam'),record('PPSA99000','ProsperoStore'),record('PPSA99059','Padrino Store')];
const allowed=[record('PPSA47989','ProsperoSunshine'),record('PPSA93475','Prospero Disk')];
const index={apps:[...excluded,...allowed]};
FileSystem.exists=path=>path.endsWith('/homebrew.json');
FileSystem.readFile=()=>JSON.stringify(index);
FileSystem.mkdir=()=>{};FileSystem.writeFile=()=>{};FileSystem.rename=()=>{};
let reads=0;
Http.request=async()=>{reads++;return {ok:true,json:async()=>index};};
const {getHomebrew,homebrewApps,loadDetails,refresh,relatedHomebrew}=await import('./homebrew.js');

test('cached homebrew hides only the selected IDs and excludes direct lookup and suggestions',()=>{
  assert.deepEqual(homebrewApps().map(app=>app.titleId).sort(),allowed.map(app=>app.titleid).sort());
  for(const item of excluded)assert.equal(getHomebrew('hb-'+item.id),undefined);
  const first=homebrewApps()[0];
  assert.ok(relatedHomebrew(first).every(app=>!hiddenHomebrew(app)));
  assert.equal(getHomebrew('hb-PPSA47989').title,'ProsperoSunshine');
});

test('refresh cannot reintroduce hidden IDs, including renamed listings',async()=>{
  const before=reads;
  index.apps=excluded.map(item=>({...item,name:'Renamed listing'})).concat(allowed);
  await refresh(true);assert.equal(reads,before+1);
  assert.deepEqual(homebrewApps().map(app=>app.titleId).sort(),allowed.map(app=>app.titleid).sort());
});

test('stale hidden entries cannot request details while unrelated apps remain visible',async()=>{
  const before=reads;
  for(const item of excluded){
    assert.equal(hiddenHomebrew(item),true);
    assert.equal(hiddenHomebrew({id:'hb-'+item.id}),true);
    await assert.rejects(loadDetails({id:'hb-'+item.id,titleId:item.titleid,homebrew:{apiId:item.id}}),/unavailable/);
  }
  assert.equal(reads,before,'hidden detail requests do not reach the catalogue API');
  assert.equal(hiddenHomebrew(record('PPSA99999','BlackBox tools')),false,'titles are not matched by substring');
  assert.equal(hiddenHomebrew(null),false);
});

test('every app filed under store is hidden, also one that is not listed by ID',async()=>{
  index.apps=[{...record('PPSA13099','NextPort Store'),category:'store'},...allowed];
  await refresh(true);
  assert.deepEqual(homebrewApps().map(app=>app.titleId).sort(),allowed.map(app=>app.titleid).sort());
  assert.equal(getHomebrew('hb-PPSA13099'),undefined);
});
