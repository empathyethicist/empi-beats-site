import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const js=readFileSync(new URL('../static/studio-app/account.js',import.meta.url),'utf8');
const options={challenge:'-_8',rpId:'studio.empibeats.com',userVerification:'required',timeout:120000};
const credential={toJSON(){return {id:'fixture',type:'public-key'};}};
function fixture({get,create,account=null,query='?view=asks',hash='',api={},deny=false}={}) {
  const ui={},requests=[],nav=[];
  const element=id=>ui[id]??={hidden:false,textContent:'',open:false,disabled:false,
    addEventListener(k,f){this[k]=f;},querySelector(){return element(id+'-label');},
    showModal(){this.open=true;},close(){this.open=false;},setAttribute(){}};
  const env={URLSearchParams,AbortController,atob,btoa,Uint8Array,console,
    document:{documentElement:{hasAttribute:()=>true},getElementById:element},
    history:{replaceState(){}},location:{search:query,hash,replace:x=>nav.push(x),assign:x=>nav.push(x)},
    navigator:{credentials:{get,create}},PublicKeyCredential:api,
    async fetch(url,init){
      const body=init.body?JSON.parse(init.body):{};
      const name=url.split('/').at(-1);
      requests.push({name,body});
      if(name==='session')return Response.json({account});
      if(name==='android?info')return deny?Response.json({},{status:403}):Response.json({bytes:2544162,sha:'a'.repeat(64)});
      if(name==='welcome')return Response.json({name:'Artist',title:'Song'});
      if(name==='begin')return Response.json({tx:'test'+requests.length,options});
      if(name==='finish')return deny?Response.json({},{status:403}):Response.json({account:account||{role:'founder'}});
      return Response.json({});
    }};
  env.window=env;
  vm.runInNewContext(js.replaceAll('export ','')+'\nglobalThis.accounts=accounts;',env);
  return {ui,requests,nav,async open(){
    await env.accounts.connect();
    if(!hash&&!account&&!ui.entry.open)env.accounts.signin();
  }};
}

test('the signed-in Android link puts the download before a collapsed, complete checksum',async()=>{
  const f=fixture({account:{role:'founder',name:'Test'},query:'?view=android'});
  await f.open();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.ui['android-sheet'].open,true);
  assert.equal(f.ui['android-download'].hidden,false);
  assert.match(f.ui['android-size'].textContent,/2\.4 MB/);
  assert.equal(f.ui['android-status'].textContent,'');
  assert.equal(f.ui['android-check'].open,false);
  assert.equal(f.ui['android-sha'].textContent,'a'.repeat(64));
  const html=readFileSync(new URL('../static/studio-app/index.html',import.meta.url),'utf8');
  const panel=html.match(/<dialog [^>]*id="android-sheet"[^>]*>[\s\S]*?<\/dialog>/)[0];
  assert.match(panel,/<a [^>]*id="android-download"[^>]*href="\/account\/android"[^>]*hidden>[\s\S]*<details id="android-check"/);
});

test('a recovery-only Founder sees the passkey prompt without a download',async()=>{
  const f=fixture({account:{role:'founder',name:'Test'},query:'?view=android',deny:true});
  await f.open();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.ui['android-sheet'].open,false);
  assert.equal(f.ui['android-download'].hidden,true);
  assert.equal(f.ui['android-check'].hidden,true);
  assert.equal(f.ui.entry.open,true);
  assert.match(f.ui['entry-help'].textContent,/passkey/);
});

