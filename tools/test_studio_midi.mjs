import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PadInput,readHit,makeTake,appAction} from '../static/studio-app/pads.js';
test('note-on velocity, optional channel, offset and four banks',()=>{
  assert.deepEqual(readHit([0x99,36,101],{channel:10}),{index:0,bank:0,velocity:101,note:36,channel:10});
  for(const msg of [[0x90,36,0],[0x80,36,50],[0x90,35,100],[0x90,52,60],[0xB0,36,64],[0xf8],[0x90,36],[0x90,36,128]])
    assert.equal(readHit(msg),null);
  assert.equal(readHit([0x99,36,99],{channel:1}),null);
  assert.equal(readHit([0x90,48,1],{base:48}).index,0);
  assert.equal(readHit([0x9f,99,99],{count:64}).bank,3);
  assert.equal(readHit([0x90,100,1],{count:64}),null);
});
class Port extends EventTarget {
  constructor(id){super();this.id=id;this.name=id;this.state='connected';}
  strike(n=36){const e=new Event('midimessage');e.data=[144,n,94];this.dispatchEvent(e);}
}
test('one input, reconnect, no duplicate triggers or takeover, detach on close',()=>{
  const a=new Port('a'),b=new Port('b'),access=new EventTarget();
  access.inputs=new Map([[a.id,a]]);
  const notes=[], changed=[];
  const input=new PadInput((...x)=>notes.push(x),x=>changed.push(x));
  input.attach(access);
  access.dispatchEvent(new Event('statechange'));a.strike();
  assert.equal(notes.length,1);
  access.inputs.set(b.id,b);a.state='disconnected';access.dispatchEvent(new Event('statechange'));
  a.strike();b.strike();assert.equal(notes.length,1);
  a.state='connected';access.dispatchEvent(new Event('statechange'));a.strike();
  assert.equal(notes.length,2);
  input.choose('b');a.strike();b.strike();
  assert.equal(notes.length,3);
  input.detach();b.strike();access.dispatchEvent(new Event('statechange'));a.strike();
  assert.equal(notes.length,3);
});
test('learn one note and persist mapping by device, with zero velocity ignored',()=>{
 const hits=[],a=new Port('a'), access=new EventTarget(),memory=new Map();
 access.inputs=new Map([[a.id,a]]);
 const input=new PadInput(h=>hits.push(h),()=>{}, {getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)});
 input.attach(access);input.learn(4);a.strike(60);
 assert.equal(hits.at(-1).index,4);input.detach();
 input.attach(access);a.strike(60);assert.equal(hits.at(-1).index,4);
 input.configure({channel:10});a.strike(60);assert.equal(hits.length,2);
 input.detach();
});
test('a local MIDI recording keeps velocity and ends with an all-notes-released track',()=>{
 const track=makeTake([{ms:0,note:36,velocity:88,channel:10},{ms:500,note:37,velocity:96,channel:10}],120);
 const bytes=Buffer.from(track);
 assert.equal(bytes.toString('ascii',0,4),'MThd');
 assert.equal(bytes.readUInt32BE(18),bytes.length-22);
 assert.ok(bytes.includes(Buffer.from([0x99,36,88])));
 assert.ok(bytes.includes(Buffer.from([0x89,37,0])));
 assert.ok(bytes.includes(Buffer.from([0xff,0x51,3,7,161,32])));
 assert.deepEqual([...bytes.subarray(-3)],[255,47,0]);
});

import {voice} from '../static/studio-app/pads.js';
test('the shared local pad kit has 64 finite, audible, bounded one-shots',()=>{
  for(let k=0;k<64;k++) {
    const audio=voice(k%16,Math.floor(k/16),44100);
    assert.ok(audio.length<=44100);
    assert.ok(audio.every(x=>Number.isFinite(x) && Math.abs(x)<=1));
    assert.ok(audio.some(x=>Math.abs(x)>.05));
  }
});

test('only the app consumes native actions and browser failures fall back',()=>{
  const messages=[],bridge={postMessage:value=>messages.push(value)};
  assert.equal(appAction('pads',74),false);
  assert.equal(appAction('pads',74,bridge),true);
  assert.equal(appAction('pads',NaN,bridge),true);
  assert.equal(appAction('save','https://studio.empibeats.com/account/android',bridge),true);
  assert.equal(appAction('share','https://studio.empibeats.com/studio/#invite=fixture',bridge),true);
  assert.equal(appAction('save','https://studio.empibeats.com.other/archive',bridge),false);
  assert.equal(appAction('pads',121,{postMessage(){throw Error();}}),false);
  assert.equal(appAction('signin','anything',bridge),false);
  assert.deepEqual(messages,['pads:74','pads:120','save:https://studio.empibeats.com/account/android',
    'share:https://studio.empibeats.com/studio/#invite=fixture']);
});
