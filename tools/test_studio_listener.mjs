import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { region, StudioPlayer } from '../static/studio-app/player.js';

const app = join(dirname(fileURLToPath(import.meta.url)), '../static/studio-app');
const source = (file) => readFileSync(join(app,file),'utf8');

test('Listen Room keeps the vertical feed, old links, private sign-in and navigation labels',()=>{
  const html=source('index.html');
  for (const id of ['open-asks','entry-title','live-asks','jam-asks','asks-h']) {
    assert.match(html,new RegExp('id="'+id+'"[^>]*>EMPI’s Listen Room'));
  }
  assert.ok(source('studio.css').includes('scroll-snap-type: y mandatory'));
  assert.ok(source('account.js').includes('?view=asks'));
  assert.ok(source('studio.js').includes("params.get('view') === 'asks'"));
  assert.doesNotMatch(html+source('studio.js')+source('account.js')+source('player.js'),/EMPI Asks/);
});

test('Studio keeps the recorder between the face and Projects, outside the live dialog',()=>{
  const bar=source('index.html').match(/<header class="bar">([\s\S]*?)<\/header>/)[1];
  assert.match(bar,/id="avatar"[\s\S]*id="studio-recorder"[^>]*role="status"[\s\S]*id="recorder-status"[\s\S]*id="open-library"/);
  assert.doesNotMatch(bar,/<button[^>]*id="studio-recorder"/);
});

test('the sampler shows its local illustration above sessions without loading media',()=>{
  const sheet=source('index.html').match(/<dialog id="sampler"[\s\S]*?<\/dialog>/)[0];
  assert.match(sheet,/<svg id="sampler-bench"[^>]*role="img"[^>]*aria-label="[^"]+"[\s\S]*<\/svg>[\s\S]*class="sample-bank"/);
  assert.doesNotMatch(sheet,/<(?:audio|video|image|img)\b|href="(?!#)/);
});

test('AAC pages overlap only for decoder priming and trim the last packet', () => {
  const t = { page:131072,frames:262149,rate:44100,start:44,sizes:Array(258).fill(100) };
  assert.deepEqual([0,1,2,3].map((n) => {
    const r = region(t,n);
    return r && [r.from,r.bytes,r.skip,r.length];
  }),[[44,12900,1,131072],[12144,13600,8,131072],[24944,900,8,5],null]);
  assert.throws(()=>region(t,-1));
});

test('two pages share an index, then restart promptly after a cancelled seek', async (t) => {
  const requests=[];
  t.mock.method(globalThis,'fetch',(_url,{signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(new Error('cancelled')));
    requests.push(()=>resolve(Response.json({rate:44100,page:131072,frames:0})));
  }));
  const p=new StudioPlayer({id:'test',lanes:[]},()=>{},()=>{});
  p.profile='aac';
  const read=n=>p.getPage(0,n,p.abort.signal);
  const cancelled=Promise.allSettled([read(0),read(1)]);
  assert.equal(requests.length,1);
  p.select(['master']);
  const again=Promise.all([read(0),read(1)]);
  assert.equal(requests.length,2);
  requests[1]();
  assert.ok((await cancelled).every(r=>r.status==='rejected'));
  await again;
  p.select(['master']);
  await read(1);
  assert.equal(requests.length,2);
  assert.equal(p.indexing.size,0);
  assert.equal(p.profile,'aac');
});

test('Offline shell excludes media, the review API, invites and sign-in responses', () => {
  const handlers = {}, intercepted = [];
  const scope = 'https://studio.empibeats.com/studio/';
  vm.runInNewContext(source('sw.js'),{ URL, self:{ registration:{ scope },addEventListener:(k,v)=>{handlers[k]=v;} } });
  for (const path of ['/studio/','/studio/player.js','/studio/?view=asks','/api/asks','/mcp/example','/audio/example.mp3','/media/example/master.m4a']) {
    const e = {request:new Request(new URL(path,scope)),respondWith(p){ intercepted.push(path); p.catch(()=>{}); }};
    handlers.fetch(e);
  }
  assert.deepEqual(intercepted,['/studio/','/studio/player.js']);
});

