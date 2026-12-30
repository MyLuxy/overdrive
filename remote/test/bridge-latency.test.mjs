import test from 'node:test';
import assert from 'node:assert/strict';
import {createBridge} from '../service/bridge.js';
const quiet={emit(){},error(){}};
// Only a console with a linked device keeps its connection.
const saved={relay:{token:'test'},'paired-device':{linked:true,name:'Phone'}},linked=[{id:'phone',name:'Phone'}];
async function until(check){for(let i=0;i<100&&!check();i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(check());}

test('completed commands flush immediately, then resume idle cadence without executing twice',async()=>{
  let wake,executed=0;const delays=[],exchanges=[];
  const bridge=createBridge({random:()=>0,origin:'https://relay.invalid',diagnostics:quiet,
    store:{get:key=>saved[key]||null,set(){}},
    dispatcher:{snapshot:()=>({}),async dispatch(task){executed++;return {id:task.id,ok:true,value:{games:[]}};}},
    delay:ms=>{delays.push(ms);return new Promise(resolve=>{wake=resolve;});},
    http:{async request(url,options){
      const body=JSON.parse(options.body||'{}');let response={devices:linked};
      if(url.endsWith('/exchange')){exchanges.push(body);response={commands:exchanges.length===1?[{id:'one',method:'catalog.home',args:{}}]:[],devices:linked};}
      return {ok:true,status:200,json:async()=>response};
    }}});
  bridge.start();
  try{
    await until(()=>delays.length===1);assert.equal(delays[0],0);assert.equal(executed,1);
    wake();await until(()=>delays.length===2);
    assert.equal(delays[1],2000);assert.equal(executed,1);
    assert.equal(exchanges[1].results[0].id,'one');
    assert.equal(exchanges[0].wait,true);
    wake();await until(()=>delays.length===3);assert.equal(exchanges[2].results.length,0);assert.equal(delays[2],2000);
  }finally{bridge.stop();wake?.();}
});

test('a completed long wait already supplies the idle delay; old relays keep the two-second fallback',async()=>{
  let wake;const delays=[];
  const bridge=createBridge({random:()=>0,origin:'https://relay.invalid',diagnostics:quiet,
    store:{get:key=>saved[key]||null,set(){}},dispatcher:{snapshot:()=>({})},
    delay:ms=>{delays.push(ms);return new Promise(resolve=>{wake=resolve;});},
    http:{async request(){return {ok:true,status:200,json:async()=>({commands:[],devices:linked,waited:true})};}}});
  bridge.start();try{await until(()=>delays.length===1);assert.equal(delays[0],0);}finally{bridge.stop();wake?.();}
});
test('bridge publishes the canonical listing once and sends later snapshot deltas without blocking actions',async()=>{
  let wake;const exchanges=[],publications=[],delays=[];
  const revision='a'.repeat(64),snapshot={protocol:1,version:'test',jobs:[],drives:[]};
  const bridge=createBridge({random:()=>0,origin:'https://relay.invalid',diagnostics:quiet,store:{get:key=>saved[key]||null,set(){}},
    dispatcher:{snapshot:()=>snapshot,catalogueManifest:()=>({revision,rows:[]})},
    delay:ms=>{delays.push(ms);return new Promise(resolve=>{wake=resolve;});},
    http:{async request(url,options){let reply={devices:linked};const body=JSON.parse(options.body||'{}');
      if(url.endsWith('/exchange')){exchanges.push(body);reply={commands:[],devices:linked,catalogueSupported:true,catalogueReady:body.catalogue===revision,snapshotRevision:revision};}
      if(url.endsWith('/catalogue')){publications.push(body);reply={ready:true,revision};}
      return {ok:true,status:200,json:async()=>reply};}}});
  bridge.start();try{
    await until(()=>delays.length===1&&publications.length===1);wake();await until(()=>delays.length===2);
    assert.equal(publications.length,1);assert.equal(exchanges[0].idleWait,true);assert.equal(exchanges[0].snapshot.protocol,1);
    assert.equal(exchanges[1].snapshot,undefined);assert.equal(exchanges[1].delta.base,revision);assert.equal(exchanges[1].catalogue,revision);
  }finally{bridge.stop();wake?.();}
});

test('a failed result upload retains the result and uses backoff rather than spinning',async()=>{
  let wake,executed=0;const delays=[],exchanges=[];
  const bridge=createBridge({random:()=>0,origin:'https://relay.invalid',diagnostics:quiet,store:{get:key=>saved[key]||null,set(){}},
    dispatcher:{snapshot:()=>({}),async dispatch(task){executed++;return {id:task.id,ok:true,value:1};}},
    delay:ms=>{delays.push(ms);return new Promise(resolve=>{wake=resolve;});},
    http:{async request(url,options){
      let response={devices:linked};
      if(url.endsWith('/exchange')){
        exchanges.push(JSON.parse(options.body));
        if(exchanges.length===2)return {ok:false,status:503};
        response={commands:exchanges.length===1?[{id:'one'}]:[],devices:linked};
      }
      return {ok:true,status:200,json:async()=>response};
    }}});
  bridge.start();
  try{
    await until(()=>delays.length===1);wake();await until(()=>delays.length===2);assert.equal(delays[1],4000);
    wake();await until(()=>delays.length===3);assert.equal(exchanges[2].results[0].id,'one');assert.equal(executed,1);assert.equal(delays[2],2000);
  }finally{bridge.stop();wake?.();}
});
