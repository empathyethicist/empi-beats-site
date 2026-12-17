import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { tour, samplerPreview } from '../static/studio-app/tour.js';

function fixture(t) {
  const node = () => ({setAttribute(){},textContent:''});
  const card = {
    _order:['before','new'].map((side) => ({src:'/2026-12-15-blind/'+side+'/house.m4a'})),
    _pads:[node(),node()], _time:node(), _seek:node(), _now:node(),
  };
  const players = [];
  globalThis.Audio = class extends EventTarget {
    constructor() { super(); this.paused = true; players.push(this); }
    async play() { this.paused = false; }
    pause() { this.paused = true; }
    removeAttribute(k) { delete this[k]; }
    load() { this.reset = true; }
  };
  t.after(()=>{delete globalThis.Audio;mock.restoreAll();});
  return {card,players};
}
const turn = () => new Promise((res)=>setImmediate(res));

test('A/B/C plays a whole passage in order, pauses on tap and shares a seek across letters',async t=>{
  const {card,players}=fixture(t);
  card._order=[...'ABC'].map(letter=>({letter,start_s:0,src:'/api/listening/example/13/'+letter+'.flac'}));
  card._pads.push({setAttribute(){}});
  const control=tour(card,String,true);
  t.after(()=>control.stop());
  for (const p of players) {p.duration=39;p.dispatchEvent(new Event('loadedmetadata'));}
  await turn();
  assert.equal(card._now.textContent,'Playing A');
  assert.equal(players[0].currentTime,0);
  players[0].currentTime=14;
  players[0].ontimeupdate();
  assert.equal(players[0].paused,false);
  control.jump(0);
  assert.equal(players[0].paused,true);
  control.jump(0);
  assert.equal(players[0].currentTime,14);
  card._seek.value='17';
  card._seek.onchange();
  players[0].onended();
  await turn();
  assert.equal(card._now.textContent,'Playing B');
  assert.equal(players[1].currentTime,17);
  control.jump(2);
  await turn();
  assert.equal(card._now.textContent,'Playing C');
  assert.equal(players[2].currentTime,17);
  players[2].onended();
  assert.equal(players[0].currentTime,17);
  assert.deepEqual(players.map(a=>a.paused),[false,true,true]);
  control.stop();
  assert.ok(players.every(a=>a.paused && !a.src));
});

test('Visible A/B repeats the same cut locally, seeks on both sides and releases the old audio', async (t) => {
  const {card,players} = fixture(t);
  const events = [];
  mock.method(globalThis,'fetch',async (url) => {
    const cue = url.split('?cue=')[1];
    events.push(cue);
    if (cue === 'info') return Response.json({seconds:160});
    return new Response('aac',{headers:{'content-type':'audio/mp4','content-length':3}});
  });
  const cleanup = mock.method(URL,'revokeObjectURL');
  const control = tour(card,String,true);
  await turn();
  assert.deepEqual(events,['info','info','48000','48000']);
  assert.equal(players[0].paused,false);
  players[0].onended();
  assert.equal(players[1].paused,false);
  assert.equal(players[0].paused,true);
  control.jump(0);
  assert.equal(events.length,4);
  card._seek.value = '78';
  card._seek.onchange();
  await turn();
  assert.deepEqual(events.slice(4),['78000','78000']);
  assert.equal(cleanup.mock.callCount(),2);
  control.stop();
  assert.equal(cleanup.mock.callCount(),4);
  assert.ok(players.every((a)=>a.paused && !a.src && a.reset));
  assert.equal(card._seek.disabled,true);
});

test('A fast swipe cancels both requests before a player is attached', async (t) => {
  const {card,players} = fixture(t);
  const requests = [];
  mock.method(globalThis,'fetch',async (u,{signal})=>{requests.push(signal);return Response.json({seconds:154});});
  const control = tour(card,String,true);
  control.stop();
  await turn();
  assert.equal(requests.length,2);
  assert.ok(requests.every((r)=>r.aborted));
  assert.equal(players.length,0);
});

test('Archive sample stays seekable and releases a pending metadata load', async (t)=>{
  const {card,players} = fixture(t);
  card._order = [{src:'/acquire-media/test.mp3'}];
  card._pads.length = 1;
  const control = tour(card,String,true);
  assert.equal(players[0].preload,'metadata');
  players[0].duration = 32;
  players[0].dispatchEvent(new Event('loadedmetadata'));
  await turn();
  assert.equal(players[0].currentTime,10);
  card._seek.value = '3';
  card._seek.onchange();
  assert.equal(players[0].currentTime,3);
  control.stop();
  assert.ok(players[0].reset);
  const other = tour(card,String,true);
  other.stop();
  players[1].dispatchEvent(new Event('loadedmetadata'));
  await turn();
  assert.ok(players[1].paused && !players[1].src);
});