test('Installation requires a tap, is offered once and never replaces a running standalone app', async () => {
  const button={hidden:true,addEventListener(k,fn){this[k]=fn;}}, help={hidden:true};
  const win={isSecureContext:true,matchMedia(){return {matches:false};},addEventListener(k,fn){this[k]=fn;}};
  vm.runInNewContext(source('install.js'),{window:win,navigator:{userAgent:'Android'},document:{getElementById:(id)=>id==='install'?button:help}});
  assert.equal(button.hidden,false);
  let offers=0;
  win.beforeinstallprompt({preventDefault(){},prompt(){offers++;},userChoice:Promise.resolve({outcome:'dismissed'})});
  assert.equal(offers,0);
  await button.click(); await button.click();
  assert.equal(offers,1);
  assert.match(help.textContent,/Home screen/);
  win.appinstalled();
  assert.ok(button.hidden && help.hidden);
});

test('The archive leaves Studio caches and both streaming paths alone', async () => {
  const handlers = {}, deleted = [];
  vm.runInNewContext(source('../sw.js'),{URL, caches:{delete:async k=>deleted.push(k)},
    self:{location:{origin:'https://empibeats.com'},clients:{claim(){}},addEventListener:(k,v)=>{handlers[k]=v;}}});
  let waiting;
  handlers.activate({waitUntil:(p)=>{waiting=p;}});
  await waiting;
  assert.deepEqual(deleted,['empibeats-v1-shell','empibeats-v1-assets','empibeats-archive-v2','empibeats-archive-v3','empibeats-archive-v4','empibeats-archive-v5']);
  for (const path of ['/studio/','/audio/x.mp3','/api/asks','/media/stem.m4a']) {
    handlers.fetch({request:new Request('https://empibeats.com'+path),respondWith(){assert.fail(path);}});
  }
});

test('The Studio robot leads home and the archive links straight back to the installed app', () => {
  const robot = source('index.html').match(/<a class="mark"[^>]*>.*?<\/a>/)[0];
  assert.match(robot,/href="https:\/\/empibeats\.com\/"[^>]*aria-label="EMPI Beats home"/);
  assert.match(robot,/id="avatar"/);
  const label = 'EMPI’s Studio';
  for (const file of ['../../layouts/index.html','../../deploy/nginx/empibeats.com.vps.conf']) {
    const link=source(file).match(/<a class="studio-link"[^>]*>.*?<\/a>/)[0];
    assert.match(link,/href="https:\/\/studio\.empibeats\.com\/"/);
    assert.ok(link.endsWith(label+'</a>'));
  }
  const m=JSON.parse(source('manifest.webmanifest'));
  assert.deepEqual([m.name,m.short_name],[label,label]);
  assert.ok(source('index.html').includes('name="apple-mobile-web-app-title" content="'+label+'"'));
});

test('The home page, About and How it works use the Founder’s definition and the original archive stays separate',()=>{
  const sentence='EMPI Beats is a music-producing robot with an AI brain.';
  for (const name of ['hugo.toml','content/_index.md','content/about/_index.md','content/how-it-works/_index.md','deploy/nginx/empibeats.com.vps.conf'])
    assert.ok(source('../../'+name).includes(sentence),name);
  assert.ok(source('../../layouts/index.html').includes('<p class="hero-sub">{{ .Site.Params.description }}</p>'));
  assert.ok(source('../../deploy/nginx/empibeats.com.vps.conf').includes('location = /archive/ { try_files /index.html =404; }'));
});

