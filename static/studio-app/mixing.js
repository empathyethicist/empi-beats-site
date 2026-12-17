import {StudioEngine} from './engine/engine.js';

const $=id=>document.getElementById('mix-'+id);
const label=x=>x[0].toUpperCase()+x.slice(1);
const flat={gainDb:0,pan:0,midDb:0};
const signed=n=>(n>0?'+':'')+Number(n.toFixed(1));
const duration=r=>r.frames/44100;
export function phase(r,now) {
  const d=duration(r);
  return (((now-r.at)/1000)%d+d)%d;
}

// Values from the room are relative to the current EMPI pass. A private
// preview lasts until the listener applies or resets it, or changes takes.
export function strip(base={},offset=flat) {
  // Send explicit resets when the previous pass used a sidechain. The
  // audio worklet retains any parameter omitted by a later message.
  return {gainDb:(base.gainDb??0)+offset.gainDb,pan:Math.max(-1,Math.min(1,(base.pan??0)+offset.pan)),
    midDb:(base.midDb??0)+offset.midDb,midHz:base.midHz || 1000,
    mid2Db:base.mid2Db??0,mid2Hz:base.mid2Hz || 2000,hpHz:base.hpHz??0,
    midQ:base.midQ??1,mid2Q:base.mid2Q??1,midKey:base.midKey??null,mid2Key:base.mid2Key??null,
    dynReleaseMs:base.dynReleaseMs??150,duckKey:base.duckKey??null,
    duckDb:base.duckKey ? base.duckDb??0 : 0,duckReleaseMs:base.duckReleaseMs??120};
}

// Only the current take's monitor settings can be auditioned against its
// loaded parts. An earlier take or a legacy summary lacks this contract.
export function otherPass(events,room) {
  if (room.monitorVersion!==2) return null;
  for (const e of (events||[]).slice().reverse()) {
    if (e.phase!=='mixing' || e.monitorVersion!==2 || e.pass===room.pass || !e.changes) continue;
    const changed=room.lanes.filter(lane=>{
      const a=strip(room.base[lane]), b=strip(e.changes[lane]);
      return Object.keys(a).some(k=>a[k]!==b[k]);
    });
    if (changed.length) return {pass:e.pass,base:e.changes,changed};
  }
  return null;
}
export function parts(room,bytes) {
  if (room.sizes.length!==7 || room.lanes.length!==7 || room.frames<=0 || room.frames>8*44100 ||
    room.sizes.some(n=>!Number.isInteger(n)||n<4||n>2097152) ||
    room.sizes.reduce((a,b)=>a+b,0)!==bytes.byteLength) throw Error('Incomplete audio');
  let at=0;
  return room.sizes.map(n=>bytes.slice(at,at+=n));
}

// The loop and the stereo player run independently. Follow the engine's
// playback position and tempo map, even when the two bars differ in length.
export function loopBar(ends,r,progress) {
  const start=ends[r.bar-2]||0;
  const frame=start+Math.min(r.frames-1,Math.floor(progress*r.frames));
  return Math.min(r.last,ends.findIndex(end=>frame<end)+1);
}

