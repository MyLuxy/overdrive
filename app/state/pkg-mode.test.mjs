import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

// The module with a settings file in memory, as the app and the service each load it.
const code=readFileSync(new URL('./saved-choice.js',import.meta.url),'utf8').replace(/^import .*$/gm,'').replace(/^export .*$/m,"const {get,set}=savedChoice('pkgMode',['ask','overdrive','console']);return {pkgMode:get,setPkgMode:set};");
const open=(disk,write=true)=>new Function('loadList','saveList','useState','useEffect',code)(
  ()=>({...disk.settings}),(_name,_what,next)=>{if(write)disk.settings=next;},()=>[],()=>{});

test('a choice remembered by the service is followed by an open app, and the other way round',()=>{
  const disk={settings:{language:'it'}},app=open(disk),service=open(disk);
  assert.equal(app.pkgMode(),'ask');
  service.setPkgMode('console');
  assert.equal(app.pkgMode(),'console');
  app.setPkgMode('ask');
  assert.equal(service.pkgMode(),'ask');
  service.setPkgMode('console');
  assert.deepEqual(disk.settings,{language:'it',pkgMode:'console'},'the other settings stay');
});

test('a choice that could not be saved still holds until the app closes',()=>{
  const app=open({settings:{}},false);
  app.setPkgMode('overdrive');
  assert.equal(app.pkgMode(),'overdrive');
});
