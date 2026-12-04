// Temporary loopback-only queue used during a single-writer relay migration.
// It buffers new requests while the old process drains. It never retries an
// upstream request, so pairing and other POSTs cannot be duplicated by handoff.
import {createServer,request} from 'node:http';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export function createHandoff({ready,port=4330,holdMs=12000}={}){
  const pending=new Set();
  const upgrades=new Set();
  const eventStreams=new Set();
  const release=setInterval(()=>{if(ready())for(const resume of [...pending])resume();},20);release.unref();
  async function wait(stream){
    if(ready())return;if(pending.size>=24000)throw Object.assign(new Error(),{status:503});
    await new Promise((resolve,reject)=>{
      let finished=false;const cancelled=()=>done();
      const done=error=>{if(finished)return;finished=true;clearTimeout(timer);stream.removeListener('close',cancelled);pending.delete(resume);error?reject(error):resolve();};
      const resume=()=>done(),timer=setTimeout(()=>done(Object.assign(new Error(),{status:503})),holdMs);
      pending.add(resume);stream.once('close',cancelled);if(stream.destroyed)done();
    });
  }
  const server=createServer(async(req,res)=>{
    if(!req.url.startsWith('/api/remote/')){res.writeHead(404);res.end();return;}
    let upstream;
    const abort=()=>upstream?.destroy();res.once('close',abort);
    try{
      const chunks=[];let bytes=0;
      for await(const chunk of req){bytes+=chunk.length;if(bytes>1024*1024)throw Object.assign(new Error(),{status:413});chunks.push(chunk);}
      await wait(res);
      if(res.destroyed)return;
      const url=new URL(req.url,'http://relay.invalid');
      if(url.pathname==='/api/remote/device/state'||url.pathname.startsWith('/api/remote/device/result/'))url.searchParams.delete('wait');
      let payload=Buffer.concat(chunks);
      // Requests already waited at the gate. Do not start a second long wait
      // and exceed the browser/native deadline; preserve snapshots and results.
      if(url.pathname==='/api/remote/console/exchange'&&req.method==='POST'){
        try{const body=JSON.parse(payload.toString());body.wait=false;payload=Buffer.from(JSON.stringify(body));}catch{}
      }
      const headers={...req.headers,host:'127.0.0.1:'+port,connection:'close',...(req.method==='POST'?{'content-length':payload.length}:{})};delete headers['transfer-encoding'];
      upstream=request({hostname:'127.0.0.1',port,path:url.pathname+url.search,method:req.method,headers},response=>{
        if(url.pathname==='/api/remote/device/events'){eventStreams.add(res);res.once('close',()=>eventStreams.delete(res));}
        res.writeHead(response.statusCode,response.headers);response.pipe(res);
        response.on('error',()=>res.destroy());
      });
      upstream.setTimeout(30000,()=>upstream.destroy());
      upstream.on('error',()=>{if(!res.headersSent){res.writeHead(502);res.end();}else res.destroy();});
      upstream.end(payload);
    }catch(error){if(!res.destroyed){res.writeHead(error.status||503);res.end();}}
  });
  server.on('upgrade',async(req,socket,head)=>{
    upgrades.add(socket);socket.on('error',()=>{});socket.once('close',()=>upgrades.delete(socket));
    if(req.url!=='/api/remote/device/socket'){socket.destroy();return;}
    let upstream,peer;socket.once('close',()=>{upstream?.destroy();peer?.destroy();});
    try{
      await wait(socket);if(socket.destroyed)return;
      upstream=request({hostname:'127.0.0.1',port,path:req.url,headers:{...req.headers,host:'127.0.0.1:'+port}});
      upstream.on('upgrade',(response,connected,first)=>{
        peer=connected;peer.on('error',()=>socket.destroy());
        upstream.setTimeout(0);peer.setTimeout(0);
        const headers=Object.entries(response.headers).map(([name,value])=>name+': '+value).join('\r\n');
        socket.write('HTTP/1.1 101 Switching Protocols\r\n'+headers+'\r\n\r\n');
        if(first.length)socket.write(first);if(head.length)peer.write(head);
        socket.pipe(peer).pipe(socket);
      });
      upstream.on('response',response=>{response.resume();socket.end('HTTP/1.1 '+response.statusCode+' Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');});
      upstream.on('error',()=>socket.destroy());upstream.setTimeout(15000,()=>upstream.destroy());upstream.end();
    }catch{socket.destroy();}
  });
  const close=server.closeAllConnections.bind(server);server.closeAllConnections=()=>{for(const socket of upgrades)socket.destroy();close();};
  server.closeUpgradeConnections=()=>{for(const socket of upgrades)socket.destroy();for(const response of eventStreams)response.destroy();};
  server.on('close',()=>{clearInterval(release);for(const resume of [...pending])resume();});
  return server;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const marker=process.argv[2];if(!marker)throw new Error('A private readiness marker is required.');
  const server=createHandoff({ready:()=>existsSync(marker)});server.listen(4331,'127.0.0.1');
  process.on('SIGUSR2',()=>server.closeUpgradeConnections());
}
