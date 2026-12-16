// The built wasm + the built core.js, exactly as the browser runs them, rendering offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'static', 'studio-app', 'engine');
const { EngineCore } = await import(join(out, 'core.js'));
const module = new WebAssembly.Module(readFileSync(join(out, 'empi_studio_engine.wasm')));
const make = (sr = 48000) => new EngineCore(new WebAssembly.Instance(module, {}), sr);
const tone = (frames, v) => { const a = new Float32Array(frames * 2); a.fill(v); return a; };

test('the built engine plays a clip on its frame, through the wasm', () => {
  const e = make(); const b = e.addBuffer(tone(1000, 0.5)); const l = e.addLane();
  e.addClip(l, { buf: b, start: 200, len: 500 });
  e.play(true);
  const s = e.process(256);
  assert.equal(s[2 * 199], 0); assert.equal(s[2 * 200], 0.5);
  assert.equal(e.frame, 256);
});

test('a tempo ramp and a bar-boundary swap land where the renderer says', () => {
  const e = make(1000); const a = e.addBuffer(tone(20000, 1)); const b = e.addBuffer(tone(20000, -1)); const l = e.addLane();
  e.tempo(120, [{ atBar: 2, toBpm: 60, overBars: 0 }]); // bars 1–2 at 120 (2 s each), then 60 (4 s each)
  e.addClip(l, { buf: a, start: 0, len: 20000 });
  e.play(true); e.process(4500);
  const at = e.swap(l, 1, 0, { buf: b, start: 0, len: 20000 });
  assert.equal(at, 8000, 'after 4.5 s the next bar (bar 3 starts at 4 s, bar 4 at 8 s) is at 8 s');
  const s = e.process(4000);
  assert.equal(s[2 * 3499], 1); assert.equal(s[2 * 3500], -1);
});

test('filter, width and sends follow the same frame when bouncing or in phone-size blocks',async()=>{
  const {mixOffline}=await import(join(out,'offline.js'));
  const {moveFrames}=await import(join(out,'mixspec.js'));
  const rate=48000;
  const audio=new Float32Array(rate*2);
  for(let k=0;k<rate;k++) {
    audio[2*k]=.3+.12*(k%2?1:-1);
    audio[2*k+1]=.1+.12*(k%2?1:-1);
  }
  const move={seconds:[.1,.2,.35,.4],filter:.9,width:0,delay:1.6,reverb:.4};
  const spec={schema:'empi_mix_v1',lanes:{lead:{sendDelay:.3,sendReverb:.05}},automation:{lead:[move]}};
  const play=(s,block)=>mixOffline(module,rate,[{name:'lead',data:audio}],s,{taps:true,block,tailSeconds:.2});
  const bounced=play(spec,4096);
  const live=play(spec,128);
  assert.deepEqual(live.mix,bounced.mix);
  const l=live.taps.lead;
  assert.equal(l[8000],audio[8000]);
  assert.equal(l[24000],l[24001]);
  assert.ok(Math.abs(l[24000]-l[24002])<.06);
  assert.equal(l[43000],audio[43000]);
  const flat=play({...spec,automation:{lead:[{...move,delay:1,reverb:1}]}},4096);
  assert.deepEqual(flat.taps,live.taps,'send moves leave the direct path alone');
  assert.ok(live.mix.some((x,i)=>Math.abs(x-flat.mix[i])>.001));
  assert.throws(()=>moveFrames([move,move],rate),/Overlapping/);
  assert.throws(()=>moveFrames([{...move,width:2}],rate),/amount/);
  assert.throws(()=>moveFrames([{...move,filter:NaN}],rate),/amount/);
  assert.throws(()=>moveFrames([{seconds:[1,1,2,3]}],rate),/invalid move/);
  assert.throws(()=>moveFrames(Array(129).fill(move),rate),/count/);
});

test('large buffers survive memory growth', () => {
  const e = make(); const ids = [];
  for (let i = 0; i < 6; i++) ids.push(e.addBuffer(tone(48000 * 10, i / 10)));
  const l = e.addLane(); e.addClip(l, { buf: ids[5], start: 0, len: 100 }); e.play(true);
  assert.ok(Math.abs(e.process(8)[0] - 0.5) < 1e-6);
});

test('meters report per lane', () => {
  const e = make(); const b = e.addBuffer(tone(1000, 0.25)); const l = e.addLane();
  e.addClip(l, { buf: b, start: 0, len: 1000 }); e.play(true); e.process(128);
  assert.ok(Math.abs(e.meter(l).peak - 0.25) < 1e-6);
});

test('live input ports: each port plays on its own lane', () => {
  const e = make(); const a = e.addLane(); const b = e.addLane();
  e.inputLane(0, a); e.inputLane(1, b);
  e.input(0, new Float32Array(8).fill(0.1), new Float32Array(8).fill(0.1), 8); e.input(1, new Float32Array(8).fill(0.2), new Float32Array(8).fill(0.2), 8);
  const s = e.process(8); assert.ok(Math.abs(s[0] - 0.3) < 1e-6);
  assert.ok(Math.abs(e.meter(b).peak - 0.2) < 1e-6);
});

test('mix settings by name reach the strip: the master clipper holds its ceiling', async () => {
  const { PARAM, toParams, MASTER } = await import(join(out, 'mixspec.js'));
  const e = make(); const b = e.addBuffer(tone(2000, 0.9)); const l = e.addLane();
  e.addClip(l, { buf: b, start: 0, len: 2000 }); e.play(true);
  for (const [id, v] of toParams({ clip: true, clipDb: -6, gainDb: 12 }, () => undefined)) e.param(MASTER, id, v);
  e.process(1024); const s = e.process(256);
  assert.ok(Math.max(...s) <= Math.pow(10, -6 / 20) + 1e-4);
  assert.equal(PARAM.duckKey, 18);
  assert.throws(() => toParams({ loudness: 3 }, () => 0), /no mix setting loudness/);
  assert.deepEqual(toParams({ position: { azimuth: 30, elevation: 0, distance: 1 }, binaural: 'near', mid2Key: 'lead' }, (n) => (n === 'lead' ? 6 : undefined)), [[PARAM.mid2Key, 6]], 'immersive fields ride along; keys resolve');
});

test('offline: the same engine mixes a song with a spec, with taps and a tail', async () => {
  const { mixOffline } = await import(join(out, 'offline.js'));
  const lanes = [{ name: 'kick', data: tone(4800, 0.5) }, { name: 'bass', data: tone(4800, 0.5) }];
  const spec = { schema: 'empi_mix_v1', lanes: { bass: { gainDb: -6 } }, master: { clip: true, clipDb: -1 } };
  const a = mixOffline(module, 48000, lanes, spec, { taps: true, tailSeconds: 0.1 });
  const b = mixOffline(module, 48000, lanes, spec, { taps: true, tailSeconds: 0.1 });
  assert.equal(a.frames, 4800 + 4800);
  assert.ok(Math.abs(a.taps.bass[2 * 4000] - 0.5 * Math.pow(10, -6 / 20)) < 1e-3);
  assert.ok(Math.max(...a.mix) <= Math.pow(10, -1 / 20) + 1e-4, 'the master clipper holds');
  assert.deepEqual(a.mix, b.mix, 'deterministic');
});
