import {request as httpRequest} from 'node:http';
import {isIP} from 'node:net';
// Optional same-origin mounting for the Astro site. The relay binds only to loopback;
// browsers always see /connect and /api/remote on overdriveps5.dev.
export function createRemoteProxy(target,{trustProxy=false}={}){
  const endpoint=new URL(target);
  if(endpoint.protocol!=='http:'||!['127.0.0.1','[::1]','localhost'].includes(endpoint.hostname)||endpoint.pathname!=='/'||endpoint.search||endpoint.hash||endpoint.username)throw new Error('Remote relay must use a fixed loopback HTTP origin.');
  return (req,res,next)=>{
    const path=new URL(req.url,'http://site.invalid').pathname;
    if(path!=='/connect'&&!path.startsWith('/connect/')&&!path.startsWith('/api/remote/'))return next();
    let address=req.socket.remoteAddress||'';
    if(trustProxy&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address)){
      const forwarded=String(req.headers['x-forwarded-for']||'').split(',').at(-1)?.trim();
      if(isIP(forwarded))address=forwarded;
    }
    const upstream=httpRequest({hostname:endpoint.hostname,port:endpoint.port||80,method:req.method,path:req.url,
      headers:{'content-type':req.headers['content-type']||'',authorization:req.headers.authorization||'',
        origin:req.headers.origin||'','sec-fetch-site':req.headers['sec-fetch-site']||'',
        'x-overdrive-client-ip':address,
        'x-overdrive-trace':/^[a-f0-9]{16}$/.test(String(req.headers['x-overdrive-trace']||''))?req.headers['x-overdrive-trace']:''}},response=>{
      res.writeHead(response.statusCode,response.headers);response.pipe(res);
    });
    upstream.setTimeout(15000,()=>upstream.destroy());
    upstream.on('error',()=>{if(res.destroyed||res.writableEnded)return;if(!res.headersSent)res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end('{"error":"The connection service is unavailable."}');});
    req.on('aborted',()=>upstream.destroy());
    res.once('close',()=>{if(!res.writableEnded)upstream.destroy();});
    req.pipe(upstream);
  };
}
