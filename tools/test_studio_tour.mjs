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
