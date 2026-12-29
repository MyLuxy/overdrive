import test from 'node:test';
import assert from 'node:assert/strict';
import {createPowerOff} from '../service/power-off.js';

const MIN=60e3;
function setup({on=true,jobs=[],accepted=true}={}){
  let time=1e9;const w={on,busy:false,off:0,warned:0,jobs,logs:[]};
  const look=createPowerOff({busy:()=>w.busy,enabled:()=>w.on,disable:()=>{w.on=false;},turnOff:()=>{w.off++;w.settingAtOff=w.on;return accepted;},warn:()=>{w.warned++;},log:line=>w.logs.push(line),now:()=>time});
  // The service looks every two seconds.
  w.wait=ms=>{for(let end=time+ms;time<end;){time+=2000;look(w.jobs);}};
  look(w.jobs);return w;
}
const job=(state,extra={})=>({id:'a',state,...extra});
const finish=(w,state='installed',extra)=>{w.busy=true;w.jobs=[job('downloading')];w.wait(10e3);w.busy=false;w.jobs=[job(state,extra)];};

test('a finished download warns after a minute and turns the console off a minute later, once',()=>{
  const w=setup();finish(w);
  w.wait(50e3);assert.equal(w.warned,0);
  w.wait(20e3);assert.equal(w.warned,1);assert.equal(w.off,0);
  w.wait(70e3);assert.equal(w.off,1);assert.equal(w.settingAtOff,false,'the setting is off before the console is');
  w.wait(10*MIN);assert.equal(w.off,1);assert.equal(w.warned,1);
});

test('nothing happens with the setting off, or when nothing finished since it was turned on',()=>{
  const off=setup({on:false});finish(off);off.wait(10*MIN);assert.equal(off.off,0);
  off.on=true;off.wait(10*MIN);assert.equal(off.off,0,'turned on after everything had finished');
  const idle=setup({jobs:[job('installed'),{id:'b',state:'failed'}]});idle.wait(30*MIN);assert.equal(idle.off+idle.warned,0);
});

test('it waits for everything still running, and a new download or the setting stops the countdown',()=>{
  const w=setup();finish(w);w.busy=true;w.wait(30*MIN);assert.equal(w.warned,0);
  w.busy=false;w.wait(70e3);assert.equal(w.warned,1);
  w.busy=true;w.wait(10e3);w.busy=false;w.wait(50e3);assert.equal(w.off,0,'the minute starts over');
  w.wait(20e3);assert.equal(w.warned,2);w.on=false;w.wait(10*MIN);assert.equal(w.off,0);
});

test('only a failed or paused download leaves the console on; a failure after a finished one does not',()=>{
  const failed=setup();finish(failed,'failed');failed.wait(10*MIN);assert.equal(failed.off,0);
  const paused=setup();finish(paused);paused.jobs=[...paused.jobs,{id:'b',state:'downloading'}];paused.busy=true;paused.wait(4e3);
  paused.jobs=[paused.jobs[0],{id:'b',state:'paused'}];paused.busy=false;paused.wait(10*MIN);assert.equal(paused.off,0);
  const both=setup();finish(both);both.jobs=[...both.jobs,{id:'b',state:'failed'}];both.wait(3*MIN);assert.equal(both.off,1);
});

test('a PKG the PS5 is still downloading keeps it on, until it is fetched and installed',()=>{
  const proxy={token:'t'},w=setup();finish(w,'installed',{streamed:true,proxied:true,proxy,message:'1%'});
  for(let i=2;i<40;i++){w.jobs=[job('installed',{streamed:true,proxied:true,proxy,message:i+'%'})];w.wait(5*MIN);}
  assert.equal(w.warned,0);
  w.jobs=[job('installed',{streamed:true,proxied:true,proxy:{...proxy,done:true},message:'done'})];
  w.wait(4*MIN);assert.equal(w.warned,0,'the console is still installing it');w.wait(4*MIN);assert.equal(w.off,1);
});

test('one that stopped moving counts for a quarter of an hour, one with no progress to read for good',()=>{
  const stuck=setup();finish(stuck,'installed',{streamed:true,proxied:true,proxy:{token:'t'},message:'3%'});
  stuck.wait(14*MIN);assert.equal(stuck.warned,0);stuck.wait(4*MIN);assert.equal(stuck.off,1);
  const direct=setup();finish(direct,'installed',{streamed:true});direct.wait(600*MIN);assert.equal(direct.off,0);
});

test('a PKG handed over in an earlier session does not keep the console on',()=>{
  const old=[{id:'x',state:'installed',streamed:true},{id:'y',state:'installed',streamed:true,proxied:true,proxy:{done:true}}];
  const w=setup({jobs:old});w.busy=true;w.jobs=[...old,job('downloading')];w.wait(4e3);w.busy=false;w.jobs=[...old,job('installed')];
  w.wait(3*MIN);assert.equal(w.off,1);
});

test('a console that refuses is logged and left on',()=>{
  const w=setup({accepted:false});finish(w);w.wait(10*MIN);assert.equal(w.off,1);assert.match(w.logs.at(-1),/did not accept/);
});

test('a download waiting for its scheduled time keeps the console on',()=>{
  const w=setup();finish(w);
  w.jobs=[...w.jobs,{id:'later',state:'scheduled',schedule:{}}];
  w.wait(10*MIN);assert.equal(w.off+w.warned,0);
  w.jobs=[w.jobs[0],{id:'later',state:'installed'}];
  w.wait(3*MIN);assert.equal(w.off,1,'once the scheduled one has finished too');
});

test('cancelling the scheduled download that held the console on does not turn it off',()=>{
  const w=setup();finish(w);
  w.jobs=[...w.jobs,{id:'later',state:'scheduled',schedule:{}}];
  w.wait(10*MIN);
  w.jobs=[w.jobs[0]];
  w.wait(10*MIN);assert.equal(w.off+w.warned,0);
});
