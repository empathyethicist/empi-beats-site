import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('The published example has only bar measurements and public session facts',()=>{
  const example=JSON.parse(read('data/studio_study.json'));
  assert.deepEqual(Object.keys(example).sort(),['bars','bpm','finished','first','firstSound','notes','render','sectionBars','sections','tracks']);
  assert.equal(example.notes,2455);
  assert.equal(example.sections.length*example.sectionBars,example.bars);
  assert.ok(example.first<=example.firstSound && example.firstSound<example.render && example.render<example.finished);
  assert.deepEqual(example.tracks.map(t=>t.label),['kick','snare','hats','bass','music','chords','lead']);
  for(const t of example.tracks) {
    assert.deepEqual(Object.keys(t).sort(),['label','peak','written']);
    assert.equal(t.written.length,example.bars);
    assert.equal(t.peak.length,example.bars);
    assert.ok(t.written.every(n=>n===0 || n===1));
    assert.ok(t.peak.every(n=>n===null || Number.isInteger(n) && n>=-72 && n<=12));
  }
  const [kick,,,bass]=example.tracks;
  assert.ok(bass.written.slice(0,8).every(Boolean));
  assert.ok(bass.peak.slice(0,8).every(v=>v===null));
  assert.equal(bass.peak[8],-12);
  assert.ok(kick.peak[8]>kick.peak[7]);
  for(const track of [kick,bass]){
    assert.ok(track.peak.slice(56,64).every(p=>p===null));
    assert.ok(track.peak[64]>-72);
  }
});

test('Hugo produces a working study without private or external calls',{skip:!process.env.TEST_STUDY_BUILD},()=>{
  const html=read('public/how-it-works/index.html');
  const script=html.match(/<script>\s*(\(\(\)=>\{[\s\S]*?)<\/script>/)[1];
  new vm.Script(script);
  assert.doesNotMatch(script,/fetch\(|XMLHttpRequest|\/api\/|session_id|auth|sampler|\.wav|\.m4a/);
  assert.match(html,/2,455 note and drum events/);
  assert.match(html,/1\.11 s/);
  assert.match(html,/2\.60 s/);
  assert.match(html,/152\.8 s/);
  assert.match(html,/id="study-position"/);
});
