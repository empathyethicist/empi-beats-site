'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http'),tls=require('node:tls'),https=require('node:https');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {once}=require('node:events');
const {gateway,meshIp}=require('./gateway.cjs');
const host='studio.empibeats.com',target=host+':443';
test('bind and both peers must have specific IPv4 mesh addresses',()=>{
  for(const v of ['','0.0.0.0','127.0.0.1','100.63.0.1','100.128.0.1','::','host','100.90.1.257']) assert.throws(()=>meshIp(v));
  assert.equal(meshIp('100.70.0.10'),'100.70.0.10');
});
test('two authenticated surfaces and the fixed TLS destination',async t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-mesh-'));
  t.after(()=>fs.rmSync(tmp,{force:true,recursive:true}));
  require('node:child_process').execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256',
    '-noenc','-days','1','-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,'-keyout','key','-out','cert'],{cwd:tmp,stdio:'ignore'});
  const credentials={cert:fs.readFileSync(tmp+'/cert'),key:fs.readFileSync(tmp+'/key')};
  const received=[];
  const front=http.createServer((req,res)=>{
    received.push(req.headers);
    res.setHeader('set-cookie','fixture=test; Secure; HttpOnly');
    res.setHeader('cache-control','private, no-store');
    if(req.method==='POST') req.pipe(res);
    else {res.writeHead(req.headers.range?206:401);res.end('body');}
  });
  front.listen(0,'127.0.0.1');await once(front,'listening');
  const svc=gateway({allowed:['127.0.0.1'],credentials,frontPort:front.address().port});
  svc.listener.listen(0,'127.0.0.1');await once(svc.listener,'listening');
  t.after(()=>{svc.stop();front.closeAllConnections();front.close();});
  function connect(url=target,localAddress='127.0.0.1') {
    return new Promise((resolve,reject)=>{
      const c=http.request({host:'127.0.0.1',port:svc.listener.address().port,method:'CONNECT',path:url,localAddress,
        headers:{host:url},agent:false});
      c.on('error',reject);
      c.on('connect',(reply,socket)=>{
        if(reply.statusCode!==200) {socket.destroy(); reject(Error(String(reply.statusCode)));return;}
        resolve(socket);
      });
      c.end();
    });
  }
  async function request(url,headers={},body=null) {
    const socket=await connect();
    const agent=new https.Agent({keepAlive:false});
    agent.createConnection=()=>tls.connect({socket,servername:host,ca:credentials.cert});
    const req=https.request({hostname:host,path:url,agent,headers,method:body?'POST':'GET'});
    const result=once(req,'response');req.end(body);
    const [res]=await result;
    let value='';for await(const buf of res) value+=buf;
    return {status:res.statusCode,headers:res.headers,value};
  }
  await assert.rejects(connect('example.org:443'),/403/);
  await assert.rejects(connect('127.0.0.1:18991'),/403/);
  await assert.rejects(connect(target,'127.0.0.2'),/reset|hang up|ECONNRESET/i);
  assert.equal((await request('/.well-known/empi-mesh')).status,204);
  for(const p of ['/founder','/founder/','/mcp/test','/.well-known/assetlinks.json']) assert.equal((await request(p)).status,403);
  assert.equal((await request('/studio/',{host:'other.test'})).status,421);
  assert.equal(received.length,0);
  const r=await request('/api/asks',{cookie:'fixture=private','cf-access-jwt-assertion':'untrusted','x-forwarded-for':'bad'});
  assert.equal(r.status,401);
  assert.equal(received[0].cookie,'fixture=private');
  assert.equal(received[0]['cf-access-jwt-assertion'],undefined);
  assert.equal(received[0]['x-forwarded-for'],undefined);
  assert.match(r.headers['set-cookie'][0],/HttpOnly/);
  assert.equal(r.headers['x-empi-route'],'mesh');
  assert.equal(r.headers['cache-control'],'private, no-store');
  svc.renew(credentials);
  assert.equal((await request('/media/file',{range:'bytes=0-3'})).status,206);
  const body='x'.repeat(300000);
  const post=await request('/account/recording',{origin:'https://'+host},body);
  assert.equal(post.value.length,body.length);
  assert.ok(post.value===body);
  assert.equal(received[2].origin,'https://'+host);
  assert.equal(received.length,3);
});
