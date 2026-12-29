import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer,request as httpsRequest} from 'node:https';
import {spawn,execFileSync} from 'node:child_process';
import * as fs from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createRemoteServer} from '../server.mjs';
import {createMailbox} from '../service/mailbox.js';

const binary=process.env.OVERDRIVE_SERVICE_BIN;
test('real headless engine: HTTPS pairing, catalogue, pause/resume and native transfer without a TV process',
  {skip:!binary,timeout:120000},async()=>{
  // Run only inside the isolated Docker test volume; never against real console storage.
  assert.equal(process.env.OVERDRIVE_ISOLATED_TEST,'1');
  const root='/data/ps5-react/PPSA99058/service';
  // An unmounted candidate directory must never appear as an external drive.
  fs.mkdirSync('/mnt/usb7',{recursive:true});
  fs.mkdirSync(root,{recursive:true});
  const tls=join(root,'tls');fs.mkdirSync(tls,{recursive:true});
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
    '-addext','subjectAltName=IP:127.0.0.1','-keyout',join(tls,'key.pem'),'-out',join(tls,'cert.pem')],{stdio:'ignore'});
  const cert=fs.readFileSync(join(tls,'cert.pem')),key=fs.readFileSync(join(tls,'key.pem'));
  const payload=Buffer.alloc(8*1024*1024,65);
  let handler;
  // Slow until the pause has arrived through the relay: on a loaded machine the file was done before it.
  let pauseBetweenChunksMs=200;
  const server=createServer({key,cert},(req,res)=>{
    if(req.url!=='/fixture.bin')return handler(req,res);
    const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
    let start=match?Number(match[1]):0,end=match&&match[2]?Math.min(Number(match[2]),payload.length-1):payload.length-1;
    if(start>=payload.length){res.writeHead(416);return res.end();}
    res.writeHead(match?206:200,{'Content-Type':'application/octet-stream','Content-Length':end-start+1,
      'Accept-Ranges':'bytes','ETag':'"native-fixture-v1"','Content-Disposition':'attachment; filename="service-fixture.bin"',
      ...(match?{'Content-Range':`bytes ${start}-${end}/${payload.length}`}:{})});
    if(req.method==='HEAD')return res.end();
    // Let file identity probes finish immediately; throttle only the actual transfer.
    const size=end-start+1;if(size<=65536)return res.end(payload.subarray(start,end+1));
    let at=start;
    const timer=setInterval(()=>{if(at>end){clearInterval(timer);res.end();return;}const next=Math.min(end+1,at+16384);res.write(payload.subarray(at,next));at=next;},pauseBetweenChunksMs);
    res.on('close',()=>clearInterval(timer));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='https://127.0.0.1:'+server.address().port;
  const relay=createRemoteServer({origin});handler=relay.listeners('request')[0];
  fs.writeFileSync(join(root,'settings.json'),JSON.stringify({enabled:false,origin}),{mode:0o600});
  const native=spawn(binary,[],{stdio:['pipe','pipe','pipe']});native.stdin.end('ODS1\n');
  let output='';native.stdout.on('data',data=>{output+=data;});native.stderr.on('data',()=>{});
  const wait=async(predicate,label,timeout=30000)=>{
    for(let i=0;i<timeout/50;i++){if(await predicate())return;await new Promise(r=>setTimeout(r,50));}
    throw new Error('Timed out: '+label+'; service output: '+output.slice(-200));
  };
  const adapter={mkdir:(p)=>fs.mkdirSync(p,{recursive:true}),readFile:p=>fs.readFileSync(p,'utf8'),
    writeFile:(p,text)=>fs.writeFileSync(p,text),chmod:(p,mode)=>fs.chmodSync(p,mode),rename:(a,b)=>fs.renameSync(a,b),
    remove:p=>fs.unlinkSync(p),readDir:p=>fs.readdirSync(p,{withFileTypes:true}).map(e=>({name:e.name,isFile:e.isFile()}))};
  const mailbox=createMailbox(adapter,root+'/ipc');let serial=0;
  const local=async(method,args={})=>{
    const id='test_'+(++serial);mailbox.submit(id,method,args);let result;
    await wait(()=>{result=mailbox.response(id);return !!result;},method);
    assert.ok(result.ok,method+': '+result.error);return result.value;
  };
  const api=(path,body,token)=>new Promise((resolve,reject)=>{
    const req=httpsRequest(origin+'/api/remote/'+path,{method:body===undefined?'GET':'POST',ca:cert,
      headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})}},response=>{
      let data='';response.on('data',chunk=>data+=chunk);response.on('end',()=>{try{const result=JSON.parse(data);if(response.statusCode>=400)throw new Error(result.error);resolve(result);}catch(e){reject(e);}});
    });req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body));
  });
  try{
    await wait(()=>output.includes('ready 0')&&fs.existsSync(root+'/ipc/status.json'),'native startup');
    const runtime='runtime-'+mailbox.status().identity;
    assert.ok(fs.existsSync(root+'/'+runtime+'/.bootstrap-complete'));
    assert.equal(fs.readdirSync(root+'/'+runtime+'/data/releases').length,0,'startup must not unpack the catalogue');
    assert.equal(fs.readdirSync(root+'/'+runtime+'/data/pages').length,0);
    assert.equal(fs.existsSync(root+'/'+runtime+'/browser-capture.elf'),false,'helpers remain embedded until needed');
    // Trust this test certificate only in this isolated service resource directory.
    fs.appendFileSync(root+'/'+runtime+'/certs/cacert.pem','\n'+cert);
    assert.equal(mailbox.status().protocol,1);
    const duplicate=spawn(binary,[],{stdio:['pipe','pipe','pipe']});duplicate.stdin.end('ODS1\n');
    assert.equal(await new Promise(resolve=>duplicate.on('exit',resolve)),0,'second process must release ownership immediately');
    await local('service.enable',{enabled:true});
    const code=await local('service.pair');
    const claim=await api('pair',{code:code.code,name:'Integration phone'});
    const device=await api('pair/status',claim);assert.equal(device.state,'paired');
    await wait(()=>mailbox.status().remote.linked&&mailbox.status().remote.code===null,'automatic pairing state');
    const reopened=await local('service.connect');
    assert.equal(reopened.linked,true);assert.equal(reopened.code,null,'reopening must not mint another code');
    async function command(method,args){
      const id='web_'+(++serial);let result=await api('device/command',{id,method,args},device.token);
      await wait(async()=>{if(!result.result){await new Promise(r=>setTimeout(r,500));result=await api('device/result/'+id,undefined,device.token);}return !!result.result;},method);
      assert.equal(result.result.ok,true,JSON.stringify(result));return result.result.value;
    }
    const home=await command('catalog.home',{});
    assert.ok(home.sections.length>0&&home.featured.length>0);
    assert.deepEqual((await api('device/state',undefined,device.token)).snapshot.drives.map(drive=>drive.root),['/data']);
    const catalogue=await command('catalog.list',{query:'',offset:0,platform:'all'});
    assert.ok(catalogue.total>3000);assert.equal(catalogue.games.length,40);
    const game=await command('catalog.game',{id:catalogue.games[0].id});
    assert.ok(game);
    assert.ok(fs.readdirSync(root+'/'+runtime+'/data/catalog').length>0,'selected game metadata materializes on demand');
    const release={id:'native-fixture',filename:'service-fixture.bin',format:'binary',url:origin+'/fixture.bin',provider:'direct',sizeBytes:payload.length};
    const id=await local('queue.enqueue',{values:[{id:'TEST',title:'Native integration fixture'},release,'/data',{streamMode:'here'}]});
    await wait(()=>mailbox.status().jobs.some(j=>j.id===id&&j.state==='downloading'),'transfer started');
    await command('downloads.pause',{id});await wait(()=>mailbox.status().jobs.some(j=>j.id===id&&j.state==='paused'),'paused');pauseBetweenChunksMs=20;
    await command('downloads.resume',{id});
    await wait(()=>mailbox.status().jobs.some(j=>j.id===id&&['file-downloaded','downloaded','installed','extracted'].includes(j.state)),'download completion',45000);
    const job=mailbox.status().jobs.find(j=>j.id===id);
    assert.equal(createHash('sha256').update(fs.readFileSync(job.artifact.destination)).digest('hex'),createHash('sha256').update(payload).digest('hex'));
    // The schedule on the real engine and its own clock: a stop time that keeps the partial, a restart
    // of the process while it waits, and the same bytes at the end.
    const scheduled={id:'native-schedule',filename:'service-schedule.bin',format:'binary',url:origin+'/fixture.bin',provider:'direct',sizeBytes:payload.length};
    const scheduledId=await local('queue.enqueue',{values:[{id:'TEST2',title:'Scheduled fixture'},scheduled,'/data',{streamMode:'here'}]});
    const inState=state=>()=>mailbox.status().jobs.some(j=>j.id===scheduledId&&j.state===state);
    await wait(inState('downloading'),'transfer to schedule');
    const startsAt=Date.now()+4000;
    await local('queue.schedule',{values:[scheduledId,{startsAt,stopsAt:startsAt+3600000,repeatsNightly:false}]});
    await wait(inState('scheduled'),'scheduled');
    assert.equal(mailbox.status().awake,false,'a waiting schedule must not block an update of the service');
    assert.equal(mailbox.status().needsConsoleAwake,true);
    await wait(()=>mailbox.status().jobs.some(j=>j.id===scheduledId&&!['scheduled','queued'].includes(j.state)),'scheduled start',30000);
    assert.ok(Date.now()>=startsAt,'nothing starts before its time');
    await wait(()=>mailbox.status().jobs.some(j=>j.id===scheduledId&&['file-downloaded','downloaded','installed','extracted'].includes(j.state)),'scheduled completion',45000);
    const finished=mailbox.status().jobs.find(j=>j.id===scheduledId);
    assert.equal(finished.schedule,undefined);
    assert.equal(createHash('sha256').update(fs.readFileSync(finished.artifact.destination)).digest('hex'),createHash('sha256').update(payload).digest('hex'));
    await local('service.revoke',{id:device.id});await assert.rejects(api('device/state',undefined,device.token));
    console.log('Native headless engine integration passed: catalogue, pairing, singleton, pause/resume, schedule, SHA256 and revocation.');
  }finally{
    native.kill('SIGTERM');await Promise.race([new Promise(r=>native.on('exit',r)),new Promise(r=>setTimeout(r,5000))]);
    if(native.exitCode===null)native.kill('SIGKILL');server.closeAllConnections();await new Promise(r=>server.close(r));
  }
});