test('The private manifest keeps credentials and all installation icons are real files', () => {
  assert.match(source('index.html'),/<link rel="manifest" [^>]*crossorigin="use-credentials"/);
  const manifest=JSON.parse(source('manifest.webmanifest'));
  assert.equal(manifest.start_url,'/studio/');
  assert.equal(manifest.display,'standalone');
  for (const icon of manifest.icons) {
    const b=readFileSync(join(app,icon.src));
    assert.equal(b.readUInt32BE(16)+'x'+b.readUInt32BE(20),icon.sizes);
  }
});
test('a cold launch loads the controls together and waits for the listener role',()=>{
  const page=source('index.html'), js=source('studio.js');
  const modules=[...page.matchAll(/rel="modulepreload" href="(.*?)"/g)].map(m=>m[1]);
  for (const name of ['studio','live','monitor','player','tour','account']) {
    assert.ok(modules.includes(name+'.js'));
    assert.ok(source(name+'.js').length);
  }
  for (const id of ['open-asks','open-library','open-more']) {
    assert.ok(page.includes('id="'+id+'" disabled'));
    assert.ok(js.indexOf("document.getElementById(id).disabled = false")>js.indexOf('await accounts.connect()'));
  }
});

test('only confirmed silent parts skip solo controls, the mixer and audio requests',()=>{
  const lanes=[{lane:'kick'},{lane:'snare',silent:true},{lane:'lead',env:[0,0]}];
  const p=new StudioPlayer({lanes},()=>{},()=>{});
  assert.deepEqual(p.names,['master','kick','lead']);
  assert.equal(lanes.length,3);
  const js=source('studio.js');
  assert.match(js,/if \(lane\.silent===true\)[^]*No audio in this take[^]*continue;/);
  assert.match(js,/S\.player\.names\.filter\(l=>l!=='master' && audible\(l\)\)/);
});

test('only playback requests the measured end. Shorter parts go silent on both decoder paths',async t=>{
  const urls=[];
  t.mock.method(globalThis,'fetch',async url=>{
    urls.push(url);
    assert.ok(url.endsWith('/master') || url.endsWith('/bass'));
    return Response.json({rate:44100,page:131072,frames:url.endsWith('/master')?6297524:6209324});
  });
  const p=new StudioPlayer({id:'test',lanes:[{lane:'bass'}]},()=>{},()=>{});
  assert.equal(urls.length,0);
  const seconds=await p.length(140,p.abort.signal);
  assert.equal(Math.round(seconds*44100),6297524);
  assert.equal(await p.length(140,p.abort.signal),seconds);
  for(const profile of ['aac','flac']) {
    p.profile=profile;
    assert.equal((await p.getPage(1,48,p.abort.signal)).left.length,0);
    assert.equal(p.profile,profile);
  }
  const album=new StudioPlayer({recording:true,lanes:[]},()=>{},()=>{});
  assert.equal(await album.length(178,album.abort.signal),178);
  assert.equal(urls.length,2);
});

test('switching parts while opening does not lose the end of the master or the final selection',async t=>{
  const p=new StudioPlayer({id:'test',lanes:[{lane:'bass'}]},()=>{},()=>{});
  const messages=[];
  p.start=async()=>{
    p.ctx={resume:async()=>{}};
    p.engine={seek:at=>messages.push(at),mix:()=>{},play:async()=>{},loop:()=>{},node:{port:{postMessage:x=>messages.push(x)}}};
  };
  let resolveIndex;
  t.mock.method(globalThis,'fetch',(_url,{signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(new Error('cancelled')));
    resolveIndex=()=>resolve(Response.json({rate:44100,page:131072,frames:6297524}));
  }));
  let observed;
  p.onDuration=d=>{observed=d;};
  const play=p.play(141,['master'],140,[130,140]);
  p.select(['bass']);
  resolveIndex();
  await play;
  assert.equal(observed,6297524/44100);
  assert.equal(messages[0].end,6297524);
  assert.deepEqual(messages[0].lanes,[1]);
  assert.equal(messages[1],130);
});

function engineReady(p,events) {
  p.ctx={resume:async()=>{}};
  p.engine={
    node:{port:{postMessage:x=>events.push(x)}},
    seek:at=>events.push(at),pause(){},play:async()=>{},mix(){},clearLoop(){},
  };
}

