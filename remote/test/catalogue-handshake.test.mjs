import test from 'node:test';
import assert from 'node:assert/strict';
import {createRelay} from '../relay.mjs';
import {createBridge} from '../service/bridge.js';
import {createSharedCatalogue} from '../shared-catalogue.mjs';
import {catalogueListing,catalogueDigest} from '../catalogue-manifest.js';

const quiet={emit(){},error(){}};
const manifestOf=name=>{const rows=catalogueListing(Array.from({length:150},(_,i)=>({id:`${name}${i}`,title:`${name} ${i}`,platform:'ps5',providers:[],formats:['pkg']})));
  return {rows,revision:catalogueDigest(JSON.stringify(rows))};};
// The real console service against the real relay, with every long wait shortened.
async function run(manifests,ms){
  const origin='https://relay.invalid',relay=createRelay({origin,diagnostics:quiet}),calls=[],bridges=[];
  manifests.forEach((manifest,index)=>{
    const values=new Map();
    bridges.push(createBridge({origin,diagnostics:quiet,store:{get:key=>values.get(key)||null,set:(key,value)=>values.set(key,value)},
      delay:wait=>new Promise(resolve=>setTimeout(resolve,Math.min(wait,20))),
      dispatcher:{snapshot:()=>({protocol:1,version:'test',jobs:[],drives:[]}),catalogueManifest:()=>manifest},
      http:{async request(url,options){
        const path=new URL(url).pathname,body=JSON.parse(options.body||'{}');
        await new Promise(resolve=>setTimeout(resolve,2));
        try{
          const value=await relay.dispatch({method:options.method,path,headers:{authorization:options.headers.Authorization},body,ip:'10.0.0.'+index,waitMs:40});
          // On the console an idle exchange waits seconds, so the next one follows at once.
          if(path.endsWith('/exchange'))value.waited=true;
          calls.push({index,path,body,value});return {ok:true,status:200,headers:{date:new Date().toUTCString()},json:async()=>JSON.parse(JSON.stringify(value))};
        }catch(error){calls.push({index,path,body,error});return {ok:false,status:error.status||500};}
      }}}));
  });
  // A phone linked to each: a console without one keeps no connection.
  for(const [index,bridge] of bridges.entries()){
    const code=await bridge.pair(),claim=await relay.dispatch({method:'POST',path:'/api/remote/pair',body:{code:code.code,name:'Phone'},ip:'10.1.0.'+index});
    await relay.dispatch({method:'POST',path:'/api/remote/pair/status',body:claim,ip:'10.1.0.'+index});
  }
  bridges.forEach(bridge=>bridge.start());
  await new Promise(resolve=>setTimeout(resolve,ms));
  bridges.forEach(bridge=>bridge.stop());await relay.close();
  const of=(index,name)=>calls.filter(call=>call.index===index&&call.path.endsWith(name));
  return {calls,of};
}

test('a console publishes its catalogue once even when the upload finishes during a waiting exchange',async()=>{
  const {of}=await run([manifestOf('a')],900);
  const exchanges=of(0,'/exchange'),uploads=of(0,'/catalogue');
  assert.ok(exchanges.length>8,`only ${exchanges.length} exchanges`);
  assert.equal(uploads.length,3,'one opening request and two pages');
  assert.equal(exchanges.at(-1).value.catalogueReady,true);
});
test('seven catalogue versions in use at once all stay available',()=>{
  const shared=createSharedCatalogue(),manifests=['a','b','c','d','e','f','g'].map(manifestOf);
  for(const {revision,rows} of manifests){
    let status;
    for(let offset=0;offset<rows.length;offset+=100)status=shared.upload(revision,{revision,total:rows.length,offset,rows:rows.slice(offset,offset+100)});
    assert.equal(status.ready,true);
  }
  assert.ok(manifests.every(manifest=>shared.has(manifest.revision)));
});