test('If cueing is unavailable, both originals seek to the note at their own tempo',async t=>{
  const {card,players}=fixture(t);
  card._order[0].start_s=12;
  card._order[1].start_s=16;
  mock.method(globalThis,'fetch',async()=>new Response('not a table',{status:422}));
  const ctl=tour(card,String,true,1);
  t.after(()=>ctl.stop());
  await turn();
  for (const audio of players) {
    audio.duration=102;
    audio.dispatchEvent(new Event('loadedmetadata'));
  }
  await turn();
  assert.equal(players.length,2);
  assert.equal(players[1].currentTime,16);
  assert.equal(players[0].paused,true);
  ctl.jump(0);
  assert.equal(players[0].currentTime,12);
  assert.equal(players[1].paused,true);
  card._seek.value='23';
  card._seek.onchange();
  ctl.jump(1);
  assert.equal(players[1].currentTime,27);
});

test('A hung load retries once, exposes the archive, and accepts a new tap without losing the card',async t=>{
  const {card,players}=fixture(t);
  card._order=[{src:'/acquire-media/loc_jukebox/jukebox-92.mp3'}];
  card._pads.length=1;
  card._archive={hidden:true};
  t.mock.timers.enable({apis:['setTimeout']});
  const ctl=tour(card,String,true,0,250);
  t.after(()=>ctl.stop());
  t.mock.timers.tick(250);
  assert.equal(players[0].reset,true);
  t.mock.timers.tick(400);
  t.mock.timers.tick(250);
  t.mock.timers.tick(20000);
  assert.equal(players.length,2);
  assert.equal(card._archive.hidden,false);
  assert.match(card._now.textContent,/retry/);
  ctl.jump(0);
  const a=players[2];
  a.duration=72;
  a.dispatchEvent(new Event('loadedmetadata'));
  await turn();
  assert.equal(card._archive.hidden,true);
  assert.equal(a.paused,false);
  a.currentTime=25;
  ctl.jump(0);
  assert.equal(a.paused,true);
  t.mock.timers.tick(2000);
  ctl.jump(0);
  assert.equal(a.currentTime,25);
  assert.equal(a.paused,false);
  ctl.stop();
  t.mock.timers.tick(2000);
  assert.equal(players.length,3);
});

test('A stopped card never starts a delayed retry or steals sound from its neighbour',async t=>{
  const {card,players}=fixture(t);
  t.mock.timers.enable({apis:['setTimeout']});
  const ctl=tour(card,String,false);
  players[1].onerror();
  assert.ok(players.every(p=>p.paused && p.reset));
  ctl.stop();
  t.mock.timers.tick(4000);
  assert.equal(players.length,2);
  assert.equal(card._now.textContent,'');
});

test('A tap plays a browser-blocked side, and a late promise from an old side cannot reclaim it',async t=>{
  const {card,players}=fixture(t);
  const ctl=tour(card,String,false);
  t.after(()=>ctl.stop());
  let reject;
  players[0].play=()=>new Promise((_,bad)=>{reject=bad;});
  for (const a of players) {
    a.duration=4;
    a.dispatchEvent(new Event('loadedmetadata'));
  }
  await turn();
  ctl.jump(1); await turn();
  reject(new Error('cancelled'));
  await turn();
  assert.equal(card._now.textContent,'Playing 2');
  players[0].play=()=>Promise.reject(new DOMException('Requires tap','NotAllowedError'));
  ctl.jump(0); await turn();
  assert.equal(card._now.textContent,'Tap to play');
  players[0].play=Audio.prototype.play;
  ctl.jump(0); await turn();
  assert.equal(card._now.textContent,'Playing 1');
});