test('pause and replay before the first master index arrives gets a fresh request',async t=>{
  const p=new StudioPlayer({id:'test',lanes:[]},()=>{},()=>{});
  const messages=[],signals=[];
  p.start=async()=>engineReady(p,messages);
  t.mock.method(globalThis,'fetch',(_url,{signal})=>{
    signals.push(signal);
    signal.throwIfAborted();
    if (signals.length===1) return new Promise((_,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason));
    });
    return Promise.resolve(Response.json({rate:44100,page:131072,frames:6297524}));
  });
  const first=p.play(1,['master'],140);
  p.pause();
  await Promise.all([first,p.play(35,['master'],140)]);
  assert.equal(signals.length,2);
  assert.equal(signals[0].aborted,true);
  assert.equal(p.waiting,false);
  assert.equal(p.playing,true);
  assert.equal(p.duration,6297524/44100);
  assert.deepEqual(messages.map(x=>x.op||x),['listen',35]);
});

test('a failed worklet load closes its audio context and does not poison the next tap',async()=>{
  const p=new StudioPlayer({id:'test',lanes:[]},()=>{},()=>{});
  const events=[];
  p.tables.set('master',{rate:44100,frames:441000});
  let attempts=0;
  p.start=async()=>{
    if (++attempts===1) {
      p.ctx={resume:async()=>{},close:async()=>events.push('closed')};
      throw Error('offline');
    }
    engineReady(p,events);
  };
  await assert.rejects(p.play(0,['master'],9),/offline/);
  p.pause();
  await p.play(5,['master'],9);
  assert.equal(attempts,2);
  assert.deepEqual(events.map(e=>e.op||e),['closed','listen',5]);
  assert.equal(p.waiting,false);
  assert.equal(p.playing,true);
});

test('a stalled response body times out without cancelling the whole performance',async t=>{
  const p=new StudioPlayer({id:'test',lanes:[]},()=>{},()=>{});
  let expire,cleared=0;
  t.mock.method(globalThis,'setTimeout',(fn,delay)=>{assert.equal(delay,12000);expire=fn;return 12;});
  t.mock.method(globalThis,'clearTimeout',id=>{assert.equal(id,12);cleared++;});
  t.mock.method(globalThis,'fetch',async(_url,{signal})=>({
    ok:true,json:()=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason))),
  }));
  const index=p.indexFor('master','/index',p.abort.signal);
  await Promise.resolve();
  expire();
  await assert.rejects(index,{name:'AbortError'});
  assert.equal(cleared,1);
  assert.equal(p.indexing.size,0);
  assert.equal(p.abort.signal.aborted,false);
});

function linkHarness(publicRoom,hash) {
  const text=source('studio.js');
  const links=text.slice(text.indexOf('  function listenForLinks()'),text.indexOf('  // ---- project ----'));
  const win=new EventTarget(),doc=new EventTarget(),location={hash};
  const S={library:[{id:'p20260101-001'}],opening:3,project:{id:'aaaa1111aaaa1111'}};
  doc.querySelector=q=>{assert.equal(q,'dialog[open]');return doc.dialog;};
  const opened=[];
  const initial=vm.runInNewContext(links+'\nlistenForLinks()',
    {location,document:doc,window:win,S,publicRoom,open:id=>{S.opening++;opened.push(id);}});
  return {opened,initial,S,doc,
    link(h){location.hash=h;win.dispatchEvent(new Event('hashchange'));},
    close(){doc.dialog=null;doc.dispatchEvent(new Event('close'));},
  };
}

test('same-tab deep links respect the room, wait for the note and follow only the final target',()=>{
  const p=linkHarness(false,'#p=aaaa1111aaaa1111');
  assert.equal(p.initial,'aaaa1111aaaa1111');
  p.link('#p=aaaa1111aaaa1111');
  p.link('#p=aaaa1111aaaa1111&test=1');
  p.link('#p=p20260101-001');
  p.link('#invite=1234');
  assert.deepEqual(p.opened,[]);
  p.doc.dialog=true;
  p.link('#p=bbbb1111bbbb1111');
  p.link('#p=cccc1111cccc1111');
  assert.deepEqual(p.opened,[]);
  p.close();
  p.close();
  assert.deepEqual(p.opened,['cccc1111cccc1111']);
  p.doc.dialog=true;
  p.link('#p=bbbb1111bbbb1111');
  p.S.opening++; // an explicit song choice intervened
  p.close();
  assert.deepEqual(p.opened,['cccc1111cccc1111']);
  p.link('#p=dddd1111dddd1111');
  assert.deepEqual(p.opened,['cccc1111cccc1111','dddd1111dddd1111']);
  const r=linkHarness(true,'#p=aaaa1111aaaa1111');
  assert.equal(r.initial,undefined);
  r.link('#p=bbbb1111bbbb1111');
  r.link('#p=p20260101-111');
  r.link('#p=p20260101-001');
  assert.deepEqual(r.opened,['p20260101-001']);
});

