import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHandoff} from '../handoff.mjs';
import WebSocket,{WebSocketServer} from 'ws';
test('handoff holds POSTs, forwards each exactly once and discards disconnected requests',async()=>{
  let ready=false;const received=[];
  const upstream=createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);received.push(Buffer.concat(chunks).toString());res.end('{"ok":true}');});
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const proxy=createHandoff({ready:()=>ready,port:upstream.address().port});
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+proxy.address().port+'/api/remote/pair';
  try{
    const cancelled=new AbortController();const gone=fetch(url,{method:'POST',body:'cancelled',signal:cancelled.signal}).catch(()=>{});
    const waiting=fetch(url,{method:'POST',body:'single-post'});
    await new Promise(resolve=>setTimeout(resolve,40));assert.deepEqual(received,[]);
    cancelled.abort();await gone;await new Promise(resolve=>setTimeout(resolve,40));ready=true;
    assert.equal((await waiting).status,200);assert.deepEqual(received,['single-post']);
  }finally{proxy.closeAllConnections();upstream.closeAllConnections();await Promise.all([new Promise(resolve=>proxy.close(resolve)),new Promise(resolve=>upstream.close(resolve))]);}
});

test('handoff holds WebSocket upgrades and forwards the authenticated header and frames once',async()=>{
  let ready=false;const received=[];const upstream=createServer();const sockets=new WebSocketServer({server:upstream,perMessageDeflate:false});
  sockets.on('connection',(socket,req)=>{assert.match(req.headers['sec-websocket-protocol'],/overdrive-v1/);socket.on('message',value=>{received.push(value.toString());socket.send(value.toString());});});
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const proxy=createHandoff({ready:()=>ready,port:upstream.address().port});await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const socket=new WebSocket('ws://127.0.0.1:'+proxy.address().port+'/api/remote/device/socket',['overdrive-v1','synthetic']);
  try{
    let opened=false;const connected=new Promise((resolve,reject)=>{socket.on('open',()=>{opened=true;resolve();});socket.on('error',reject);});
    await new Promise(resolve=>setTimeout(resolve,30));assert.equal(opened,false);ready=true;await connected;
    const echoed=new Promise(resolve=>socket.once('message',value=>resolve(value.toString())));socket.send('once');assert.equal(await echoed,'once');assert.deepEqual(received,['once']);
  }finally{socket.terminate();for(const peer of sockets.clients)peer.terminate();proxy.closeAllConnections();upstream.closeAllConnections();await Promise.all([new Promise(resolve=>proxy.close(resolve)),new Promise(resolve=>upstream.close(resolve))]);sockets.close();}
});
test('handoff does not stack a second long wait and preserves console results',async()=>{
  const seen=[];const upstream=createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);seen.push({url:req.url,body:chunks.length?JSON.parse(Buffer.concat(chunks).toString()):null});res.end('{}');});
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));const proxy=createHandoff({ready:()=>true,port:upstream.address().port});await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+proxy.address().port;
  try{
    await fetch(origin+'/api/remote/device/state?wait=1&since=revision');
    const body={snapshot:{protocol:1},results:[{id:'one',ok:true,value:{ok:true}}],wait:true};
    await fetch(origin+'/api/remote/console/exchange',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal(new URL(seen[0].url,origin).searchParams.has('wait'),false);assert.equal(seen[1].body.wait,false);assert.deepEqual(seen[1].body.results,body.results);assert.deepEqual(seen[1].body.snapshot,body.snapshot);
  }finally{proxy.closeAllConnections();upstream.closeAllConnections();await Promise.all([new Promise(resolve=>proxy.close(resolve)),new Promise(resolve=>upstream.close(resolve))]);}
});
