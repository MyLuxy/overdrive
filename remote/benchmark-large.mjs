// Synthetic-only benchmark. No public targets, console credentials or downloads.
import {fork} from 'node:child_process';
import {createServer,request,Agent} from 'node:http';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,rmSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {performance,monitorEventLoopDelay} from 'node:perf_hooks';
import {createRemoteServer} from './server.mjs';
import {catalogueRow,catalogueDigest} from './catalogue-manifest.js';
import {snapshotDelta} from './state-delta.js';
import WebSocket from 'ws';

const users=Number(process.env.LOAD_USERS||1000),duration=Number(process.env.LOAD_SECONDS||20),quiet={emit(){},error(){}};
if(!Number.isInteger(users)||users<1||users>5000||duration<5||duration>120)throw new Error('Unsupported isolated workload.');
const secret=(kind,i)=>createHash('sha256').update('synthetic-'+kind+'-'+i).digest('base64url');
const hash=value=>createHash('sha256').update(value).digest('hex');
const mode=process.argv[2];
if(mode==='--worker'||mode==='--server'){
  if(mode==='--server'&&process.env.OVERDRIVE_ISOLATED_LOAD!=='1')throw new Error('Isolated container flag required.');
  const dir=mkdtempSync(join(tmpdir(),'overdrive-large-')),file=join(dir,'relay.json');
  writeFileSync(file,JSON.stringify({consoles:Array.from({length:users},(_,i)=>({id:'c'+i,hash:hash(secret('console',i)),name:'Synthetic PS5',created:Date.now()})),
    devices:Array.from({length:users},(_,i)=>({id:'d'+i,consoleId:'c'+i,hash:hash(secret('device',i)),name:'Synthetic browser',created:Date.now()})),commands:[]}),{mode:0o600});
  const server=createRemoteServer({file,sqliteFile:file+'.sqlite',asyncWrites:true,trustProxy:true,diagnostics:quiet,httpDiagnostics:quiet});
  server.maxConnections=24000;server.requestTimeout=30000;
  const lag=monitorEventLoopDelay({resolution:20});lag.enable();
  const stats=()=>({relay:server.relayStats(),memory:process.memoryUsage(),rss:process.memoryUsage().rss,peakRss:process.resourceUsage().maxRSS*1024,cgroupPeakBytes:existsSync('/sys/fs/cgroup/memory.peak')?Number(readFileSync('/sys/fs/cgroup/memory.peak','utf8')):null,cpu:process.cpuUsage(),lagP99Ms:Math.round(lag.percentile(99)/100000)/10});
  let stopping=false;
  async function stop(){if(stopping)return;stopping=true;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await server.relayClosed;lag.disable();rmSync(dir,{recursive:true,force:true});}
  if(mode==='--worker'){
    server.listen({host:'127.0.0.1',port:0,backlog:16384},()=>process.send({port:server.address().port}));
    process.on('message',async message=>{if(message==='stats')process.send(stats());if(message==='stop'){await stop();process.exit();}});
  }else{
    server.listen({host:'0.0.0.0',port:4360,backlog:16384});
    const control=createServer(async(req,res)=>{if(req.url==='/stop'){res.end('{}');await stop();control.close();}else res.end(JSON.stringify(stats()));});control.listen(4361,'0.0.0.0');
  }
}else{
  const remote=mode==='--client';if(remote&&process.env.OVERDRIVE_ISOLATED_LOAD!=='1')throw new Error('Isolated container flag required.');
  let child,port=Number(process.env.LOAD_PORT||4360);if(![4360,4362].includes(port))throw new Error('Unsupported isolated port.');
  const receive=()=>new Promise(resolve=>child.once('message',resolve));
  if(!remote){child=fork(fileURLToPath(import.meta.url),['--worker'],{stdio:['ignore','ignore','inherit','ipc']});port=(await receive()).port;}
  const hostname=remote?'relay':'127.0.0.1',agent=new Agent({keepAlive:true,maxSockets:16000,maxFreeSockets:12000});
  let stopped=false,requests=0,errors=0,progressEvents=0,resultEvents=0,nativeCommands=0,sharedHits=0;const statuses={},latencies=[],mutationLatencies=[],streams=new Set();
  const clients=Array.from({length:users},(_,i)=>({i,console:secret('console',i),device:secret('device',i),active:i%5===0,stream:null,results:new Map()}));
  async function pool(values,count,fn){let cursor=0;await Promise.all(Array.from({length:Math.min(count,values.length)},async()=>{while(cursor<values.length){const value=values[cursor++];await fn(value);}}));}
  function call(client,path,body,kind='device',measure=true){
    requests++;const started=performance.now();
    return new Promise((resolve,reject)=>{
      const data=body===undefined?null:JSON.stringify(body);
      const req=request({hostname,port,path:'/api/remote/'+path,method:data===null?'GET':'POST',agent,
        headers:{authorization:'Bearer '+client[kind],'x-overdrive-client-ip':'nat-'+client.i%100,...(data===null?{}:{'content-type':'application/json','content-length':Buffer.byteLength(data)})}},res=>{
        const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>{
          statuses[res.statusCode]=(statuses[res.statusCode]||0)+1;
          if(res.statusCode!==200){errors++;reject(new Error('Synthetic HTTP '+res.statusCode));return;}
          if(measure)latencies.push(performance.now()-started);
          try{resolve(JSON.parse(Buffer.concat(chunks).toString()));}catch(error){errors++;reject(error);}
        });
      });
      req.setTimeout(28000,()=>req.destroy(new Error('Synthetic request timeout')));
      req.on('error',error=>{if(!stopped)errors++;reject(error);});req.end(data);
    });
  }
  function connect(client){
    if(process.env.LOAD_TRANSPORT!=='sse')return new Promise((resolve,reject)=>{
      let first=true,intentional=false;
      const ws=new WebSocket('ws://'+hostname+':'+port+'/api/remote/device/socket',['overdrive-v1',client.device],{origin:'https://overdriveps5.dev',perMessageDeflate:false,handshakeTimeout:15000});
      const stream={close(){intentional=true;ws.terminate();streams.delete(stream);}};streams.add(stream);client.stream=stream;
      ws.on('error',error=>{if(!intentional&&!stopped){errors++;if(errors<=5)console.error(JSON.stringify({stage:'socket-error',at:Date.now(),client:client.i,error:error.message}));reject(error);}});
      ws.on('close',()=>{streams.delete(stream);if(!intentional&&!stopped)errors++;});
      ws.on('message',data=>{const {event,value}=JSON.parse(data.toString());
        if(event==='state'){if(!first)progressEvents++;if(first){first=false;resolve(stream);}}
        if(event==='result'){resultEvents++;const done=client.results.get(value.id);if(done){client.results.delete(value.id);done(value);}}
      });
    });
    return new Promise((resolve,reject)=>{
      let first=true,buffer='',intentional=false;
      const req=request({hostname,port,path:'/api/remote/device/events',agent,headers:{authorization:'Bearer '+client.device,'x-overdrive-client-ip':'nat-'+client.i%100}},res=>{
        if(res.statusCode!==200){res.resume();errors++;reject(new Error('Synthetic event HTTP '+res.statusCode));return;}
        const stream={close(){intentional=true;res.destroy();req.destroy();streams.delete(stream);}};streams.add(stream);client.stream=stream;
        res.on('data',chunk=>{
          buffer+=chunk.toString();let boundary;
          while((boundary=buffer.indexOf('\n\n'))>=0){const block=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);const lines=block.split('\n'),event=lines.find(line=>line.startsWith('event: '))?.slice(7),raw=lines.find(line=>line.startsWith('data: '))?.slice(6);if(!raw)continue;
            const value=JSON.parse(raw);if(event==='state'){if(!first)progressEvents++;if(first){first=false;resolve(stream);}}
            if(event==='result'){resultEvents++;const done=client.results.get(value.id);if(done){client.results.delete(value.id);done(value);}}
          }
        });
        res.on('close',()=>{streams.delete(stream);if(!intentional&&!stopped)errors++;});
      });
      req.on('error',error=>{if(!intentional&&!stopped){errors++;reject(error);}});req.end();
    });
  }
  async function stats(){if(!remote){child.send('stats');return receive();}return new Promise((resolve,reject)=>{const req=request({hostname,port:4361,path:'/'},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve(JSON.parse(Buffer.concat(chunks).toString())));});req.on('error',reject);req.end();});}
  const snapshot=(client,written)=>({protocol:1,version:'synthetic-load',name:'Synthetic PS5',drives:[{root:'/data',name:'Internal',free:1000000000,total:2000000000}],jobs:client.active?Array.from({length:3},(_,n)=>({id:'job-'+client.i+'-'+n,gameId:'game-'+n,title:'Synthetic transfer '+n,cover:'https://example.invalid/cover.webp',format:'pkg',provider:'synthetic',root:'/data',state:n?'queued':'downloading',written:n?0:written,total:1000000000,speed:n?0:1000000})):[]});
  let revision,loops=[],sequence=0;
  const nap=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function consoleLoop(client){let previous=null,base='',pending=[],written=0;
    while(!stopped){try{
      const current=snapshot(client,written);const reply=await call(client,'console/exchange',{...(previous&&base?{delta:{base,patch:snapshotDelta(previous,current)}}:{snapshot:current}),results:pending,catalogue:revision,wait:true,idleWait:true},'console',false);
      previous=current;base=reply.snapshotRevision;pending=[];written+=1000000;
      for(const task of reply.commands){nativeCommands++;pending.push({id:task.id,ok:true,value:task.method==='catalog.game'?{id:task.args.id,title:'Synthetic game',releases:[]}:{ok:true}});}
      if(!pending.length&&!reply.waited)await nap(100);
    }catch{if(!stopped)await nap(500);}}
  }
  async function action(client,method,args){const id='load-'+(++sequence),started=performance.now();let timer;
    const delivered=new Promise(resolve=>{client.results.set(id,resolve);timer=setTimeout(()=>{client.results.delete(id);resolve(null);},15000);});
    const response=await call(client,'device/command',{id,method,args});if(response.result){clearTimeout(timer);client.results.delete(id);sharedHits++;return;}
    const result=await delivered;clearTimeout(timer);if(!result){errors++;throw new Error('Synthetic command result timed out.');}
    if(method.startsWith('downloads.'))mutationLatencies.push(performance.now()-started);
  }
  let report;
  try{
    if(remote){for(let attempt=0;;attempt++){try{await stats();break;}catch(error){if(attempt>=30)throw error;await nap(200);}}}
    const rows=Array.from({length:4000},(_,i)=>catalogueRow({id:'game-'+i,title:'Synthetic Game '+i,platform:i%2?'ps4':'ps5',genres:['Action'],providers:['synthetic'],recommendations:i,added:'2026-12-01',developer:'Synthetic Developer',publisher:'Synthetic Publisher',shortDescription:'Synthetic public listing description. '.repeat(3),cover:'https://example.invalid/'+i+'.webp',hero:'https://example.invalid/hero-'+i+'.webp',logo:'https://example.invalid/logo-'+i+'.webp'},['pkg']));
    revision=catalogueDigest(JSON.stringify(rows));
    await call(clients[0],'console/exchange',{snapshot:snapshot(clients[0],0),results:[],idleWait:true},'console',false);
    await call(clients[0],'console/catalogue',{revision,total:rows.length},'console',false);
    for(let offset=0;offset<rows.length;offset+=100)await call(clients[0],'console/catalogue',{revision,total:rows.length,offset,rows:rows.slice(offset,offset+100)},'console',false);
    await pool(clients,128,client=>call(client,'console/exchange',{snapshot:snapshot(client,0),results:[],idleWait:true,catalogue:revision},'console',false));
    console.error(JSON.stringify({stage:'consoles-ready',users,at:Date.now()}));
    await pool(clients,128,connect);
    console.error(JSON.stringify({stage:'events-ready',users,at:Date.now()}));
    for(let offset=0;offset<clients.length;offset+=100){loops.push(...clients.slice(offset,offset+100).map(consoleLoop));await nap(100);}
    await nap(500);const before=await stats();latencies.length=0;
    console.error(JSON.stringify({stage:'mixed-workload',users,at:Date.now(),rssMiB:Math.round(before.rss/1048576),heapMiB:Math.round(before.memory.heapUsed/1048576),externalMiB:Math.round(before.memory.external/1048576)}));
    const started=performance.now(),traffic=[];let turn=0;
    while(performance.now()-started<duration*1000){
      const client=clients[turn%users];
      const work=turn%10===0?action(clients[(turn*5)%users],'downloads.pause',{id:'job-'+((turn*5)%users)+'-0'}):action(client,'catalog.list',{query:'Game '+turn%1000,offset:0,platform:'all'});
      traffic.push(work.catch(()=>{}));turn++;await nap(Math.max(2,1000/Math.min(200,users/25)));
    }
    await Promise.all(traffic);const after=await stats();
    console.error(JSON.stringify({stage:'reconnecting',users,at:Date.now(),requests,errors,statuses,progressEvents,resultEvents,stats:after}));
    for(const stream of [...streams])stream.close();
    const reconnectStart=performance.now();await Promise.all(clients.map(async client=>{await nap(client.i%50*100);return connect(client);}));const reconnectMs=performance.now()-reconnectStart;
    await nap(1000);const final=await stats();
    const percentile=(values,p)=>{const sorted=[...values].sort((a,b)=>a-b);return Math.round((sorted[Math.min(sorted.length-1,Math.floor(sorted.length*p))]||0)*10)/10;};
    report={users,transport:process.env.LOAD_TRANSPORT||'ws',activeTransfers:clients.filter(client=>client.active).length,durationSeconds:duration,requests,errors,statuses,sharedHits,nativeCommands,progressEvents,resultEvents,
      httpMs:{p50:percentile(latencies,.5),p95:percentile(latencies,.95),p99:percentile(latencies,.99)},mutationMs:{p95:percentile(mutationLatencies,.95),p99:percentile(mutationLatencies,.99)},
      reconnectAllMs:Math.round(reconnectMs),relayPeakMiB:Math.round(final.peakRss/1048576),relayRssMiB:Math.round(final.rss/1048576),
      reconnectSpreadMs:5000,
      cgroupPeakMiB:final.cgroupPeakBytes===null?null:Math.round(final.cgroupPeakBytes/1048576),
      relayCpuMs:Math.round((after.cpu.user+after.cpu.system-before.cpu.user-before.cpu.system)/1000),lagP99Ms:final.lagP99Ms,connectedStreams:final.relay.subscribers,pendingStorage:final.relay.storage?.pendingWrites,sharedCatalogue:final.relay.sharedCatalogue};
    console.log(JSON.stringify(report));
  }catch(error){console.error(JSON.stringify({stage:'failed',at:Date.now(),error:error.message,errors,statuses,stats:await stats().catch(()=>null)}));throw error;}finally{
    stopped=true;for(const stream of [...streams])stream.close();agent.destroy();await Promise.allSettled(loops);
    let remaining;for(let attempt=0;attempt<30;attempt++){await nap(100);remaining=await stats();if(!remaining.relay.waiters&&!remaining.relay.subscribers)break;}
    console.log(JSON.stringify({users,cleanup:{waiters:remaining.relay.waiters,subscribers:remaining.relay.subscribers,pendingWrites:remaining.relay.storage?.pendingWrites}}));
    if(!remote){const exited=new Promise(resolve=>child.once('exit',resolve));child.send('stop');await exited;}
    else await new Promise(resolve=>{const req=request({hostname,port:4361,path:'/stop',method:'POST'},res=>{res.resume();res.on('end',resolve);});req.on('error',resolve);req.end();});
  }
  if(report?.errors)process.exitCode=1;
}
