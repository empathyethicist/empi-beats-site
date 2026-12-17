import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Monitor,barAt,newest,unpack} from '../static/studio-app/monitor.js';
import {tempoMap} from '../static/studio-app/player.js';
import {gainView,cueAt,action,freshBeat,jamStatus,activeJam,groupsFor,facts} from '../static/studio-app/live.js';

test('track labels follow manual playback and the saved mix even when a later pass was discarded',()=>{
  const a={kick:{gainDb:-2.5}}, b={kick:{gainDb:1.5}};
  const t={events:[{phase:'writing'},{pass:1,changes:a},{pass:2,changes:b}]};
  assert.equal(gainView(t),b);
  t.kept=1;
  assert.equal(gainView(t),a);
  assert.equal(gainView(t,'master'),a);
  assert.equal(gainView(t,'mix2'),b);
  assert.equal(gainView(t,'mix3'),null);
  assert.equal(gainView(t,'rough'),null);
});

test('silent viewers can follow the next real change while the clip is still being made',()=>{
  const marks={bars:16,moments:[{bar:4,text:'A snare pickup'},{bar:5,text:'The hook begins'}]};
  assert.equal(cueAt({},1),'');
  assert.equal(cueAt(marks,1),'Bar 4 · A snare pickup');
  assert.equal(cueAt(marks,4),'Score · A snare pickup');
  assert.equal(cueAt(marks,5),'Score · The hook begins');
  assert.equal(cueAt(marks,6),'');
});

test('The audience is chosen from active invites and the current session names the actual parts',()=>{
  const projects=['a','b','c'].map(id=>({id,title:'Song '+id,made_at:'2026-12-15'}));
  const people=[{name:'Past',project:'a',expires:1},{name:'Piano',project:'b',joined:1,expires:1},{name:'Bass',project:'b',expires:999}];
  const eligible=groupsFor({projects,people},2);
  assert.deepEqual(eligible.map(g=>[g.id,g.names]),[['b',['Piano','Bass']]]);
  assert.deepEqual(groupsFor({projects,people:[]},2),[]);
  assert.equal(facts({styles:['uk_garage','rnb'],bpm:132,bars:64}),'UK garage × R&B · 132 BPM · 64 bars');
  assert.equal(facts({bpm:96,bars:80}),'96 BPM · 80 bars');
});

test('Bar boundaries round-trip at the same audio frame through project handoff, steps and tempo ramps',()=>{
  for(const bpm of [60,72.9,91,120,144,161.4,211]) {
    for(const ramps of [[],[{at_bar:6,over_bars:9,to_bpm:90},{at_bar:18,to_bpm:86}]]) {
      const tempo=tempoMap(bpm,ramps);
      const ends=Array.from({length:512},(_,i)=>Math.round(44100*tempo.secOfBar(i+2)));
      for(let bar=1;bar<=512;bar++) {
        const at=tempo.secOfBar(bar),frame=Math.round(44100*at);
        assert.equal(tempo.barAt(at),bar);
        assert.equal(tempo.barAt(frame/44100),bar);
        assert.equal(barAt(ends,frame),bar);
        if(bar>1) {
          assert.equal(tempo.barAt(at-1/44100),bar-1);
          assert.equal(barAt(ends,frame-1),bar-1);
        }
      }
    }
  }
});

test('Stale clocks, idle devices and unchanged legacy beats do not cause an automatic join',async t=>{
  const signal={beat:{bar:12,beat:0,bpm:100}};
  assert.equal(freshBeat(null),false);
  assert.equal(freshBeat({running:true}),false);
  assert.equal(freshBeat(signal),false);
  assert.equal(freshBeat(signal,signal),false);
  assert.equal(freshBeat({...signal,beat_age_ms:30000}),false);
  assert.equal(freshBeat({...signal,beat_age_ms:-1}),false);
  assert.equal(freshBeat({...signal,beat_age_ms:350}),true);
  assert.equal(freshBeat(signal,{beat:{...signal.beat,beat:3}}),true);
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{calls.push([url,opts.method]);return Response.json({...signal,beat_age_ms:65});});
  assert.equal(await activeJam(),true);
  assert.deepEqual(calls,[['/api/jam',undefined]]);
  assert.match(action({phase:'measuring',lane:'bass'}),/bass/);
});

