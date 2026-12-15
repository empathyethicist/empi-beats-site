import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const load = (name) => readFileSync(new URL('../../static/studio-app/engine/'+name,import.meta.url));
const module = new WebAssembly.Module(load('empi_studio_engine.wasm'));
const PAGE = 131072;

function rig() {
  let Processor;
  const messages = [];
  vm.runInNewContext(load('worklet.js').toString(), {
    WebAssembly, sampleRate:44100, currentTime:0, registerProcessor:(_,p) => { Processor = p; },
    AudioWorkletProcessor:class { port = { postMessage(value) { messages.push(value); } }; }
  });
  const p = new Processor({processorOptions:{module}});
  const send = (op, data={}) => p.port.onmessage({data:{op,...data}});
  const render = () => {
    const left = new Float32Array(128), right = new Float32Array(128);
    p.process([[],[],[],[]],[[left,right]]);
    return left;
  };
  const page = (lane, page, value, generation=1) => {
    const data = new Float32Array(PAGE).fill(value);
    send('page',{lane,page,generation,left:data,right:data});
  };
  send('lane'); send('lane');
  send('listen',{lanes:[0,1],end:PAGE*100,generation:1});
  send('play',{on:true});
  return {p,messages,send,render,page};
}

test('A slow lane holds the whole transport. Stale replies cannot play', () => {
  const {p,messages,send,render,page} = rig();
  assert.equal(render()[0],0);
  assert.equal(messages.filter((m)=>m.op==='request').length,2);
  page(0,0,.125); page(1,0,.125,0);
  assert.equal(render()[0],0);
  assert.equal(p.core.frame,0);
  page(1,0,.25);
  assert.equal(render()[0],.375);
  assert.equal(p.core.frame,128);
  send('listen',{lanes:[1],end:PAGE*100,generation:2});
  assert.equal(render()[0],.25);
  send('play',{on:false});
  assert.equal(render()[0],0);
  assert.equal(p.core.frame,256);
});

test('Unaligned seeks, page edges and a loop inside one quantum remain on the requested sample', () => {
  const {p,send,render,page} = rig();
  send('listen',{lanes:[1],end:PAGE*100,generation:2});
  send('seek',{frame:PAGE-29});
  render();
  page(1,0,.125,2); page(1,1,.25,2);
  const a = render();
  assert.equal(a[28],.125);
  assert.equal(a[29],.25);
  send('loop',{start:PAGE-64,end:PAGE+64});
  send('seek',{frame:PAGE+41});
  const b = render();
  assert.equal(b[22],.25);
  assert.equal(b[23],.125);
  assert.equal(b[87],.25);
  assert.equal(p.core.frame,PAGE+41);
});

test('A single audible lane only asks for its current and adjacent regions on a long project', () => {
  const {p,send,render,page,messages} = rig();
  send('listen',{lanes:[0],end:PAGE*100,generation:2});
  for (let i=0;i<88;i++) {
    send('seek',{frame:PAGE*i+PAGE-777});
    render(); page(0,i,.125,2); page(0,i+1,.25,2); render();
    assert.ok(p.pages.pages.size<=2);
  }
  assert.ok(messages.filter((m)=>m.op==='request').every((m)=>m.lane===0));
});
