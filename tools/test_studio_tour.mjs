import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { tour } from '../static/studio-app/tour.js';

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