test('ordinary discovery stays provider-neutral, with an explicit hybrid hint only on request',async()=>{
  const prompts=[];
  const f=fixture({get:async({publicKey})=>{
    prompts.push(publicKey);
    if(prompts.length===1)throw new DOMException('private detail','NotAllowedError');
    return credential;
  }});
  await f.open();
  await f.ui.enter.click();
  assert.doesNotMatch(f.ui['entry-status'].textContent,/Cancelled|private detail/);
  assert.equal(f.ui['entry-options'].open,true);
  await new Promise(resolve=>setImmediate(resolve));
  const retry=f.ui['entry-nearby'].click();
  // Even when the first request returned without a picker, retry should be
  // able to ask the browser directly in the new tap, before the next task.
  assert.equal(prompts.length,2);
  await retry;
  assert.equal(prompts[0].hints,undefined);
  assert.deepEqual([...prompts[1].hints],['hybrid']);
  for(const p of prompts){
    assert.equal(p.rpId,options.rpId);
    assert.equal(p.userVerification,'required');
    assert.equal(p.allowCredentials,undefined);
    assert.deepEqual([...p.challenge],[251,255]);
  }
  assert.deepEqual(f.requests.map(r=>r.name),['session','begin','begin','finish']);
  assert.equal(f.requests.at(-1).body.tx,'test3');
  assert.deepEqual(f.nav,['/studio/?view=asks']);
});

test('partial WebAuthn support explains the full-browser path without starting a request',async()=>{
  const f=fixture({create:async()=>credential});
  await f.open();
  await f.ui.enter.click();
  assert.match(f.ui['entry-status'].textContent,/browser/i);
  assert.deepEqual(f.requests.map(r=>r.name),['session']);
  assert.equal(f.ui['entry-nearby'].hidden,true);
  assert.equal(f.ui['owner-setup'].hidden,false);
});

test('native parser and a manager that returns no selection can retry a room without leaking its link',async()=>{
  const room='a'.repeat(32);
  let attempt=0;
  const f=fixture({query:'?room='+room,api:{parseRequestOptionsFromJSON:o=>({...o,parsed:true})},
    get:async({publicKey})=>{assert.ok(publicKey.parsed);return ++attempt===1?null:credential;}});
  await f.open();
  await f.ui.enter.click();
  assert.match(f.ui['entry-status'].textContent,/passkey/i);
  assert.equal(f.requests.some(r=>r.name==='finish'),false);
  await f.ui.enter.click();
  assert.deepEqual(f.nav,['/studio/?room='+room]);
});

test('one native prompt at a time, closing does not post a late result',async()=>{
  let accept;
  const f=fixture({get:()=>new Promise(resolve=>{accept=resolve;})});
  await f.open();
  const pending=f.ui.enter.click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.ui['entry-nearby'].disabled,true);
  await f.ui['entry-nearby'].click();
  f.ui.entry.close();
  accept(credential);await pending;
  assert.deepEqual(f.requests.map(r=>r.name),['session','begin']);
  assert.deepEqual(f.nav,[]);
});

test('registration keeps invitations separate from sign-in and Founder recovery',async()=>{
  const f=fixture({hash:'#invite=fixture',create:async()=>credential,account:{role:'artist'}});
  await f.open();
  assert.equal(f.ui['entry-options'].hidden,true);
  assert.equal(f.ui['owner-setup'].hidden,true);
  await f.ui.enter.click();
  assert.deepEqual(f.requests[1].body,{action:'register',invite:'fixture'});
  assert.deepEqual(f.nav,['/studio/']);
});

test('a rejected assertion never grants a session or silently starts recovery',async()=>{
  const f=fixture({query:'?view=android',get:async()=>credential,deny:true});
  await f.open();
  await f.ui.enter.click();
  assert.deepEqual(f.nav,[]);
  assert.match(f.ui['entry-status'].textContent,/verify|confirm/i);
  assert.equal(f.ui['entry-options'].open,true);
});

test('closing after no picker discards the prepared retry and does not prompt again',async()=>{
  let attempts=0;
  const f=fixture({get:async()=>{
    if(++attempts===1)throw new DOMException('','NotAllowedError');
    return credential;
  }});
  await f.open();await f.ui.enter.click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(attempts,1);
  f.ui.entry.close();
  await f.open();await f.ui.enter.click();
  assert.equal(f.requests.at(-1).body.tx,'test5');
  assert.deepEqual(f.requests.map(r=>r.name),['session','begin','begin','session','begin','finish']);
});