test('an ensemble has monitor headroom and returning to stereo removes the trim',()=>{
  const p=new StudioPlayer({lanes:[{lane:'kick'},{lane:'lead'}]},()=>{},()=>{});
  const values=[],audible=[];
  p.engine={strip:(at,value)=>values.push([at,value.gainDb,value.clip]),mix:(i,g,m)=>{if(!m)audible.push(i);},node:{port:{postMessage(){}}}};
  p.select(['kick','lead']);
  assert.deepEqual(audible,[1,2]);
  p.select(['master']);
  assert.deepEqual(values,[['master',-6,true],['master',0,false]]);
});

test('Projects promotes the measured take, keeps the new draft and isolates unknown identities',()=>{
  const js=source('studio.js');
  const library=vm.runInNewContext(js.slice(js.indexOf('function songLibrary('),js.indexOf('function takeName('))+'\nsongLibrary');
  const rows=library([
    {id:'new',song:'same',title:'House',genre:'house',made_at:'2026-12-16'},
    {id:'older',song:'same',title:'Signals in Orbit',genre:'house',certified:true,made_at:'2026-12-14'},
    {id:'one',title:'House',genre:'house',made_at:'2026-12-13'},
    {id:'two',title:'House',genre:'house',made_at:'2026-12-12'},
    {id:'mix',title:'Hybrid: House drums, R&B harmony',genre:'house',made_at:'2026-12-11'},
    {id:'cert',hybrid:true,genre:'trap',title:'Sparks after Rain',certified:true,made_at:'2026-12-10'},
  ]);
  assert.equal(rows.length,5);
  assert.equal(rows[0].primary.id,'older');
  assert.equal(rows[0].title,'Signals in Orbit');
  assert.equal(rows[0].takes[0].id,'new');
  assert.equal(rows[1].title,'House 02');
  assert.equal(rows[2].title,'House 01');
  assert.equal(rows[3].genre,'Hybrids');
  assert.equal(rows[4].genre,'Hybrids');
  assert.equal(library([]).length,0);
});

test('Surprise Me, Empi belongs to Projects and shows the roles behind a hybrid',()=>{
  const page=source('index.html'), js=source('studio.js');
  const library=page.match(/<dialog id="library"[\s\S]*?<\/dialog>/)[0];
  assert.match(library,/id="surprises"[^>]*hidden[\s\S]*id="surprise"[^>]*disabled[^>]*>Surprise Me, Empi</);
  assert.equal(page.split('Surprise Me, Empi').length,2);
  const describe=vm.runInNewContext(js.slice(js.indexOf('function describeChoice('),js.indexOf('function ideaRow('))+'\ndescribeChoice');
  assert.equal(describe({genre:'rnb',bpm:92,hybrid:false}),'Single style · R&B · 92 BPM');
  const roles={drums:'boom_bap',kit:'boom_bap',harmony:'rnb',melody:'rnb',bass:'boom_bap',orchestra:'rnb'};
  const hybrid=describe({roles,bpm:94,hybrid:true});
  assert.equal(hybrid,'Hybrid · 94 BPM · Boom-bap drums, kit and bass · R&B harmony, melody and orchestration');
  assert.equal(describe({roles:{...roles,bass:'house'},bpm:100,hybrid:true}).includes('House bass'),true);
  assert.match(js,/!publicRoom && account\?\.role==='founder'/);
});
