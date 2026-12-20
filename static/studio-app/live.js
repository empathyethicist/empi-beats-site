import {mixingRoom} from './mixing.js';
import { Monitor, barAt, nameOf } from './monitor.js';

const $=id=>document.getElementById(id);
const label=s=>s[0].toUpperCase()+s.slice(1).replaceAll('_',' ');
const db=n=>(n>0?'+':'')+n+' dB';
const sec=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const actions={
  practicing:'Rehearsing the take',verifying:'Checking the listening copy',recording:'Recording the take',
  writing:'Writing the arrangement',rendering:'Rendering the parts',arranging:'Shaping the sections',
  balancing:'Balancing the parts',mastering:'Mastering the take',checking:'Listening to the master',
  structure:'Checking the arrangement',quality:'Checking audio quality',character:'Checking the sound',
  references:'Comparing reference tracks',saving:'Saving the take',finished:'The take is ready',
  failed:'This take stopped early',stopped:'The session ended',interrupted:'Waiting for EMPI',superseded:'A new take has started',
};
export function recorderLabel(t,connected) {
  if (!t?.mode || !connected) return '';
  if (t.active) return t.mode==='record'?'Recording':'Practice';
  return t.recorded?'Recorded':'';
}
export function action(e) {
  switch (e.phase) {
    case 'measuring':return 'Measuring the '+e.lane;
    case 'mixing':return 'Balancing mix '+e.pass;
    case 'listening':return 'Listening to mix '+e.pass;
    case 'tone':return 'Checking tone · '+label(e.lane);
    default:return actions[e.phase] || 'Working on the take';
  }
}
function detail(t,e) {
  const s=t.score, changed=s.lanes.filter(l=>l.changed?.length);
  const description=changed.length?changed.map(l=>label(l.lane)).join(', ')+' changed since take '+(t.number-1)+'.':
    s.lanes.reduce((n,l)=>n+l.notes,0).toLocaleString()+' notes and hits across '+s.lanes.length+' tracks.';
  switch(t.phase) {
    case 'recording':return e.reason==='resolved_revision'?'EMPI heard the change work and is keeping this take from the first bar.':'EMPI is keeping this performance from the first bar.';
    case 'verifying':return 'EMPI is listening before deciding whether to record.';
    case 'rendering':return 'You can start listening as the first bars arrive.';
    case 'arranging':return 'The rough take is in. EMPI is bringing parts in and out.';
    case 'measuring':return e.level==null?'Checking for silence.':label(e.lane)+' measures '+e.level+' LUFS before the mix.';
    case 'balancing':return 'Checking the level of each track before mixing.';
    case 'mixing':return 'Play the loop to hear EMPI adjust the balance.';
    case 'listening':return 'Listening for parts that cover each other up.';
    case 'mastering':return 'EMPI kept mix '+t.kept+' and is setting the final level.';
    case 'checking':case 'structure':case 'quality':case 'character':case 'tone':case 'references':return 'The master is in. You can compare it with the earlier mix.';
    case 'interrupted':return 'No recent update. The last available audio is still here.';
    case 'failed':case 'stopped':return 'There won’t be any more audio for this take.';
    default:return description;
  }
}
function make(tag,value,klass) {
  const x=document.createElement(tag);
  x.textContent=value || '';
  if (klass) x.className=klass;
  return x;
}