test('automatic entry requires recent music and a fresh unmuted clock on the new node',async t=>{
  const beat={bar:0,beat:0,bpm:92};
  let report={beat,beat_age_ms:120,playing:true,muted:false};
  t.mock.method(globalThis,'fetch',async()=>Response.json(report));
  assert.equal(await activeJam(),true);
  for(const changes of [{playing:false},{muted:true},{muted:null},{beat_age_ms:4600},{beat_age_ms:null},{playing:null}]){
    report={beat,beat_age_ms:120,playing:true,muted:false,...changes};
    assert.equal(await activeJam(),false);
  }
  assert.equal(jamStatus({...report,beat_age_ms:5000},report,1).beat,undefined);
  assert.match(jamStatus({...report,playing:false}).label,/resting/);
  assert.match(jamStatus({...report,muted:true}).label,/muted/);
  assert.equal(jamStatus({beat},{beat},500).join,true);
  assert.equal(jamStatus({beat},{beat},5000).join,false);
});

test('A page carries the actual AAC packet sizes, priming and final sample count',()=>{
  const bytes=new Uint8Array(8+8*3);
  const head=new DataView(bytes.buffer);
  head.setUint32(0,1,true);head.setUint32(4,1495,true);
  for(const i of [0,1,2])bytes.set([255,241,80,128,1,31,252,10+i],8+i*8);
  const p=unpack(bytes.buffer);
  assert.deepEqual([...new Uint8Array(p.data)],[10,11,12]);
  assert.deepEqual(p.r,{bytes:3,sizes:[1,1,1],length:1495,skip:1});
  assert.throws(()=>unpack(bytes.slice(0,-1).buffer));
  head.setUint32(0,0,true);assert.throws(()=>unpack(bytes.buffer));
});

const take=()=>({id:'a',kept:1,revisions:['rough','mix1','mix2','master'],phase:'mixing',
  score:{ends:[44100,88200,132300,176400]},
  audio:{rough:{frames:176400,pages:3,finished:true},mix1:{pages:2,frames:131072},mix2:{pages:1,frames:65536},master:{pages:0}}});
function fixture() {
  const m=new Monitor(()=>{},()=>{});
  const nodes=[];
  m.ctx={currentTime:0,state:'running',resume:async()=>{},destination:{},createBufferSource(){
    const n={connect:x=>x,disconnect(){},start(...args){n.schedule=args;},stop(at){n.stopped=at;}};
    nodes.push(n);
    return n;
  }};
  m.read=async()=>({sampleRate:44100,length:65536});
  m.update(take());
  return {m,nodes};
}

test('Opening a take is silent, selects the kept mix and never plays an old page after a seek',async()=>{
  const {m,nodes}=fixture();
  assert.equal(m.playing,false);
  assert.equal(newest(m.take),'mix1');
  m.take.audio.master.pages=2;
  assert.equal(newest(m.take),'master');
  m.take.audio.master.error=true;
  assert.equal(newest(m.take),'mix1');
  let deliver;
  m.read=()=>new Promise(resolve=>{deliver=resolve;});
  m.play();
  const old=m.abort;
  m.stop();
  deliver({sampleRate:44100,length:65536});
  await new Promise(r=>setImmediate(r));
  assert.equal(old.signal.aborted,true);
  assert.equal(nodes.length,0);
  m.seek(88200);
  assert.equal(m.bar,3);
  m.update({...take(),id:'next'});
  assert.equal(m.position(),0);
});

test('A live comparison cuts at a scheduled beat, plays both bars and continues from the exact next frame',()=>{
  const {m,nodes}=fixture();
  m.clock={at:0,start:0};m.playing=true;m.until=75000;
  m.ctx.currentTime=.4;
  m.abort=new AbortController();
  const original=m.ctx.createBufferSource();m.sources.add(original);
  const change={key:'c',bar:3,frames:44100,db:2,lane:'bass'};
  m.take.changes=[change];
  m.offer={change,buffer:{length:88200}};
  m.wake=()=>{};
  assert.ok(m.schedule());
  const preview=nodes[1];
  assert.deepEqual(preview.schedule,[1]);
  assert.equal(original.stopped,1);
  assert.equal(m.comparison.phase,'next');
  m.ctx.currentTime=1.4;
  assert.equal(m.comparison.phase,'before');assert.equal(m.bar,3);
  m.ctx.currentTime=2.6;
  assert.equal(m.comparison.phase,'after');assert.equal(m.bar,3);
  m.ctx.currentTime=3;
  preview.onended();
  assert.equal(m.comparison,null);
  assert.equal(m.position(),44100);
  assert.equal(m.bar,2);
  assert.ok(m.playing);
  m.stop();
});

