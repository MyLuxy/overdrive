import test from 'node:test';
import assert from 'node:assert/strict';
import {createBridge} from '../service/bridge.js';
const quiet={emit(){},error(){}};
async function until(check){for(let i=0;i<100&&!check();i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(check());}

test('completed commands flush immediately, then resume idle cadence without executing twice',async()=>{
  let wake,executed=0;const delays=[],exchanges=[];
  const bridge=createBridge({origin:'https://relay.invalid',diagnostics:quiet,
    store:{get:key=>key==='relay'?{token:'test'}:null,set(){}},
    dispatcher:{snapshot:()=>({}),async dispatch(task){executed++;return {id:task.id,ok:true,value:{games:[]}};}},
    delay:ms=>{delays.push(ms);return new Promise(resolve=>{wake=resolve;});},
    http:{async request(url,options){
      const body=JSON.parse(options.body||'{}');let response={devices:[]};
      if(url.endsWith('/exchange')){exchanges.push(body);response={commands:exchanges.length===1?[{id:'one',method:'catalog.home',args:{}}]:[],devices:[]};}
      return {ok:true,status:200,json:async()=>response};
    }}});
  bridge.start();
  try{
    await until(()=>delays.length===1);assert.equal(delays[0],0);assert.equal(executed,1);
    wake();await until(()=>delays.length===2);
    assert.equal(delays[1],2000);assert.equal(executed,1);
    assert.equal(exchanges[1].results[0].id,'one');
    wake();await until(()=>delays.length===3);assert.equal(exchanges[2].results.length,0);assert.equal(delays[2],2000);
  }finally{bridge.stop();wake?.();}
});

test('a failed result upload retains the result and uses backoff rather than spinning',async()=>{
  let wake,executed=0;const delays=[],exchanges=[];
  const bridge=createBridge({origin:'https://relay.invalid',diagnostics:quiet,store:{get:key=>key==='relay'?{token:'test'}:null,set(){}},
    dispatcher:{snapshot:()=>({}),async dispatch(task){executed++;return {id:task.id,ok:true,value:1};}},
    delay:ms=>{delays.push(ms);return new Promise(resolve=>{wake=resolve;});},
    http:{async request(url,options){
      let response={devices:[]};
      if(url.endsWith('/exchange')){
        exchanges.push(JSON.parse(options.body));
        if(exchanges.length===2)return {ok:false,status:503};
        response={commands:exchanges.length===1?[{id:'one'}]:[],devices:[]};
      }
      return {ok:true,status:200,json:async()=>response};
    }}});
  bridge.start();
  try{
    await until(()=>delays.length===1);wake();await until(()=>delays.length===2);assert.equal(delays[1],4000);
    wake();await until(()=>delays.length===3);assert.equal(exchanges[2].results[0].id,'one');assert.equal(executed,1);assert.equal(delays[2],2000);
  }finally{bridge.stop();wake?.();}
});