function paint(canvas,row,index,t) {
  const scale=Math.min(window.devicePixelRatio||1,2);
  const w=Math.round(canvas.clientWidth*scale), h=Math.round(canvas.clientHeight*scale);
  if (!w || !h) return;
  if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
  const g=canvas.getContext('2d'), width=w/t.score.bars;
  const color=getComputedStyle(canvas).color;
  const peaks=t.audio.rough?.peaks?.[index];
  const changed=new Set(row.changed || []);
  const middle=Math.round(h*.52);
  g.clearRect(0,0,w,h);
  row.grid.forEach((ticks,i)=>{
    const left=i*width;
    const n=Math.max(1,width-Math.min(1.8*scale,.22*width));
    if (i%t.score.width===0) {
      g.fillStyle='#35506a';g.fillRect(Math.floor(left),0,1,h);
    }
    g.fillStyle=color;
    if (ticks) {
      if (width<10*scale) {
        const count=ticks.toString(2).replaceAll('0','').length;
        // Narrow phone views use a separate score row above the sound.
        // Even a closed bass fader can have a very busy written part.
        g.globalAlpha=.46;
        g.strokeStyle=color;
        const dy=Math.max(2,Math.round(h*(.05+.055*Math.sqrt(count/16))));
        g.strokeRect(Math.round(left)+.5,Math.round(h*.09)+.5,Math.max(1,Math.floor(n)-1),dy);
      } else {
        g.globalAlpha=.48;
        for(let bit=0;bit<16;bit++) if (ticks&(1<<bit)) g.fillRect(left+n*bit/16,h*.16,Math.max(1,n/19),h*.12);
        g.globalAlpha=.22;
        g.strokeStyle=color;g.strokeRect(left+.5,h*.32,n,h*.43);
      }
    }
    const peak=peaks?.[i];
    if (peak>0) {
      const dy=Math.max(1,Math.round(h*.29*(peak/72)**2));
      g.globalAlpha=.93;g.fillRect(left,Math.round(.57*h)-dy,n,dy*2);
    }
    if (changed.has(i+1)) {
      g.globalAlpha=1;g.fillStyle='#eabc78';g.fillRect(left,h-3*scale,n,2*scale);
    }
    g.globalAlpha=1;
  });
}

function sections(s) {
  const strip=$('live-sections');
  const groups=[];
  for (const title of s.sections) {
    const last=groups.at(-1);
    if (last?.title===title) last.bars+=s.width;
    else groups.push({title,bars:s.width});
  }
  strip.replaceChildren();
  const numbers=groups.some(g=>strip.clientWidth*g.bars/s.bars<g.title.length*7+6);
  let bar=1;
  for (const {title,bars} of groups) {
    const w=bars/s.bars, available=strip.clientWidth*w;
    const l=label(title);
    const a=make('span',numbers?(available>=String(bar).length*7+3?String(bar):''):l);
    bar+=bars;
    a.style.width=(100*w)+'%';strip.append(a);
  }
}

// Only a new beat is evidence of a live session. A successful HTTP poll
// of an idle or stalled node is not a transport clock.
export function freshBeat(j,previous) {
  const b=j?.beat;
  if (!b || !Number.isFinite(b.bar) || !Number.isFinite(b.beat) || !Number.isFinite(b.bpm) || b.bpm<25) return false;
  if (Number.isFinite(j.beat_age_ms)) return j.beat_age_ms>=0 && j.beat_age_ms<Math.max(2400,130000/b.bpm);
  return !!previous?.beat && (b.bar!==previous.beat.bar || b.beat!==previous.beat.beat);
}

export function jamStatus(j,previous,legacyAge=Infinity) {
  const measured=Object.hasOwn(j,'playing');
  const modern=measured || Object.hasOwn(j,'beat_age_ms');
  const fresh=modern ? Number.isFinite(j.beat_age_ms) && freshBeat(j)
    : freshBeat(j,previous) || (j.beat && legacyAge<Math.max(2600,150000/j.beat.bpm));
  if (!fresh) return {join:false,label:'Waiting for a fresh beat.'};
  const beat=j.beat;
  if (j.muted===true) return {beat,join:false,label:'Monitor muted'};
  if (!measured) return {beat,join:true,label:'Clock running'};
  if (j.muted===null) return {beat,join:false,label:'Waiting for the monitor.'};
  return j.playing===true ? {beat,join:true,label:'EMPI is playing'}
    : {beat,join:false,label:'Clock running · instruments resting'};
}

export async function activeJam() {
  const probe=async()=>{
    const r=await fetch('/api/jam',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(1400)});
    return r.ok?await r.json():null;
  };
  try {
    const first=await probe();
    if (!first?.beat) return false;
    if ('playing' in first || 'beat_age_ms' in first) return jamStatus(first).join;
    await new Promise(resolve=>setTimeout(resolve,Math.max(350,Math.min(1650,65000/first.beat.bpm))));
    const second=await probe();
    return !!second && jamStatus(second,first).join;
  } catch {return false;}
}

export function groupsFor({projects,people},now=Date.now()) {
  return projects.flatMap(p=>{
    const names=people?.filter(a=>a.project===p.id && (a.joined || a.expires>now)).map(a=>a.name);
    if (names && !names.length) return [];
    const date=new Date(p.made_at).toLocaleString([],{dateStyle:'medium',timeStyle:'short'});
    return [{id:p.id,title:p.title+' · '+date,names}];
  });
}