export function mixingRoom({post,stopOther,artist,note,listen}) {
  let take,r,lane,preview,anchor,comparing=false,solo=false,saving=false;
  let alternative=null, earlier=false;
  let engine,ctx,loading,playing=false,epoch=0,clockOffset=0;
  const controls=Object.keys(flat);
  const tell=text=>{$('status').textContent=text;};
  function apply() {
    if (!engine) return;
    r.lanes.forEach((name,i)=>{
      const offset=comparing ? flat : name===lane && preview ? preview : r.edits[name];
      engine.strip(i,strip((earlier?alternative:r).base[name],offset));
      engine.mix(i,1,solo && name!==lane);
    });
  }
  function refresh() {
    if (!r) return;
    const d=comparing?flat:preview||r.edits[lane]||flat;
    const heard=earlier?alternative:r;
    const current=strip(heard.base[lane],d);
    $('level').textContent=signed(current.gainDb)+' dB';
    $('freq').textContent=Math.round(current.midHz)+' Hz';
    $('part').value=lane;
    $('part').disabled=!!preview || saving;
    for(const key of controls) {
      const v=d[key];
      const value=key==='pan'?(v===0?'Center':Math.round(Math.abs(v)*100)+(v<0?' L':' R')):signed(v)+' dB';
      $(key).value=v;
      $(key).disabled=comparing || saving;
      $(key).setAttribute('aria-valuetext',value);
      $(key+'-value').textContent=value;
    }
    $('start').textContent=loading?'Cancel':playing?'Pause loop':'Play loop';
    $('start').setAttribute('aria-pressed',String(playing));
    $('solo').setAttribute('aria-pressed',String(solo));
    $('pass').hidden=!alternative;
    $('pass').disabled=saving;
    $('pass').setAttribute('aria-pressed',String(earlier));
    if (alternative) $('pass').textContent='Hear pass '+(earlier?r:alternative).pass;
    $('compare').setAttribute('aria-pressed',String(comparing));
    $('compare').disabled=!preview && !r.sequence;
    $('compare').textContent=comparing && (preview || r.sequence)?'Back to mix':'Hear EMPI only';
    $('note').hidden=artist || !take.active;
    $('note').disabled=!playing || saving;
    $('apply').hidden=artist || !take.active;
    $('apply').disabled=!preview || comparing || saving || anchor!==r.sequence+'/'+r.pass || r.sequence>=200;
    $('undo').textContent=r.lastMove?'Undo '+label(r.lastMove):'Undo move';
    $('undo').hidden=artist || !take.active || !r.sequence;
    $('undo').disabled=!!preview || comparing || saving || r.sequence>=200;
    $('reset').disabled=!preview || saving;
    const move=r.edits[r.lastMove]||flat;
    const adjustments=[move.gainDb && signed(move.gainDb)+' dB',move.pan && 'pan '+Math.round(Math.abs(move.pan)*100)+(move.pan<0?' L':' R'),
      move.midDb && 'EQ '+signed(move.midDb)+' dB'].filter(Boolean).join(', ');
    const difference=alternative?' · '+alternative.changed.map(label).join(', ')+' changed':'';
    const founder=!comparing && r.lastMove?'   /   Founder · '+label(r.lastMove)+' '+(adjustments||'reset'):'';
    $('activity').textContent='EMPI · Pass '+heard.pass+difference+founder;
    $('state').textContent=comparing?'EMPI alone':preview?'Private preview':take.active?'Following live':'Listen back';
    apply();
  }
  function pause() {
    ++epoch;
    loading?.abort();loading=null;
    playing=false;
    if (engine) {engine.pause();engine.onState=null;engine.node.disconnect();}
    engine=null;
    ctx?.close().catch(()=>{});ctx=null;
    $('progress').value=0;
    refresh();
  }
  function dispose() {
    pause();take=r=lane=preview=anchor=null;
    alternative=null;
    earlier=comparing=solo=saving=false;
    $('room').hidden=true;
    tell('');
  }
  async function start() {
    if (playing || loading) {pause();return;}
    stopOther();
    const token=++epoch, ctrl=loading=new AbortController();
    const id=take.id;
    const timeout=setTimeout(()=>ctrl.abort(),18000);
    tell('Loading the parts…');refresh();
    try {
      const context=ctx=new AudioContext({sampleRate:44100,latencyHint:'interactive'});
      await context.resume();
      if (token!==epoch) return;
      const response=await fetch('/api/live/'+id+'/room',{signal:ctrl.signal,cache:'no-store',redirect:'error'});
      if (!response.ok) throw Error('Unavailable');
      const data=await response.arrayBuffer();
      if (token!==epoch) return;
      const audio=parts(r,data);
      // Keep the engine on one clock for the entire loop.
      const player=await StudioEngine.create(context,'./engine/',{supercollider:false});
      if (token!==epoch) return;
      player.strip('master',{gainDb:-6,clip:true,clipDb:-1.5});
      for (const [i,bytes] of audio.entries()) {
        const buffer=await context.decodeAudioData(bytes);
        if (token!==epoch) return;
        if (Math.abs(buffer.duration-duration(r))>.0001) throw Error('Unaligned part');
        const {id:buf,frames}=player.loadBuffer(buffer);
        player.addClip(player.addLane(r.lanes[i]),{buf,start:0,len:frames,fadeIn:96,fadeOut:96});
      }
      engine=player;
      player.node.onprocessorerror=()=>{if (token===epoch) {pause();tell('Audio interrupted. Tap Play loop again.');}};
      player.tempo(take.score.bpm);
      player.loop(0,duration(r));
      player.seek(phase(r,Date.now()+clockOffset));
      player.onState=state=>{
        if (token===epoch) $('progress').value=state.seconds/duration(r);
      };
      apply();
      await player.play();
      if (token!==epoch) return;
      loading=null;playing=true;tell('');refresh();listen?.(true);
    } catch {
      if (token===epoch) {pause();tell('Loop unavailable. Retry or use the stereo player below.');}
    } finally { clearTimeout(timeout); }
  }
  async function save(undo) {
    if (saving || !take?.active || artist) return;
    const id=take.id;
    saving=true;refresh();
    try {
      const {room}=await post('room',{take:id,sequence:r.sequence,pass:r.pass,lane:undo?r.lastMove:lane,undo,...preview});
      if (take?.id!==id) return;
      preview=null;
      if (r.sequence<room.sequence) r=room;
      tell('Shared in this room. The recording is unchanged.');
    } catch (e) {if (take?.id===id) tell(e.message);}
    finally {if (take?.id===id) {saving=false;refresh();}}
  }
  function moment() {
    if (!playing || artist || !take?.active) return;
    const pass=(earlier?alternative:r).pass;
    const loop={pass,sequence:r.sequence,solo,heard:comparing?'empi':preview?'private':'room'};
    return {take:take.id,lane,bar:loopBar(take.score.ends,r,$('progress').value),rev:'mix'+pass,loop};
  }
  $('note').onclick=()=>note(moment());
  function audition(n) {
    if (!n.loop || !n.tryDb || n.take!==take?.id || !playing || !take.active || saving ||
        lane!==n.lane || r.pass!==n.loop.pass || r.sequence!==n.loop.sequence ||
        comparing || solo!==n.loop.solo || n.loop.heard!=='room' || preview) return false;
    const from=r.edits[lane]||flat;
    const gainDb=from.gainDb+n.tryDb;
    if (gainDb>6 || gainDb< -18) return false;
    anchor=r.sequence+'/'+r.pass;
    preview={...from,gainDb};
    tell('Trying '+label(lane)+' '+signed(n.tryDb)+' dB on this loop. Only you hear it. Reset to undo.');
    refresh();
    return true;
  }
  $('start').onclick=start;
  $('part').onchange=e=>{lane=e.target.value;refresh();};
  $('solo').onclick=()=>{solo=!solo;refresh();};
  $('pass').onclick=()=>{
    if (!alternative || saving) return;
    earlier=!earlier;
    // Keep Founder offsets out of both sides until Back to mix.
    comparing=earlier || !!preview || !!r.sequence;
    refresh();
  };
  $('compare').onclick=()=>{earlier=false;comparing=!comparing;refresh();};
  $('reset').onclick=()=>{preview=null;earlier=comparing=false;tell('');refresh();};
  $('apply').onclick=()=>save(false);
  $('undo').onclick=()=>save(true);
  for (const key of controls) $(key).oninput=e=>{
    if (!preview) anchor=r.sequence+'/'+r.pass;
    preview={...(preview||r.edits[lane]||flat),[key]:Number(e.target.value)};
    tell('Only you hear this adjustment.');refresh();
  };
  function update(t) {
    if (t.id!==take?.id && take) dispose();
    if (!t.room || ['failed','stopped','interrupted'].includes(t.phase)) {if (r) dispose();return;}
    if (!r) {
      $('room').hidden=false;
      $('part').replaceChildren(...t.room.lanes.map(n=>new Option(label(n),n)));
      lane=t.room.lastMove||t.room.lanes[0];
      const {bar,last}=t.room;
      $('bars').textContent=bar===last?'Bar '+bar:'Bars '+bar+'–'+last;
    }
    if (r && (t.room.sequence>r.sequence || t.room.pass!==r.pass) && !preview) tell('');
    take=t;
    if (!r || r.sequence<=t.room.sequence) {
      const next=otherPass(t.events,t.room);
      if (earlier && (r?.pass!==t.room.pass || next?.pass!==alternative?.pass)) {
        earlier=false;
        comparing=false;
        tell('EMPI changed the balance. Following the current pass.');
      }
      alternative=next;
      r=t.room;
    }
    if (preview && anchor!==r.sequence+'/'+r.pass && !saving) tell('New mix in the room. Reset to hear it before sharing.');
    refresh();
  }
  return {update,pause,dispose,audition,moment,get playing(){return playing;},get busy(){return !!(playing||loading||preview);},
    clock:(now,trip)=>{if (Number.isFinite(now) && trip<1800) clockOffset=now+trip/2-Date.now();}};
}
