'use strict';
// An Android WebView CONNECT listener for exactly one TLS origin. Never
// connect to the requested destination. Terminate TLS here and stream
// only to Studio's existing account front on a fixed loopback socket.
const fs=require('node:fs');
const path=require('node:path');
const net=require('node:net');
const http=require('node:http');
const https=require('node:https');
const {pipeline}=require('node:stream');

const host='studio.empibeats.com', authority=host+':443';
const fields=['accept','accept-encoding','accept-language','cache-control','content-length',
  'content-type','cookie','if-modified-since','if-none-match','if-range','origin','range','user-agent'];
function finish(res,status) {
  res.writeHead(status,{'cache-control':'no-store','content-length':'0','x-empi-route':'mesh'});
  res.end();
}
function gateway({allowed,credentials,frontPort=18990}) {
  const permitted=new Set(allowed);
  const secure=https.createServer({...credentials,minVersion:'TLSv1.2',handshakeTimeout:5000,
    headersTimeout:15000,requestTimeout:240000,keepAliveTimeout:30000},(req,res)=>{
    if(req.socket.servername!==host || ![host,authority].includes(req.headers.host)) return finish(res,421);
    const raw=req.url.split('?')[0];
    if(!raw.startsWith('/') || /[\\%]|\/\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(raw)) return finish(res,400);
    if(!['GET','HEAD','POST'].includes(req.method)) return finish(res,405);
    if(raw==='/.well-known/empi-mesh') return finish(res,req.method==='GET'?204:405);
    // Recovery requires the Cloudflare Access edge. Keep the MCP guest door
    // and domain verification outside this route as well.
    if(/^\/(?:founder|mcp|\.well-known)(?:\/|$)/i.test(raw)) return finish(res,403);
    const headers={host};
    for(const key of fields) if(req.headers[key]!==undefined) headers[key]=req.headers[key];
    const upstream=http.request({host:'127.0.0.1',port:frontPort,path:req.url,method:req.method,headers},reply=>{
      const response={...reply.headers,'x-empi-route':'mesh'};
      for(const key of ['connection','keep-alive','transfer-encoding','upgrade']) delete response[key];
      res.writeHead(reply.statusCode,response);
      pipeline(reply,res,()=>{});
    });
    upstream.setTimeout(240000,()=>upstream.destroy());
    upstream.on('error',()=>{ if(!res.headersSent && !res.destroyed) finish(res,502); else res.destroy(); });
    res.once('close',()=>{ if(!res.writableFinished) upstream.destroy(); });
    req.once('aborted',()=>upstream.destroy());
    req.pipe(upstream);
  });
  const handshake=http.createServer({maxHeaderSize:8192},(req,res)=>finish(res,403));
  handshake.on('connect',(req,socket,head)=>{
    if(req.url!==authority || ![host,authority].includes(req.headers.host) || head.length ||
       req.headers['transfer-encoding'] || req.headers['content-length'] ||
       req.headers['proxy-authorization'] || req.headers.cookie) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    socket.setTimeout(0);
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    secure.emit('connection',socket);
  });
  const sockets=new Set();
  const listener=net.createServer({pauseOnConnect:true},socket=>{
    socket.on('error',()=>socket.destroy());
    if(!permitted.has(socket.remoteAddress) || sockets.size>=96) return socket.destroy();
    sockets.add(socket);socket.once('close',()=>sockets.delete(socket));
    socket.setTimeout(5000,()=>socket.destroy());
    handshake.emit('connection',socket);
    socket.resume();
  });
  return {listener,renew:pair=>secure.setSecureContext({...pair,minVersion:'TLSv1.2'}),
    stop:()=>{listener.close();for(const s of sockets) s.destroy();}};
}
function meshIp(ip) {
  if(net.isIPv4(ip) && /^100\./.test(ip) && +ip.split('.')[1]>=64 && +ip.split('.')[1]<=127) return ip;
  throw Error('Expected an explicit mesh address');
}
if(require.main===module) {
  const bind=meshIp(process.env.EMPI_MESH_BIND);
  const allowed=[meshIp(process.env.EMPI_MESH_PHONE),meshIp(process.env.EMPI_MESH_CONTROLLER)];
  if(new Set([bind,...allowed]).size!==3) throw Error('Expected three distinct addresses');
  const dir=path.join(require('node:os').homedir(),'.local/share/empi-studio/mesh/acme/live',host);
  const pair=()=>({key:fs.readFileSync(path.join(dir,'privkey.pem')),cert:fs.readFileSync(path.join(dir,'fullchain.pem'))});
  const service=gateway({allowed,credentials:pair()});
  process.on('SIGHUP',()=>{
    try {service.renew(pair());console.log('Studio TLS refreshed');}
    catch {console.error('Studio TLS refresh failed. Previous certificate kept.');}
  });
  process.on('SIGTERM',service.stop);
  service.listener.listen(18443,bind,()=>console.log('Studio mesh listener ready'));
}
module.exports={gateway,meshIp};
