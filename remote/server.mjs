import {createServer} from 'node:http';
import {readFileSync,realpathSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import {createRelay} from './relay.mjs';
import {createDiagnostics,diagnosticTrace,diagnosticRoute} from './diagnostics.js';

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
  const relay=createRelay(options);
  const diagnostics=options.httpDiagnostics||createDiagnostics('relay.http');
  return createServer(async(req,res)=>{
    const incoming=req.headers['x-overdrive-trace'];
    const requestId=typeof incoming==='string'&&/^[a-f0-9]{16}$/.test(incoming)?incoming:diagnosticTrace();
    const started=Date.now();let route='unknown';
    res.setHeader('X-Overdrive-Trace',requestId);
    res.once('finish',()=>diagnostics.emit('request.complete',{requestId,route,status:res.statusCode,durationMs:Date.now()-started},['console/exchange','device/state','device/result/:id','pair/status','pair/console-state','static'].includes(route)?30000:0));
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
      const controller=new AbortController();
      const cancel=()=>controller.abort();res.once('close',cancel);
      let result;
      try{result=await relay.dispatch({method:req.method,path,headers:req.headers,body,ip,requestId,signal:controller.signal,
        waitMs:req.method==='GET'&&path.startsWith('/api/remote/device/result/')&&url.searchParams.get('wait')==='1'?10000:0});}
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
}
if(process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1])===fileURLToPath(import.meta.url)) {
  const origin=process.env.OVERDRIVE_PUBLIC_ORIGIN||'https://overdriveps5.dev';
  if(new URL(origin).protocol!=='https:')throw new Error('Public origin must use HTTPS.');
  const server=createRemoteServer({origin,file:process.env.OVERDRIVE_RELAY_STORE||resolve(directory,'.local/relay.json'),trustProxy:process.env.OVERDRIVE_TRUST_PROXY==='1'});
  server.requestTimeout=15000;server.headersTimeout=10000;
  server.maxConnections=64;
  const port=Number(process.env.PORT||4330),host=process.env.HOST||'127.0.0.1';
  server.listen(port,host,()=>console.log(`Overdrive remote relay listening on ${host}:${port}`));
}
