import test from 'node:test';
import assert from 'node:assert/strict';
import {createRemoteServer} from '../server.mjs';
const quiet={emit(){},error(){}};

test('HTTP wait query delivers a result when the console uploads it, with no-store headers',async()=>{
  const server=createRemoteServer({diagnostics:quiet,httpDiagnostics:quiet});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const request=async(path,body,token)=>{
    const response=await fetch(origin+'/api/remote/'+path,{method:body===undefined?'GET':'POST',
      headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)})});
    assert.equal(response.status,200);return response.json();
  };
  try{
    const console=await request('consoles',{protocol:1});
    const snapshot={protocol:1,version:'1.1.4',name:'PS5',drives:[],jobs:[]};
    await request('console/exchange',{snapshot,results:[]},console.token);
    const code=await request('console/pair',{},console.token),claim=await request('pair',{code:code.code});
    const device=await request('pair/status',claim);
    await request('device/command',{id:'one',method:'catalog.home',args:{}},device.token);
    let entered;const ready=new Promise(resolve=>{entered=resolve;});
    server.on('request',req=>{if(req.url.includes('result/one?wait=1'))entered();});
    const waiting=fetch(origin+'/api/remote/device/result/one?wait=1',{headers:{authorization:'Bearer '+device.token}});
    await ready;
    await request('console/exchange',{snapshot,results:[{id:'one',ok:true,value:{games:[]}}]},console.token);
    const response=await waiting;assert.equal(response.headers.get('cache-control'),'no-store');
    assert.deepEqual((await response.json()).result,{ok:true,value:{games:[]}});
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