test('Cue truncation cannot leave one side playing alone or silently compare the wrong bar',async t=>{
  const {card,players}=fixture(t);
  card._order[0].start_s=12;
  card._order[1].start_s=14;
  const calls=[];
  mock.method(globalThis,'fetch',async url=>{
    const cue=url.split('?cue=')[1];calls.push(cue);
    return cue==='info' ? Response.json({seconds:78})
      : new Response('abc',{headers:{'content-length':cue==='12000'?10:3,'content-type':'audio/mp4'}});
  });
  const ctl=tour(card,String,true);
  t.after(()=>ctl.stop());
  await turn();
  assert.deepEqual(calls,['info','info','12000','14000']);
  assert.ok(players.every(a=>a.paused && a.src.startsWith('/')));
  assert.equal(players.length,2);
});

function sampler(t) {
  const {players}=fixture(t);
  function button() {
    return { setAttribute(name,value){ this[name]=value; },removeAttribute(name){ delete this[name]; } };
  }
  const row={button:button(),message:{},label:'What EMPI tried',src:'/sampler-media/id/tour-v1.m4a',
    segments:Array.from({length:6},(_,i)=>({start:i*3.04,end:(i+1)*3.04})),
    best:Array.from({length:6},(_,i)=>({said:'Tone '+(i+1),words:['warm']})),
    buttons:Array.from({length:6},button)};
  const ready=audio=>{
    audio.readyState=2;
    audio.dispatchEvent(new Event('loadedmetadata'));
    audio.dispatchEvent(new Event('playing'));
  };
  return {players,row,ready};
}

test('only the current preview can advance the sampler and only at a natural end',t=>{
  const {players,row,ready}=sampler(t);
  const samples=samplerPreview();
  t.after(samples.stop);
  let advances=0;
  row.onEnd=()=>advances++;
  samples.select(row);
  ready(players[0]);
  samples.pause();
  players[0].dispatchEvent(new Event('ended'));
  assert.equal(advances,0);
  samples.stop();
  samples.select(row);
  ready(players[1]);
  players[0].dispatchEvent(new Event('ended'));
  assert.equal(advances,0);
  players[1].dispatchEvent(new Event('ended'));
  players[1].dispatchEvent(new Event('ended'));
  assert.equal(advances,1);
  assert.ok(players[1].reset && !players[1].src);
});

test('tapping a numbered pad can start cold and switching sides releases its light and audio',t=>{
  const {players,row,ready}=sampler(t);
  const ctl=samplerPreview();
  t.after(ctl.stop);
  ctl.select(row,row.segments[4].start);
  const a=players[0];
  ready(a);
  assert.equal(a.currentTime,row.segments[4].start);
  assert.equal(row.buttons[4]['aria-current'],'true');
  const side={...row,button:{setAttribute(k,v){ this[k]=v; }},label:'the flip',src:'/after.m4a',segments:null,buttons:[]};
  ctl.select(side);
  assert.ok(a.reset && !a.src);
  assert.equal(row.button['aria-pressed'],'false');
  assert.equal(row.buttons[4]['aria-current'],undefined);
  ready(players[1]);
  assert.equal(side.button['aria-pressed'],'true');
  assert.equal(side.message.textContent,'Playing the flip');
  ctl.select(side);
  assert.equal(side.button['aria-pressed'],'false');
  ctl.select(side);
  assert.equal(players.length,2);
  assert.equal(side.button['aria-pressed'],'true');
});

test('the six audition jumps seek one player and pause resumes at the exact position',t=>{
  const {players,row,ready}=sampler(t);
  const samples=samplerPreview();
  t.after(samples.stop);
  samples.select(row);
  samples.select(row,row.segments[3].start);
  assert.equal(players.length,1);
  const a=players[0];
  ready(a);
  assert.equal(a.currentTime,row.segments[3].start);
  assert.equal(row.buttons[3]['aria-current'],'true');
  assert.match(row.message.textContent,/4 of 6.*Tone 4/);
  a.currentTime=9.8;
  samples.select(row);
  assert.ok(a.paused);
  samples.select(row);
  assert.equal(a.currentTime,9.8);
  assert.equal(players.length,1);
  samples.select(row,0);
  assert.equal(a.currentTime,0);
  a.dispatchEvent(new Event('seeked'));
  assert.equal(row.buttons[0]['aria-current'],'true');
  assert.equal(row.buttons[3]['aria-current'],undefined);
  samples.pause();
  assert.ok(a.paused);
  samples.stop();
  assert.ok(row.message.hidden && a.reset && !a.src);
  assert.equal(row.button['aria-pressed'],'false');
  assert.ok(row.buttons.every(b=>!b['aria-current']));
});