export function facts(score) {
  const styles={drill:'UK drill',uk_garage:'UK garage',rnb:'R&B',boom_bap:'Boom-bap',lofi:'Lo-fi',dnb:'Drum & bass'};
  const names=(score.styles||[]).map(key=>Object.hasOwn(styles,key)?styles[key]:label(key));
  return [names.join(' × '),score.bpm+' BPM',score.bars+' bars'].filter(Boolean).join(' · ');
}

// A cue is marked as part of the score even before any audio is ready.
export function cueAt(score,bar) {
  const next=score.moments?.find(m=>m.bar>=bar && m.bar<=score.bars);
  if (!next) return '';
  return (next.bar===bar?'Score':'Bar '+next.bar)+' · '+next.text;
}

// Follow the active pass while watching. During playback the labels
// stay with the pass being heard until the audio crosses the bar line.
export function gainView(take,revision) {
  if (revision==='rough') return null;
  const pass=/^mix[123]$/.test(revision)?Number(revision.at(-1)):take.kept;
  return take.events.findLast(e=>e.changes && (pass==null || e.pass===pass))?.changes || null;
}

export function liveStudio({stop,asks,groups,openProject,artist,onAuth,pinned}) {
  const room=$('live');
  let selected=null, target, nonce, next, current, stamp='', paused=false, request, timer, tick=0, rows=[];
  let revKeys, lastBar, lastView, lastSource, receiptKey, wanted, lastMessage='', notice='', connected=true;
  const output=text=>{notice=text; draw();};
  const monitor=new Monitor(draw,output);
  const post=async (action,body)=>{
    const r=await fetch('/api/live/'+action,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),
      headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    if (r.status===401) onAuth();
    const result=await r.json();
    if (!r.ok) throw Error(result.error || 'Try again.');
    return result;
  };
  const mixing=mixingRoom({post,artist,note:openNote,listen:showChat,stopOther:()=>{monitor.stop();draw();}});
  function light() {
    const name=recorderLabel(monitor.take,connected);
    const lamp=$('live-recorder');
    lamp.hidden=!name;
    if (lamp.textContent!==name) lamp.textContent=name;
    lamp.toggleAttribute('data-lit',name==='Recording');
    // Studio follows the current take even while the live sheet is closed.
    // An older take can still be on the sheet's independent playhead.
    const status=recorderLabel(current,connected);
    const header=$('studio-recorder');
    header.toggleAttribute('data-lit',status==='Recording');
    const description=connected?'EMPI recorder · '+(status||'Idle'):'Recording status unavailable';
    if (header.title!==description) {
      header.title=description;
      $('recorder-status').textContent=description;
    }
    $('rejoin').toggleAttribute('data-recording',status==='Recording');
  }
  function draw() {
    cancelAnimationFrame(tick);
    if (!room.open || !monitor.take) return;
    const t=monitor.take, s=t.score;
    const frame=monitor.position(), bar=barAt(s.ends,frame);
    if (bar!==lastBar || lastView!==t) {
      $('live-where').textContent=label(s.sections[Math.floor((bar-1)/s.width)])+' · Bar '+bar;
      $('live-bar').value=String(bar);
      const cue=cueAt(s,bar);
      $('live-cue').textContent=cue;
      $('live-bar').setAttribute('aria-valuetext',[$('live-where').textContent,cue].filter(Boolean).join('. '));
      lastBar=bar;
    }
    const source=monitor.comparison?'rough':monitor.playing || !monitor.auto?monitor.rev:undefined;
    if (lastView!==t || lastSource!==source) {
      const gains=gainView(t,source);
      rows.forEach(({button,value,lane},i)=>{
        const row=s.lanes[i],gain=gains?.[lane]?.gainDb;
        const loudness=t.events.findLast(e=>e.phase==='measuring' && e.lane===lane)?.level;
        value.textContent=Number.isFinite(gain)?db(gain):Number.isFinite(loudness)?loudness+' LUFS':
          row.notes+(['kick','snare','hats'].includes(lane)?' hits':' notes');
        const count=row.changed?.length;
        const diff=count?' · '+count+' changed '+(count===1?'bar':'bars'):'';
        button.setAttribute('aria-label',label(lane)+' · '+value.textContent+diff);
      });
      lastView=t;
      lastSource=source;
    }
    const left=s.ends[bar-2]||0;
    const progress=Math.min(1,(frame-left)/(s.ends[bar-1]-left));
    $('live-head').style.left=(100*(bar-1+progress)/s.bars)+'%';
    const ab=monitor.comparison;
    const heading=ab && ({loading:'Loading',next:'Next bar',before:'Before',after:'After'})[ab.phase];
    const comparison=ab && heading+' · Bar '+ab.change.bar+' · '+label(ab.change.lane)+
      (ab.phase==='after'?' '+db(ab.change.db):'')+' · Dry tracks';
    const message=comparison || (!connected?'Reconnecting to Studio…':notice || (monitor.waiting?'Waiting for audio…':
      monitor.pending && monitor.pending.point!==Infinity?'Next bar change · '+nameOf(monitor.pending.rev):''));
    const rev=monitor.rev;
    const allow=connected && !ab && rev && !t.audio[rev]?.error && t.audio[rev]?.frames>left && !t.project && !['failed','stopped','superseded','interrupted'].includes(t.phase);
    const state=[message,rev,monitor.playing,!!allow].join('/');
    if (state!==lastMessage) {
      $('live-play').setAttribute('aria-pressed',String(monitor.playing));
      $('live-play').setAttribute('aria-label',monitor.playing?'Pause':'Play as EMPI works');
      $('live-play').querySelector('path').setAttribute('d',monitor.playing?'M5 3h5v18H5zM14 3h5v18h-5z':'M6 3 21 12 6 21Z');
      $('live-feedback').textContent=message;
      $('live-heard').textContent=ab?'Comparison':rev?nameOf(rev):'Waiting for audio';
      $('live-mix').disabled=!!ab;
      for (const row of rows) row.button.toggleAttribute('data-audition',ab?.change.lane===row.lane && ab.phase==='after');
      $('live-open-note').disabled=!allow;
      lastMessage=state;
    }
    if (monitor.playing) tick=requestAnimationFrame(draw);
  }
  function select(name) {
    selected=name;
    for (const row of rows) row.button.setAttribute('aria-pressed',String(row.lane===selected));
    $('live-open-note').setAttribute('aria-label','Chat with EMPI about what’s playing');
  }
  function build(t) {
    rows=t.score.lanes.map(({lane})=>{
      const button=make('button','','live-row');
      button.type='button';
      button.style.setProperty('--lane','var(--lane-'+lane+')');
      const title=make('span',label(lane)), value=make('small'), canvas=document.createElement('canvas');
      title.append(value);button.append(title,canvas);
      button.addEventListener('click',event=>{
        select(event.target===canvas?lane:selected===lane?null:lane);
        if (event.target===canvas) {
          const box=canvas.getBoundingClientRect();
          seek(1+Math.min(t.score.bars-1,Math.max(0,Math.floor(t.score.bars*(event.clientX-box.left)/box.width))));
        }
      });
      return {lane,button,canvas,value};
    });
    $('live-lanes').replaceChildren(...rows.map(r=>r.button));
    select(null);lastView=lastBar=lastMessage=revKeys=receiptKey=wanted=null;
    $('live-bar').max=t.score.bars;
    $('live-change').hidden=!t.score.lanes.some(l=>l.changed?.length);
    $('live-asks').hidden=$('live-open-note').hidden=artist;
    $('live-facts').textContent=facts(t.score);
    sections(t.score);
  }
  function seek(bar) {
    notice='';
    monitor.seek(monitor.take.score.ends[bar-2]||0);
  }

  const tried=new Set();
  function closeForm() {
    $('live-send-state').textContent='';
    $('live-note').hidden=true;
    $('live-text').value='';
    target=null;
  }
  function receipts(t) {
    const list=$('live-receipts');
    const notes=artist?(t.changes||[]).map(change=>({change,lane:change.lane,bar:change.bar})):(t.notes||[]);
    const serial=JSON.stringify([t.id,notes,!!t.project,[...tried]]);
    if (serial!==receiptKey) {
      receiptKey=serial;
      const follow=list.scrollHeight-list.scrollTop-list.clientHeight<45 || !list.children.length;
      // Keep existing message nodes and focus when only a later reply changed.
      const keep=new Set();
      for (const n of notes) {
        const key=n.nonce||n.change.key;
        keep.add(key);
        const existing=list.querySelector('[data-message="'+key+'"]');
        const signature=JSON.stringify([n,!!t.project,tried.has(key)]);
        if (existing?._signature===signature) continue;
        const item=make('li');
        item.dataset.message=key;
        item._signature=signature;
        const change=n.change;
        const part=label(n.lane||'mix');
        const context='Bar '+n.bar+' · '+part;
        const user=make('div','','note');
        const message=make('div','','bubble');
        const heard=artist?'':n.loop?'Loop, pass '+n.loop.pass+(n.loop.solo?' · Solo':''):nameOf(n.rev);
        if (!artist) {
          message.append(make('span','You · '+context+' · '+heard,'bar-at'),make('p',n.text));
          user.append(message);
          item.append(user);
        }
        const reply=make('div','','change reply');
        const avatar=make('img','','face');
        avatar.src='img/empi-neutral.png';avatar.alt='';
        const info=make('div','','bubble');
        const response=tried.has(key)?'I tried '+db(n.tryDb)+' on the '+n.lane+' in your private loop.':
          change?.state==='ready'?context+' · Compare the dry tracks with '+db(change.db)+' on the '+n.lane+'.':
          change?.state==='preparing'?'Preparing a comparison for bar '+n.bar+'…':
          t.project?'Saved with the project.':n.loop?'I’ve got your note on pass '+n.loop.pass+', bar '+n.bar+'.':
          'I’ve got your note on bar '+n.bar+'.';
        info.append(make('span','EMPI','bar-at'),make('p',response));
        reply.append(avatar,info);item.append(reply);
        if (change?.state==='ready') {
          const play=make('button','Compare','pill');
          play.type='button';
          play.setAttribute('aria-label','Compare bar '+change.bar+' before and after '+label(change.lane)+' '+db(change.db));
          play.onclick=()=>{
            if (monitor.comparison) {output('Pause the current comparison first.');return;}
            notice='';wanted=null;
            mixing.pause();monitor.compare(change);
          };
          info.append(play);
        }
        if (!artist && !t.project) {
          const undo=make('button','Withdraw');
          undo.setAttribute('aria-label','Withdraw note on bar '+n.bar);
          undo.type='button';
          undo.onclick=async()=>{
            undo.disabled=true;
            try {
              await post('note',{take:t.id,nonce:n.nonce,withdraw:true});
              if (wanted===n.nonce) wanted=null;
              if (monitor.comparison?.change.key===change?.key && change) monitor.stop();
              item.remove();output('Note withdrawn.');
            } catch {undo.disabled=false;output('Couldn’t withdraw that note.');}
          };
          message.firstChild.append(undo);
        }
        if (existing) existing.replaceWith(item);else list.append(item);
      }
      for (const el of [...list.children]) if (!keep.has(el.dataset.message)) el.remove();
      if (follow) list.scrollTop=list.scrollHeight;
    }
    const answer=wanted && notes.find(n=>n.nonce===wanted)?.change;
    if (answer?.state==='ready') {
      wanted=null;
      if (monitor.playing && !monitor.comparison) {notice='';monitor.compare(answer);}
      else output('Ready to compare. Listen to the original bar, then the change.');
    }
  }
  function render(t) {
    if (!room.open || !t) return;
    if (monitor.take?.id!==t.id || !rows.length) {
      closeForm();
      tried.clear();
      build(t);
      notice='';
    }
    monitor.update(t);
    mixing.update(t);
    light();
    const last=t.events.at(-1);
    const event=last?.phase===t.phase?last:{phase:t.phase};
    $('live-cue').hidden=!t.score.moments?.length;
    $('live-state').textContent=(t.active?'Live · ':'')+'Take '+t.number;
    $('live-state').toggleAttribute('data-active',t.active);
    $('live-title').textContent=action(event);
    $('live-detail').textContent=detail(t,event);
    const filled=Math.max(0,...Object.values(t.audio).map(a=>a.error?0:a.frames));
    const end=t.score.ends.at(-1);
    const bars=t.score.ends.filter(f=>f<=filled).length;
    $('live-ready').style.width=Math.min(100,100*filled/end)+'%';
    $('live-progress').textContent=bars===t.score.bars?'All bars ready':bars+' / '+t.score.bars+' ready';
    rows.forEach(({button,canvas,lane},i)=>{
      button.toggleAttribute('data-work',lane===event.lane);
      paint(canvas,t.score.lanes[i],i,t);
    });
    const versions=t.revisions.filter(rev=>t.audio[rev]?.pages && !t.audio[rev].error);
    const mix=$('live-mix');
    if (revKeys!==versions.join()) {
      revKeys=versions.join();
      mix.replaceChildren(...['auto',...versions].map(rev=>{
        const a=make('option',rev==='auto'?'Follow EMPI':nameOf(rev));
        a.value=rev;return a;
      }));
      mix.value=monitor.auto?'auto':monitor.rev;
    }
    const events=$('live-events');
    events.replaceChildren(...t.events.slice().reverse().map(e=>{
      const changes=Object.entries(e.changes||{}).map(([lane,f])=>label(lane)+' '+db(f.gainDb));
      const more=changes.length?' · '+changes.join(', '):Number.isFinite(e.level)?' · '+e.level+' LUFS':'';
      return make('li',sec((e.at-t.started)/1000)+' · '+action(e)+more);
    }));
    receipts(t);
    if (choosing && (choosing!==t.id || t.shared || !t.active)) dismiss();
    share.hidden=artist || !!choosing || (!t.shared && !t.active);
    share.textContent=t.shared?'Stop sharing this take':'Share live take';
    $('live-open-project').hidden=artist || !t.project;
    $('live-play').disabled=!t.active && !versions.length;
    draw();
  }
  function join(t) {
    if (!t) return;
    stop();
    next=null;
    $('live-next').hidden=true;
    if (!room.open) room.showModal();
    render(t);
    room.scrollTop=0;
    if (!artist && t.project && !t.active) $('live-open-project').hidden=false;
  }
  function change(t) {
    current=t;
    light();
    const btn=$('rejoin');
    btn.hidden=!t || ['stopped','failed','interrupted'].includes(t.phase);
    if (t) btn.textContent=t.active?'Live · '+action(t.events.at(-1)):'Listen back · Take '+t.number;
    if (!room.open) return;
    if (!t) {
      if (!artist && $('live-text').value) {
        mixing.dispose();monitor.stop();
        $('live-send-state').textContent='That take ended. Your draft is still here.';
        $('live-recorder').hidden=true;
        return;
      }
      room.close();return;
    }
    if (monitor.take?.id===t.id) return render(t);
    if (!monitor.playing && !target && !textBox.value && !mixing.busy) return join(t);
    next=t;
    $('live-next').textContent='Join take '+t.number;
    $('live-next').hidden=false;
    render({...monitor.take,active:false,phase:'superseded'});
  }
  async function refresh(first=false) {
    clearTimeout(timer);
    if (paused || (!first && document.hidden)) return;
    request?.abort();
    const ctrl=new AbortController();request=ctrl;
    const timeout=setTimeout(()=>ctrl.abort(),first?2500:18000);
    let wait=0;
    try {
      const query=new URLSearchParams(), started=Date.now();
      if (stamp) query.set('after',stamp);
      if (pinned) query.set('room',pinned);
      const r=await fetch('/api/live'+(query.size?'?'+query:''),{signal:ctrl.signal,cache:'no-store',redirect:'error'});
      if (request!==ctrl) return;
      if (r.status===401 || r.status===403) {
        if (room.open) room.close();
        monitor.dispose(); monitor.take=null; current=stamp=null; unavailable();
        $('rejoin').hidden=true;
        if (r.status===401 || !artist) {paused=true;return false;}
        wait=6000;
        return false;
      }
      if (!r.ok) throw Error('Connection interrupted');
      const reply=await r.json();
      if (request!==ctrl) return;
      const recovered=!connected;
      connected=true;
      if (!stamp) mixing.clock(reply.clock,Date.now()-started);
      stamp=reply.stamp;
      if (!reply.unchanged) change(reply.take);
      else if (recovered) {light();draw();}
      if (first && (current?.active || (pinned && current?.room)) && !document.querySelector('dialog[open]')) {join(current);return true;}
    } catch {
      if (request===ctrl) {connected=false;light();mixing.pause();draw();}
      wait=2400;
    } finally {
      clearTimeout(timeout);
      if (request===ctrl && !paused && !document.hidden) timer=setTimeout(refresh,wait);
    }
    return false;
  }
  function unavailable() { connected=false;light(); }
  window.addEventListener('offline',()=>{
    unavailable();
    request?.abort();request=null;clearTimeout(timer);
  });
  window.addEventListener('online',()=>{if (!document.hidden) visible();});
  function visible() {
    if (document.hidden) {
      unavailable();
      if (room.open) {mixing.pause();monitor.stop();draw();}
      request?.abort();request=null;clearTimeout(timer);
    } else if (!paused) {stamp='';refresh();}
  }
  $('live-next').onclick=()=>join(next);
  $('rejoin').onclick=()=>join(current);
  $('live-play').onclick=()=>{
    mixing.pause();
    notice='';
    if (monitor.playing || monitor.offer) {monitor.stop();draw();} else {showChat(false);monitor.play();}
  };
  $('live-bar').oninput=event=>seek(Number(event.target.value));
  $('live-mix').onchange=event=>{notice='';monitor.select(event.target.value);draw();};
  $('live-asks').onclick=()=>{mixing.pause();monitor.stop();draw();asks();};
  $('live-open-project').onclick=()=>{
    const id=monitor.take.project, bar=monitor.bar;
    room.close();openProject(id,bar);
  };
  const textBox=$('live-text'), composer=$('live-note'), sendState=$('live-send-state');
  function stereoMoment() {
    const t=monitor.take,rev=monitor.rev;
    if (!t || monitor.comparison || !rev || t.audio[rev]?.error) return;
    const bar=barAt(t.score.ends,monitor.position());
    if (t.audio[rev]?.frames>(t.score.ends[bar-2]||0)) return {take:t.id,lane:selected,bar,rev};
  }
  function pin(moment) {
    if (!moment || target) return;
    target=moment;
    nonce=crypto.randomUUID().replaceAll('-','');
    const {bar,lane,rev,loop}=moment;
    $('live-target').textContent='Bar '+bar+' · '+label(lane||'mix')+' · '+
      (loop?'Loop, pass '+loop.pass+(loop.solo?' · Solo':''):nameOf(rev));
  }
  function here() {
    return mixing.playing?mixing.moment():stereoMoment();
  }
  function showChat(loop) {
    if (artist || target || textBox.value || !room.open) return;
    const anchor=loop?$('mix-room'):$('live-open-note').parentElement;
    if (anchor.nextElementSibling!==$('live-chat')) anchor.after($('live-chat'));
    $('live-target').textContent='Following playback';
    composer.hidden=false;
  }
  function openNote(moment) {
    if (!moment || textBox.readOnly) return;
    if (!textBox.value) target=null;
    pin(moment);
    const anchor=target.loop?$('mix-room'):$('live-open-note').parentElement;
    anchor.after($('live-chat'));
    composer.hidden=false;
    textBox.focus({preventScroll:true});
    composer.scrollIntoView({block:'center'});
  }
  $('live-open-note').onclick=()=>openNote(here());
  $('live-cancel').onclick=()=>{
    if (!textBox.readOnly) {closeForm();if (!current) room.close();}
  };
  textBox.oninput=()=>{
    if (!textBox.value) {
      target=null;
      $('live-target').textContent='Following playback';
    } else if (!target) pin(here());
  };
  textBox.onkeydown=e=>{
    if (e.key==='Enter' && !e.shiftKey && !e.isComposing) {e.preventDefault();composer.requestSubmit();}
  };
  composer.onsubmit=async e=>{
    e.preventDefault();
    const text=textBox.value.trim();
    if (textBox.readOnly || !text) return;
    if (!target) pin(here());
    if (!target || current?.id!==target.take) {
      sendState.textContent='Waiting for audio from this take. Your message is still here.';
      return;
    }
    const button=e.target.querySelector('[type=submit]'), sent=target;
    button.disabled=textBox.readOnly=true;
    sendState.textContent='Sending…';
    try {
      const result=await post('note',{...sent,nonce,text});
      if (sent!==target) return;
      const n=result.note;
      textBox.value='';target=null;sendState.textContent='';
      $('live-target').textContent='Following playback';
      if (sent.loop && mixing.audition(n)) tried.add(n.nonce);
      wanted=['preparing','ready'].includes(result.change?.state)?n.nonce:null;
      // Use the confirmed receipt immediately. The long poll may arrive first.
      if (monitor.take?.id===sent.take) {
        const t=monitor.take, notes=t.notes||[];
        receipts(notes.some(x=>x.nonce===n.nonce)?t:{...t,notes:[...notes,{...n,change:result.change}]});
        const list=$('live-receipts');list.scrollTop=list.scrollHeight;
        composer.scrollIntoView({block:'nearest'});
      }
    } catch (error) {if (sent===target) sendState.textContent=error.message;}
    finally {button.disabled=textBox.readOnly=false;}
  };
  const invite=$('live-invite'), audience=$('live-audience'), allow=$('live-allow'), share=$('live-share');
  let viewers=[], choosing=null;
  function dismiss() {
    choosing=null;viewers=[];invite.hidden=true;
    audience.replaceChildren();$('live-people').textContent='';allow.disabled=true;
    share.hidden=artist || (!monitor.take?.active && !monitor.take?.shared);
  }
  async function shareWith(take,project) {
    share.disabled=allow.disabled=true;
    try {
      const r=await post('share',{take,project});
      if (monitor.take?.id!==take) return;
      monitor.take.shared=r.shared;
      dismiss();
      share.textContent=r.shared?'Stop sharing this take':'Share live take';
      output(r.shared?'Guests on the selected project can watch this take. Your notes stay private.':'This take is private again.');
    } catch {output('Couldn’t update sharing.');}
    finally {share.disabled=false;allow.disabled=!audience.value;}
  }
  share.onclick=async ()=>{
    const t=monitor.take;
    if (!t || artist) return;
    if (t.shared) return shareWith(t.id,null);
    if (!t.active) return;
    share.disabled=true;
    const id=t.id;
    try {
      const list=groupsFor(await groups());
      if (!room.open || monitor.take?.id!==id || !monitor.take.active || monitor.take.shared) return;
      if (!list.length) return output('Invite a musician to a project in Guest artists first.');
      viewers=list;
      choosing=id;
      audience.replaceChildren(new Option('Choose a project',''),...list.map(v=>new Option(v.title,v.id)));
      audience.value='';allow.disabled=true;
      invite.hidden=false;share.hidden=true;
      audience.onchange();
      audience.focus();
      invite.scrollIntoView({block:'nearest'});
    } catch {output('Couldn’t load the invited musicians. Try again.');}
    finally {share.disabled=false;}
  };
  audience.onchange=()=>{
    const selected=viewers.find(v=>v.id===audience.value);
    allow.disabled=!selected;
    const names=selected?.names;
    $('live-people').textContent=(names?.length?'Invited · '+names.join(', ')+'. ':'')+
      'Everyone invited to this project can watch and listen to this take. Your written notes stay private.';
  };
  $('live-dismiss').onclick=()=>{dismiss();share.focus();};
  invite.onsubmit=e=>{
    e.preventDefault();
    if (artist || allow.disabled || choosing!==monitor.take?.id || !monitor.take.active || monitor.take.shared ||
        !viewers.some(v=>v.id===audience.value)) return;
    shareWith(choosing,audience.value);
  };
  room.addEventListener('close',()=>{
    dismiss();mixing.dispose();monitor.dispose();cancelAnimationFrame(tick);closeForm();rows=[];wanted=null;receiptKey=null;
    $('live-lanes').replaceChildren();$('live-receipts').replaceChildren();
  });
  window.addEventListener('resize',()=>{
    if (room.open && monitor.take) {sections(monitor.take.score);render(monitor.take);}
  });
  document.addEventListener('visibilitychange',visible);
  window.addEventListener('pagehide',()=>{unavailable();request?.abort();request=null;clearTimeout(timer);mixing.dispose();monitor.dispose();});
  window.addEventListener('pageshow',e=>{if(e.persisted)visible();});
  const canJoin=()=>!pinned && connected && !!current?.active;
  return {canJoin, joinActive:()=>{if (canJoin()) join(current);},
    tempo:()=>room.open?monitor.take?.score.bpm:null,start:()=>refresh(true),projectChanged:()=>{if (room.open && monitor.take) render(monitor.take);}};
}
