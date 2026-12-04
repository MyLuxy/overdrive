// Isolated loopback benchmark. It never accepts a public URL or real credentials.
import {fork} from 'node:child_process';
import {mkdtempSync,rmSync,statSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import {createRemoteServer} from './server.mjs';

const quiet={emit(){},error(){}};
if(process.argv[2]==='--worker'){
  const server=createRemoteServer({sqliteFile:process.argv[3],trustProxy:true,diagnostics:quiet,httpDiagnostics:quiet});
  server.maxConnections=1024;
  server.listen(0,'127.0.0.1',()=>process.send({port:server.address().port}));
  process.on('message',message=>{
    if(message==='stats')process.send({stats:server.relayStats(),rss:process.memoryUsage().rss,maxRss:process.resourceUsage().maxRSS*1024,cpu:process.cpuUsage()});
    if(message==='stop'){server.closeAllConnections();server.close(()=>process.exit());}
  });
}else{
  const reports=[];
  for(const users of [50,100,300]){
    const dir=mkdtempSync(join(tmpdir(),'overdrive-load-')),file=join(dir,'relay.sqlite');
    const worker=fork(fileURLToPath(import.meta.url),['--worker',file],{stdio:['ignore','ignore','inherit','ipc']});
    const receive=()=>new Promise(resolve=>worker.once('message',resolve));
    const {port}=await receive(),origin='http://127.0.0.1:'+port;
    let requests=0,errors=0;const latencies=[];
    const request=async(user,path,body,token,measure=true)=>{
      const start=performance.now();requests++;
      const response=await fetch(origin+'/api/remote/'+path,{method:body===undefined?'GET':'POST',
        headers:{'x-overdrive-client-ip':'load-'+user,...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'})},
        ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(14000)});
      if(!response.ok){errors++;throw new Error('Isolated benchmark HTTP '+response.status);}
      const value=await response.json();if(measure)latencies.push(performance.now()-start);return value;
    };
    try{
      const snapshot={protocol:1,version:'load-test',jobs:[],drives:[]};
      const clients=await Promise.all(Array.from({length:users},async(_,i)=>{
        const console=await request(i,'consoles',{protocol:1});
        await request(i,'console/exchange',{snapshot,results:[]},console.token);
        const code=await request(i,'console/pair',{},console.token);
        const claim=await request(i,'pair',{code:code.code});
        const device=await request(i,'pair/status',claim);
        return {i,console,device};
      }));
      let nativeCommands=0,cacheHits=0;
      const payload={games:Array.from({length:40},(_,i)=>({id:String(i),title:'Synthetic catalogue entry '+i,cover:'https://example.invalid/'+i+'.webp',description:'x'.repeat(160)}))};
      latencies.length=0;const started=performance.now();
      await Promise.all(clients.map(async({i,console,device})=>{
        await request(i,'device/command',{id:'read-0',method:'catalog.list',args:{}},device.token);
        const tasks=await request(i,'console/exchange',{snapshot,results:[]},console.token);nativeCommands+=tasks.commands.length;
        await request(i,'console/exchange',{snapshot,results:[{id:'read-0',ok:true,value:payload}]},console.token);
        for(let round=1;round<=5;round++){
          const value=await request(i,'device/command',{id:'read-'+round,method:'catalog.list',args:{}},device.token);
          if(value.result?.ok)cacheHits++;else throw new Error('Expected console-scoped cache hit.');
        }
      }));
      const activeMs=performance.now()-started;
      latencies.sort((a,b)=>a-b);const percentile=p=>Math.round(latencies[Math.min(latencies.length-1,Math.floor(latencies.length*p))]*10)/10;
      // Real ten-second waits: two held HTTP requests per simulated user.
      const states=await Promise.all(clients.map(({i,device})=>request(i,'device/state',undefined,device.token,false)));
      const idleStart=performance.now();
      const waiting=Promise.all(clients.flatMap(({i,console,device},index)=>[
        request(i,'device/state?wait=1&since='+encodeURIComponent(states[index].revision),undefined,device.token,false),
        request(i,'console/exchange',{snapshot,results:[],wait:true},console.token,false)
      ]));
      await new Promise(resolve=>setTimeout(resolve,500));worker.send('stats');const held=await receive();
      await waiting;worker.send('stats');const final=await receive();
      reports.push({users,requests,errors,nativeCommands,cacheHits,activeMs:Math.round(activeMs),httpLatencyMs:{p50:percentile(.5),p95:percentile(.95),p99:percentile(.99)},
        heldWaiters:held.stats.waiters,waitersAfter:final.stats.waiters,idleMs:Math.round(performance.now()-idleStart),
        idleCpuMs:Math.round((final.cpu.user+final.cpu.system-held.cpu.user-held.cpu.system)/1000),
        relayPeakMiB:Math.round(final.maxRss/1048576),sqliteBytes:['','-wal','-shm'].reduce((sum,suffix)=>sum+(existsSync(file+suffix)?statSync(file+suffix).size:0),0),cache:final.stats.readCache});
      console.log(JSON.stringify(reports.at(-1)));
    }finally{
      const stopped=new Promise(resolve=>worker.once('exit',resolve));worker.send('stop');await stopped;rmSync(dir,{recursive:true,force:true});
    }
  }
}