test('Loss of a change or an interruption stops its sound. A deliberately paused listener stays paused',()=>{
  const {m,nodes}=fixture();
  const change={key:'other',bar:1,frames:44100};
  m.frame=88200;
  m.take.changes=[change];
  m.offer={change,buffer:{length:88200}};
  assert.ok(m.schedule());
  nodes[0].onended();
  assert.equal(m.playing,false);
  assert.equal(m.frame,88200);
  m.offer={change,buffer:{length:88200}};
  m.schedule();
  m.update({...take(),changes:[]});
  assert.equal(m.playing,false);
  assert.equal(m.frame,88200);
});

import {parts,phase,strip,otherPass} from '../static/studio-app/mixing.js';
import {toParams,PARAM} from '../static/studio-app/engine/mixspec.js';

test('a live pass keeps the right players on dynamic cuts and clears old keys on return',()=>{
  const names=['kick','snare','bass','chords','lead'];
  const keyed=strip({midKey:'snare',mid2Key:'lead',midDb:-4,mid2Db:-3,midQ:.9,mid2Q:1.2,
    dynReleaseMs:100,duckKey:'kick',duckDb:6,duckReleaseMs:200});
  const params=x=>new Map(toParams(x,k=>names.indexOf(k)));
  const live=params(keyed);
  assert.deepEqual(['midKey','mid2Key','duckKey','duckDb','dynReleaseMs','duckReleaseMs','midQ','mid2Q']
    .map(k=>live.get(PARAM[k])),[1,4,0,6,100,200,.9,1.2]);
  const reset=params(strip());
  assert.deepEqual(['midKey','mid2Key','duckKey','duckDb'].map(k=>reset.get(PARAM[k])),[-1,-1,-1,0]);
});

test('compare a distinct EMPI balance on the same loop, including a return to the kept pass',()=>{
  const pass=(pass,midDb)=>({phase:'mixing',monitorVersion:2,pass,changes:{chords:{midDb}}});
  const events=[pass(1,-1),pass(2,-3),pass(3,-3)];
  const room={monitorVersion:2,pass:3,base:events[2].changes,lanes:['chords']};
  assert.equal(otherPass(events,room).pass,1);
  assert.equal(otherPass(events,{...room,pass:1,base:events[0].changes}).pass,3);
  assert.equal(otherPass([events[1]],room),null);
  assert.equal(otherPass(events,{...room,monitorVersion:undefined}),null);
  assert.equal(otherPass([{...events[0],monitorVersion:undefined}],room),null);
});

test('late listeners join the same point in a loop, including either side of the clock boundary',()=>{
  const r={at:2000,frames:44100*3};
  assert.equal(phase(r,6000),1);
  assert.equal(phase(r,1500),2.5);
  assert.equal(phase(r,8000),0);
});

test('a private offset follows the latest mix and never overwrites its channel',()=>{
  const base={gainDb:3,pan:.5,midDb:-3,midHz:525};
  const offset={gainDb:-2,pan:.9,midDb:1};
  const s=strip(base,offset);
  assert.equal(s.gainDb,1);assert.equal(s.pan,1);assert.equal(s.midDb,-2);assert.equal(s.midHz,525);
  assert.equal(strip({...base,gainDb:1},offset).gainDb,-1);
  assert.equal(strip(base).gainDb,3);
});

test('reject partial stem windows and overlong mobile loops before decoding',()=>{
  const r={sizes:Array(7).fill(10),lanes:Array(7),frames:44100};
  assert.equal(parts(r,new ArrayBuffer(70)).length,7);
  assert.throws(()=>parts(r,new ArrayBuffer(69)));
  assert.throws(()=>parts({...r,frames:44100*9},new ArrayBuffer(70)));
});

test('the red light follows EMPI only during a connected recording',async()=>{
  const {recorderLabel}=await import('../static/studio-app/live.js');
  const t={mode:'practice',active:true};
  assert.equal(recorderLabel(t,true),'Practice');
  t.mode='record';
  assert.equal(recorderLabel(t,true),'Recording');
  assert.equal(recorderLabel(t,false),'');
  t.active=false;
  assert.equal(recorderLabel(t,true),'');
  t.recorded=true;
  assert.equal(recorderLabel(t,true),'Recorded');
  assert.equal(recorderLabel({active:true},true),'');
});

test('note on loop follows the actual tempo map, even on the last frame',async()=>{
  const {loopBar}=await import('../static/studio-app/mixing.js');
  const ends=[200,320,400,520], room={bar:2,last:3,frames:200};
  assert.equal(loopBar(ends,room,0),2);
  assert.equal(loopBar(ends,room,.55),2);
  assert.equal(loopBar(ends,room,.6),3);
  assert.equal(loopBar(ends,room,1),3);
});
