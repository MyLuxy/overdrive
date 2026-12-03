import assert from 'node:assert/strict';
import test from 'node:test';
import {Packages,Platform} from './native.js';

test('service and package helper consume one shared poll without losing each other’s results',{timeout:2000},async()=>{
  let polls=0;
  globalThis.__ps5ReactNative={headless:true,platform:'ps5',packages:{
    startService:()=>11,startHelper:()=>12,
    pollHelper:()=>{polls++;return polls===1?[{id:11,state:'ready',port:0},{id:12,state:'ready',port:41000}]:[];},
  }};
  try{
    const [service,helper]=await Promise.all([Packages.startService(),Packages.startHelper({secret:'test-control-secret'})]);
    assert.deepEqual(service,{port:0});assert.deepEqual(helper,{port:41000});assert.equal(polls,1);assert.equal(Platform.isHeadless,true);
  }finally{delete globalThis.__ps5ReactNative;}
});
test('a refused service start rejects only its own waiter',{timeout:2000},async()=>{
  let polls=0;
  globalThis.__ps5ReactNative={packages:{startService:()=>21,startHelper:()=>22,
    pollHelper:()=>++polls===1?[{id:21,state:'failed',error:'Loader unavailable'},{id:22,state:'ready',port:42000}]:[]}};
  try{
    const results=await Promise.allSettled([Packages.startService(),Packages.startHelper({secret:'test-control-secret'})]);
    assert.equal(results[0].status,'rejected');assert.match(results[0].reason.message,/Loader unavailable/);
    assert.deepEqual(results[1],{status:'fulfilled',value:{port:42000}});
  }finally{delete globalThis.__ps5ReactNative;}
});
