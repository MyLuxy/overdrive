import test from 'node:test';
import assert from 'node:assert/strict';
import {createDiagnostics,diagnosticRef,diagnosticRoute} from '../diagnostics.js';
import {createBridge} from '../service/bridge.js';
import {createRemoteServer} from '../server.mjs';

test('diagnostics allow only safe metadata and never include credentials, names, payloads or raw errors',()=>{
  const lines=[],log=createDiagnostics('test',{write:line=>lines.push(line),session:'test'});
  log.emit('command.failed',{commandId:'private-id',method:'downloads.enqueue',status:403,
    code:'ABCD1234',token:'secret-token',password:'archive-password',name:'Personal Phone',
    url:'https://download.invalid/?signature=secret',headers:{Authorization:'Bearer secret-token'},args:{url:'private'}});
  log.error('http.failed',new Error('TLS failure at https://private.invalid/?token=secret-token archive-password'));
  const output=lines.join('');
  for(const secret of ['private-id','ABCD1234','secret-token','archive-password','Personal Phone','signature=','Authorization','https:'])assert.ok(!output.includes(secret),secret);
  assert.equal(JSON.parse(lines[0]).commandId,diagnosticRef('private-id'));
  assert.equal(JSON.parse(lines[1]).errorType,'tls');
  assert.equal(diagnosticRoute('device/result/private-id?token=secret'),'device/result/:id');
  assert.equal(diagnosticRoute('/untrusted/secret'),'unknown');
});

test('repeated polling failures are throttled, suppression is counted, and support exports stay bounded',()=>{
  let time=0;const lines=[],log=createDiagnostics('test',{now:()=>time,write:line=>lines.push(JSON.parse(line)),maxRecords:20});
  for(let i=0;i<100;i++)log.emit('http.failed',{route:'device/state',status:503},30000);
  assert.equal(lines.length,1);time=30001;log.emit('http.failed',{route:'device/state',status:503},30000);
  assert.equal(lines[1].suppressed,99);
  for(let i=0;i<300;i++)log.emit('command.complete',{commandId:String(i),method:'catalog.list'});
  assert.equal(log.snapshot().length,20);assert.ok(log.export().length<65536);
  assert.doesNotThrow(()=>createDiagnostics('test',{write(){throw new Error('disk full');}}).emit('safe.event'));
});

test('ELF pairing logs timing and outcomes without recording codes, claims, grants or bearer credentials',async()=>{
  const lines=[],calls=[],values=new Map();
  const bridge=createBridge({origin:'https://relay.invalid',store:{get:key=>values.get(key),set:(key,value)=>values.set(key,value)},dispatcher:{},
    diagnostics:createDiagnostics('bridge',{write:line=>lines.push(line)}),http:{request:async(url,options)=>{
      calls.push(options);
      const result=url.endsWith('/consoles')?{id:'console-private',token:'bearer-private'}:
        url.endsWith('/console/pair')?{code:'ABCD1234',expires:Date.now()+300000,expiresInMs:300000,url:'https://relay.invalid/connect#ABCD1234',approvalUrl:'https://relay.invalid/connect/approve#grant-private'}:{};
      return {ok:true,status:200,json:async()=>result};
    }}});
  await bridge.pair();await bridge.approve('request-private',true);
  const output=lines.join('');
  for(const secret of ['ABCD1234','bearer-private','grant-private','console-private','request-private','https://'])assert.ok(!output.includes(secret),secret);
  assert.match(calls[0].headers['X-Overdrive-Trace'],/^[a-f0-9]{16}$/);
  assert.ok(lines.some(line=>JSON.parse(line).event==='pair.created'));
  assert.ok(lines.some(line=>JSON.parse(line).event==='pair.approved'));
});

test('HTTP diagnostics correlate a caller trace and classify failures without logging request secrets',async()=>{
  const lines=[],trace='0123456789abcdef';
  const server=createRemoteServer({httpDiagnostics:createDiagnostics('http',{write:line=>lines.push(JSON.parse(line))})});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/remote/device/state?private-query',{
      headers:{'X-Overdrive-Trace':trace,Authorization:'Bearer private-credential'}});
    assert.equal(response.status,401);assert.equal(response.headers.get('x-overdrive-trace'),trace);
    assert.equal((await response.json()).requestId,trace);
    assert.ok(lines.some(record=>record.requestId===diagnosticRef(trace)&&record.status===401));
    assert.ok(!JSON.stringify(lines).includes('private-query'));assert.ok(!JSON.stringify(lines).includes('private-credential'));
  }finally{await new Promise(resolve=>server.close(resolve));}
});
