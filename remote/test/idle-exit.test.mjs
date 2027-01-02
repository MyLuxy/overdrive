import test from 'node:test';
import assert from 'node:assert/strict';
import {createIdleExit,IDLE_MS} from '../service/idle-exit.js';

function fixture(){
  const f={time:1_000_000,busy:false,open:false,stops:0,jobs:[]};
  f.look=createIdleExit({busy:()=>f.busy,appOpen:()=>f.open,stop:()=>{f.stops++;},now:()=>f.time});
  f.run=ms=>{for(let t=0;t<ms;t+=15e3){f.time+=15e3;f.look(f.jobs);}};
  f.look(f.jobs);return f;
}
test('ends once after the idle time with the app closed, and not before',()=>{
  const f=fixture();f.run(IDLE_MS-15e3);assert.equal(f.stops,0);f.run(15e3);assert.equal(f.stops,1);f.run(IDLE_MS*3);assert.equal(f.stops,1);
});
test('stays while the app is open, and waits the whole time again after it closes',()=>{
  const f=fixture();f.open=true;f.run(IDLE_MS*4);assert.equal(f.stops,0);
  f.open=false;f.run(IDLE_MS-15e3);f.open=true;f.run(15e3);f.open=false;f.run(IDLE_MS);assert.equal(f.stops,0);f.run(15e3);assert.equal(f.stops,1);
});
test('an unknown app state counts as open',()=>{
  for(const unknown of [null,undefined]){const f=fixture();f.open=unknown;f.run(IDLE_MS*4);assert.equal(f.stops,0);}
});
test('work keeps it: a busy service or any job that is not settled, unknown states included',()=>{
  const f=fixture();f.busy=true;f.run(IDLE_MS*4);assert.equal(f.stops,0);f.busy=false;
  for(const state of ['queued','resolving','connecting','downloading','verifying','extracting','installing','pausing','removing','something-new',undefined]){
    f.jobs=[{state}];f.run(IDLE_MS*2);assert.equal(f.stops,0,String(state));
  }
});
test('settled jobs do not keep it',()=>{
  for(const state of ['paused','failed','awaiting-browser','downloaded','installed','extracted','installer-required']){
    const f=fixture();f.jobs=[{state}];f.look(f.jobs);f.run(IDLE_MS+15e3);assert.equal(f.stops,1,state);
  }
});
test('a clock set back or a long job starts the wait again',()=>{
  const f=fixture();f.run(IDLE_MS-15e3);f.time-=3600e3;f.look(f.jobs);f.run(IDLE_MS-15e3);assert.equal(f.stops,0);f.run(15e3);assert.equal(f.stops,1);
});