test('changing sounds releases the previous request and late events cannot interrupt another row',t=>{
  const {players,row,ready}=sampler(t);
  const samples=samplerPreview();
  t.after(samples.stop);
  samples.select(row);
  const second={...row,src:'/sampler-media/id/after-v1.m4a',label:'After',segments:null,buttons:[]};
  samples.select(second);
  const [a,b]=players;
  ready(b);
  a.dispatchEvent(new Event('ended'));
  a.dispatchEvent(new Event('error'));
  assert.equal(players.length,2);
  assert.equal(row.message.textContent,'Playing After');
  assert.ok(a.reset && !a.src && !b.paused);
  b.dispatchEvent(new Event('ended'));
  assert.ok(b.reset && !b.src && row.message.hidden);
});

test('one fresh request restores an interrupted tour, a second failure waits for a deliberate retry',t=>{
  const {players,row,ready}=sampler(t);
  const samples=samplerPreview();
  t.after(samples.stop);
  samples.select(row);
  ready(players[0]);
  players[0].currentTime=12.4;
  players[0].dispatchEvent(new Event('error'));
  assert.equal(players.length,2);
  assert.ok(players[0].reset);
  assert.match(players[1].src,/retry=1/);
  ready(players[1]);
  assert.equal(players[1].currentTime,12.4);
  assert.match(row.message.textContent,/5 of 6/);
  players[1].dispatchEvent(new Event('error'));
  assert.match(row.message.textContent,/retry/);
  assert.equal(players.length,2);
  samples.select(row);
  ready(players[2]);
  assert.equal(players[2].currentTime,12.4);
  players[2].pause();
  players[2].dispatchEvent(new Event('pause'));
  assert.equal(row.button['aria-pressed'],'false');
});

test('a phone interruption stops the watchdog and resumes only the interrupted side',async t=>{
  const {card,players}=fixture(t);
  t.mock.timers.enable({apis:['setTimeout']});
  const ctl=tour(card,String,false,0,250);
  t.after(()=>ctl.stop());
  for(const a of players){ a.duration=180; a.dispatchEvent(new Event('loadedmetadata')); }
  await turn();
  const [a,b]=players;
  a.currentTime=55.6;
  a.pause();a.onpause?.();
  assert.match(card._now.textContent,/Paused/);
  t.mock.timers.tick(20000);
  assert.equal(players.length,2);
  assert.ok(a.paused&&b.paused);
  ctl.jump(0);
  await turn();
  assert.equal(a.currentTime,55.6);
  assert.ok(!a.paused);
  ctl.jump(1);
  a.onpause?.();
  await turn();
  assert.equal(b.currentTime,54);
  assert.match(card._now.textContent,/Playing 2/);
  b.currentTime=56.2;
  b.pause();b.onpause?.();
  ctl.jump(0);
  assert.equal(a.currentTime,54);
  assert.ok(b.paused);
  ctl.stop();
  assert.equal(a.onpause,null);
});

test('a stalled sampler that keeps sending the same time gets one retry and stops',t=>{
  const {players,row,ready}=sampler(t);
  t.mock.timers.enable({apis:['setTimeout']});
  const ctl=samplerPreview(500);
  t.after(ctl.stop);
  ctl.select(row);
  ready(players[0]);
  const a=players[0];
  a.currentTime=2.31;
  a.dispatchEvent(new Event('timeupdate'));
  for(let i=0;i<6;i++){
    t.mock.timers.tick(100);
    a.dispatchEvent(new Event('timeupdate'));
  }
  assert.equal(players.length,2);
  ready(players[1]);
  assert.equal(players[1].currentTime,2.31);
  t.mock.timers.tick(600);
  assert.match(row.message.textContent,/retry/);
  t.mock.timers.tick(20000);
  assert.equal(players.length,2);
});

test('repeated transfer failure at the same second waits for a person after one retry',async t=>{
  const {card,players}=fixture(t);
  t.mock.timers.enable({apis:['setTimeout']});
  const ctl=tour(card,String,false,0,250);
  t.after(()=>ctl.stop());
  for(const n of [0,2]){
    for(const a of players.slice(n)){ a.duration=180; a.dispatchEvent(new Event('loadedmetadata')); }
    await turn();
    const a=players[n];
    a.currentTime=56;
    a.ontimeupdate();
    t.mock.timers.tick(250);
    t.mock.timers.tick(400);
  }
  assert.equal(players.length,4);
  assert.match(card._now.textContent,/retry/);
  assert.ok(players.every(p=>p.reset));
});
