import {createServer} from 'node:http';
import {readFileSync,realpathSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import {createRelay} from './relay.mjs';
import {createDiagnostics,diagnosticTrace,diagnosticRoute} from './diagnostics.js';
import {WebSocketServer} from 'ws';
import {createDisconnectSignal} from './disconnect.mjs';

const directory=dirname(fileURLToPath(import.meta.url));
const assets=new Map([
  ['/connect',['index.html','text/html; charset=utf-8']],
  ['/connect/',['index.html','text/html; charset=utf-8']],
  ['/connect/diagnostics.js',['../diagnostics.js','text/javascript; charset=utf-8']],
  ['/connect/app.js',['app.js','text/javascript; charset=utf-8']],
  ['/connect/style.css',['style.css','text/css; charset=utf-8']],
  ['/connect/approve',['approve.html','text/html; charset=utf-8']],
  ['/connect/approve.js',['approve.js','text/javascript; charset=utf-8']],
]);
export function createRemoteServer(options={}) {
  const relay=createRelay({asyncWrites:true,...options});
  const sockets=new Set(),websockets=new WebSocketServer({noServer:true,clientTracking:false,perMessageDeflate:false,maxPayload:1024,handleProtocols:protocols=>protocols.has('overdrive-v1')?'overdrive-v1':false});
  const network={upgrades:0,accepted:0,rejected:0,subscriptionErrors:0,connections:0};
  const diagnostics=options.httpDiagnostics||createDiagnostics('relay.http');
  const server=createServer(async(req,res)=>{
    const incoming=req.headers['x-overdrive-trace'];
    const requestId=typeof incoming==='string'&&/^[a-f0-9]{16}$/.test(incoming)?incoming:diagnosticTrace();
    const started=Date.now();let route='unknown';
    res.setHeader('X-Overdrive-Trace',requestId);
    res.once('finish',()=>diagnostics.emit('request.complete',{requestId,route,status:res.statusCode,durationMs:Date.now()-started},['console/exchange','device/state','device/result/:id','pair/status','pair/console-state','keyboard/sync','keyboard/watch','keyboard/write','static'].includes(route)?30000:0));
    req.once('aborted',()=>diagnostics.emit('request.aborted',{requestId,route,durationMs:Date.now()-started},30000));
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' https:; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const url=new URL(req.url,'http://relay.invalid'),path=url.pathname;
      route=diagnosticRoute(path);
      if(req.method==='GET' && assets.has(path)) {
        const [file,type]=assets.get(path);res.setHeader('Content-Type',type);
        return res.end(readFileSync(resolve(directory,'web',file)));
      }
      if(!path.startsWith('/api/remote/')){res.writeHead(404);return res.end();}
      if(!['GET','POST'].includes(req.method)) {res.writeHead(405,{'Allow':'GET, POST'});return res.end();}
      let body={};
      if(req.method==='POST') {
        if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw Object.assign(new Error('Use JSON.'),{status:415});
        let length=0;const chunks=[];
        for await(const chunk of req) {
          length+=chunk.length;
          if(length>1024*1024)throw Object.assign(new Error('Request too large.'),{status:413});
          chunks.push(chunk);
        }
        try {body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch {throw Object.assign(new Error('Invalid JSON.'),{status:400});}
      }
      // Do not trust visitor-supplied forwarding headers. A trusted local proxy may overwrite
      // X-Overdrive-Client-IP; accepting it requires explicit deployment configuration.
      const ip=options.trustProxy && req.socket.remoteAddress?.replace('::ffff:','')==='127.0.0.1'
        ? String(req.headers['x-overdrive-client-ip']||req.socket.remoteAddress) : req.socket.remoteAddress;
      const {signal,cancel}=createDisconnectSignal();res.once('close',cancel);
      if(req.method==='GET'&&path==='/api/remote/device/events'){
        let unsubscribe=()=>{},heartbeat;
        const send=(event,value)=>{
          if(res.destroyed)return;
          if(!res.headersSent){res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no'});res.flushHeaders();}
          if(res.writableLength>256*1024){res.destroy();return;}
          res.write('event: '+event+'\ndata: '+JSON.stringify(value)+'\n\n');if(event==='revoked'||event==='reconnect')res.end();
        };
        unsubscribe=await relay.subscribe({headers:req.headers,ip,signal,send});
        heartbeat=setInterval(()=>{if(!res.destroyed)res.write(': heartbeat\n\n');},15000);heartbeat.unref();
        const cleanup=()=>{clearInterval(heartbeat);unsubscribe();};res.once('close',cleanup);if(res.destroyed)cleanup();return;
      }
      // Consoles up to 1.2.0 drop any request after 30 seconds, connecting and sending included, so
      // their wait counts from its arrival. Later ones say they can hold it for longer (quietWait).
      const idleWait=()=>body.quietWait===true?60000:body.idleWait===true?Math.max(1000,25000-(Date.now()-started)):10000;
      let result;
      try{result=await relay.dispatch({method:req.method,path,headers:req.headers,body,ip,requestId,signal,
        since:url.searchParams.get('since'),
        waitMs:(req.method==='GET'&&url.searchParams.get('wait')==='1'&&(path.startsWith('/api/remote/device/result/')||path==='/api/remote/device/state')||
          req.method==='POST'&&body.wait===true&&['/api/remote/console/exchange','/api/remote/keyboard/watch'].includes(path))?idleWait():0});}
      finally{res.removeListener('close',cancel);}
      if(res.destroyed)return;
      res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(result));
    }catch(error){
      if(res.destroyed)return;
      // No request bodies, bearer credentials, provider URLs or native exceptions in server logs.
      const status=error.status||500;
      diagnostics.error('request.failed',error,{requestId,route,status,durationMs:Date.now()-started});
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify({error:status>=500?'The connection service is unavailable.':error.message,requestId}));
    }
  });
  let closed;server.relayClosed=new Promise(resolve=>{closed=resolve;});
  const heartbeat=setInterval(()=>{
    const time=Date.now();let queued=0;
    for(const socket of sockets){
      queued+=socket.bufferedAmount;
      if(queued>16*1024*1024&&socket.bufferedAmount){socket.terminate();continue;}
      if(time<socket.linkNextPing)continue;
      if(!socket.linkAlive){socket.terminate();continue;}socket.linkAlive=false;socket.linkNextPing=time+15000;socket.ping();
    }
  },1000);heartbeat.unref();
  server.on('close',()=>{clearInterval(heartbeat);relay.close().then(closed,closed);});
  // Keep the HTTP upgrade request out of the long-lived connection closures.
  function attachSocket(ws,headers,ip){
    network.accepted++;
    sockets.add(ws);ws.linkAlive=true;ws.linkNextPing=Date.now()+1000+Math.random()*15000;let unsubscribe=()=>{};
    ws.on('error',()=>{});ws.on('close',()=>{sockets.delete(ws);unsubscribe();});
    relay.subscribe({headers,ip,send:(event,value)=>{
      if(ws.readyState!==1)return;if(ws.bufferedAmount>256*1024){ws.terminate();return;}
      ws.send(JSON.stringify({event,value}));if(event==='revoked'||event==='reconnect')ws.close(1000);
    }}).then(close=>{unsubscribe=close;if(ws.readyState!==1)close();}).catch(()=>{network.subscriptionErrors++;if(ws.readyState===1)ws.send(JSON.stringify({event:'revoked',value:{}}));ws.close(1008);});
    ws.on('pong',()=>{ws.linkAlive=true;});
  }
  server.on('upgrade',async(req,socket,head)=>{
    network.upgrades++;
    socket.on('error',()=>{});
    try{
      const url=new URL(req.url,'http://relay.invalid'),origin=options.origin||'https://overdriveps5.dev';
      if(url.pathname!=='/api/remote/device/socket'||url.search||req.headers.origin!==origin)throw new Error();
      const protocols=String(req.headers['sec-websocket-protocol']||'').split(',').map(value=>value.trim());
      if(!protocols.includes('overdrive-v1'))throw new Error();
      const secret=protocols.find(value=>/^[A-Za-z0-9_-]{43}$/.test(value));if(secret)req.headers.authorization='Bearer '+secret;
      const ip=options.trustProxy&&req.socket.remoteAddress?.replace('::ffff:','')==='127.0.0.1'?String(req.headers['x-overdrive-client-ip']||req.socket.remoteAddress):req.socket.remoteAddress;
      await relay.dispatch({method:'GET',path:'/api/remote/device/state',headers:req.headers,ip});
      if(socket.destroyed)return;
      websockets.handleUpgrade(req,socket,head,ws=>attachSocket(ws,req.headers,ip));
    }catch{network.rejected++;if(!socket.destroyed)socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');}
  });
  const closeConnections=server.closeAllConnections.bind(server);
  server.closeAllConnections=()=>{for(const socket of sockets)socket.terminate();closeConnections();};
  server.drainConnections=()=>{relay.drain();setTimeout(()=>{for(const socket of sockets)socket.terminate();},1000).unref();};
  server.on('connection',socket=>{network.connections++;socket.once('close',()=>network.connections--);});
  server.relayStats=()=>({...relay.stats(),network:{...network,sockets:sockets.size}});
  // nginx retires idle pooled upstreams after 30s. Keep Node's side alive
  // longer, including a buffer, to avoid a close/reuse race on POST requests.
  server.keepAliveTimeout=65000;server.keepAliveTimeoutBuffer=5000;
  server.requestTimeout=30000;server.headersTimeout=10000;server.maxConnections=24000;
  return server;
}
if(process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1])===fileURLToPath(import.meta.url)) {
  const origin=process.env.OVERDRIVE_PUBLIC_ORIGIN||'https://overdriveps5.dev';
  if(new URL(origin).protocol!=='https:')throw new Error('Public origin must use HTTPS.');
  const file=process.env.OVERDRIVE_RELAY_STORE||resolve(directory,'.local/relay.json');
  // Removes the consoles that have not connected for this many days: "30,60" is 30 with no linked device and
  // 60 with one. Only once nearly everyone has 1.2.1: earlier versions cannot register again by themselves.
  const days=/^(\d+),(\d+)$/.exec(process.env.OVERDRIVE_RELAY_CLEANUP_DAYS||'');
  if(process.env.OVERDRIVE_RELAY_CLEANUP_DAYS&&(!days||Number(days[1])<30||Number(days[2])<30))throw new Error('OVERDRIVE_RELAY_CLEANUP_DAYS must be two numbers of 30 or more, as "30,60".');
  const cleanup=days?{unlinkedDays:Number(days[1]),linkedDays:Number(days[2])}:null;
  const server=createRemoteServer({origin,file,cleanup,sqliteFile:process.env.OVERDRIVE_RELAY_SQLITE||file+'.sqlite',trustProxy:process.env.OVERDRIVE_TRUST_PROXY==='1'});
  // overdrive-drain-signal: deployments close streams before stopping a writer.
  process.on('SIGUSR2',()=>server.drainConnections());
  server.requestTimeout=30000;server.headersTimeout=10000;
  // Long waits occupy sockets, not busy workers. Keep a finite connection guard
  // without retaining the old 64-socket ceiling for all paired users combined.
  server.maxConnections=24000;
  const port=Number(process.env.PORT||4330),host=process.env.HOST||'127.0.0.1';
  server.listen(port,host,()=>console.log(`Overdrive remote relay listening on ${host}:${port}`));
}
