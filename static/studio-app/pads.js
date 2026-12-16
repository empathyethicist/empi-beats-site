// A receive-only input. One device at a time, no SysEx or transport commands.
const valid=x=>Number.isInteger(x)&&x>=0&&x<=127;
const noteOn=data=>data?.length===3 && Number.isInteger(data[0]) && data[0]>=144 && data[0]<160 &&
  valid(data[1]) && valid(data[2]) && data[2]>0;
export function readHit(data,{base=36,count=16,channel=0,map={}}={}) {
  if (!noteOn(data)) return null;
  const [status,note,velocity]=data, ch=status-143;
  if (channel && channel!==ch) return null;
  const index=map[note]??(note-base);
  if (!Number.isInteger(index)||index<0||index>=count) return null;
  return {note,velocity,channel:ch,index:index%16,bank:Math.floor(index/16)};
}
const defaults=()=>({channel:0,base:36,count:16,map:{}});
export class PadInput {
  constructor(strike,changed,store) {
    this.strike=strike;
    this.changed=changed;
    this.store=store;
    this.config=defaults();
    this.pending=null;
    this.update=()=>this.choose(this.id);
    this.message=e=>{
      if (e.currentTarget!==this.port || !noteOn(e.data)) return;
      if (this.pending!==null) {
        const [status,note]=e.data;
        if (this.config.channel && this.config.channel!==status-143) return;
        const map={...this.config.map};
        for (const key of Object.keys(map)) if (map[key]===this.pending) delete map[key];
        map[note]=this.pending;
        this.pending=null;
        this.configure({map});
      }
      const hit=readHit(e.data,this.config);
      if (hit) this.strike(hit,e.timeStamp);
    };
  }
  attach(access) {
    this.detach();
    this.access=access;
    access.addEventListener('statechange',this.update);
    this.update();
  }
  choose(id) {
    const ports=Array.from(this.access.inputs.values()).filter(p=>p.state==='connected');
    if (!id && ports.length===1) id=ports[0].id;
    const next=ports.find(p=>p.id===id);
    if (next!==this.port) {
      this.port?.removeEventListener('midimessage',this.message);
      this.pending=null;
      this.port=next;
      this.port?.addEventListener('midimessage',this.message);
    }
    if (this.id!==id) {
      this.id=id;
      this.config=defaults();
      try {
        const saved=JSON.parse(this.store?.getItem('empi-midi:'+id));
        if (saved) this.configure(saved,false);
      } catch { /* storage is optional */ }
    }
    this.ports=ports;
    this.changed(this);
  }
  configure(patch,save=true) {
    const {channel,base,count,map}={...this.config,...patch};
    if (![16,64].includes(count)||!valid(base)||base+count>128||
        !Number.isInteger(channel)||channel<0||channel>16||!map||typeof map!=='object') return;
    if (Object.entries(map).some(([n,i])=>!valid(Number(n))||!valid(i)||i>=16)) return;
    this.config={channel,base,count,map};
    if (save) {
      try {this.store?.setItem('empi-midi:'+this.id,JSON.stringify(this.config));} catch {}
      this.changed(this);
    }
  }
  learn(index) { this.pending=index; }
  detach() {
    this.access?.removeEventListener('statechange',this.update);
    this.port?.removeEventListener('midimessage',this.message);
    this.pending=this.port=this.access=null;
  }
}

// A single-track MIDI file of the actual strikes, with short gates for pads.
// Preserve the performed intervals. No quantization and no remote upload.
function delta(n) {
  const bytes=[n&127];
  while ((n=Math.floor(n/128))>0) bytes.unshift(128|(n&127));
  return bytes;
}
export function makeTake(notes,bpm) {
  const micros=Math.round(60000000/bpm),events=[];
  for (const {ms,note,channel,velocity} of notes) {
    const tick=Math.round(ms*480000/micros);
    events.push([tick,143+channel,note,velocity],[tick+60,127+channel,note,0]);
  }
  const track=[0,255,81,3,micros>>16,micros>>8,micros];
  let previous=0;
  for (const [tick,...data] of events.sort((a,b)=>a[0]-b[0])) {
    track.push(...delta(tick-previous),...data);
    previous=tick;
  }
  track.push(0,255,47,0);
  const n=track.length;
  return Uint8Array.from([77,84,104,100,0,0,0,6,0,0,0,1,1,224,77,84,114,107,n>>24,n>>16,n>>8,n,...track]);
}

// Short local monitor voices. The first eight pads mirror the node percussion.
// The upper rows follow its four banks. Nothing is sent to an external device.
const names=['Kick','Snare','Hat','Clap','Open hat','Rim','Tom','Shaker','Bass 1','Bass 2','Bass 3','Bass 4','Chord 1','Chord 2','Chord 3','Chord 4'];
export function voice(index,bank,rate) {
  const size=Math.round(rate*[.46,.22,.09,.24,.42,.12,.36,.18,.48,.48,.48,.48,.62,.62,.62,.62][index]);
  const data=new Float32Array(size);
  const root=[36,41,34,39][bank],col=index%4;
  const hz=note=>440*2**((note-69)/12);
  const chord=[[0,3,7],[5,8,12],[7,10,14],[3,7,10]][col].map(x=>hz(root+24+x));
  const bass=hz(root+[0,3,5,7][col]);
  let prev=0,seed=1337;
  for(let i=0;i<size;i++){
    const t=i/rate, tone=f=>Math.sin(Math.PI*2*f*t);
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    const noise=seed/2147483648-1,high=(noise-prev)*.5;
    prev=noise;
    let v;
    switch(index){
      case 0:v=Math.sin(2*Math.PI*(53*t+2.7*(1-Math.exp(-60*t))));break;
      case 1:v=.57*noise+.43*tone(188)*Math.exp(-22*t);break;
      case 2:case 4:case 7:v=high*(index===7?.52:.75);break;
      case 3:v=high*(t<.04 && t%.014>.006?.05:1);break;
      case 5:v=.45*(tone(515)+tone(1730));break;
      case 6:v=tone(116+30*Math.exp(-25*t));break;
      default:v=index<12?.72*tone(bass)+.2*tone(2*bass):chord.reduce((sum,f)=>sum+tone(f),0)*.27;
    }
    data[i]=v*Math.min(1,i/(rate*.002),(size-i)/(rate*.01))*Math.exp(-5*i/size);
  }
  return data;
}

// Android injects this small channel only on the verified Studio origin.
// Standard browsers use their existing local pad panel and file handling.
export function appAction(action, value, bridge=globalThis.empiApp) {
  if (typeof bridge?.postMessage!=='function') return false;
  let message;
  if (action==='pads') {
    const bpm=Math.round(Number(value));
    message='pads:'+(bpm>=30 && bpm<=300?bpm:120);
  } else if (action==='save' || action==='share') {
    if (typeof value!=='string' || !value.startsWith('https://studio.empibeats.com/')) return false;
    message=action+':'+value;
  } else return false;
  try { bridge.postMessage(message); return true; }
  catch { return false; }
}

export function pads(tempo) {
  const $=id=>document.getElementById('pad-'+id);
  const sheet=$('sheet'),grid=$('grid'),connect=$('connect');
  let ctx,bus,bank=0,request=0,learning=false,recording=false,notes=[],origin,bpm,url;
  const sounds=new Map(),voices=new Set(),keys=[];
  const say=s=>{$('status').textContent=s;};
  function prime() {
    if(!ctx || ctx.state==='closed') {
      ctx=new AudioContext({latencyHint:'interactive'});
      bus=ctx.createDynamicsCompressor();
      bus.threshold.value=-9;bus.ratio.value=12;bus.attack.value=.002;
      bus.connect(ctx.destination);
    }
    if (ctx.state!=='running') ctx.resume().catch(()=>say('Tap a pad to enable sound.'));
  }
  function stopVoices() {
    for(const source of voices) source.stop();
    voices.clear();
  }
  function strike(hit,stamp) {
    if (!sheet.open || document.hidden) return;
    const {index,velocity,channel,note}=hit;
    const k=hit.bank*16+index;
    if(!ctx || ctx.state!=='running') prime();
    let buffer=sounds.get(k);
    if (!buffer) {
      const wave=voice(index,hit.bank,ctx.sampleRate);
      buffer=ctx.createBuffer(1,wave.length,ctx.sampleRate);buffer.copyToChannel(wave,0);
      sounds.set(k,buffer);
    }
    if (voices.size>=24) {
      const oldest=voices.values().next().value;voices.delete(oldest);oldest.stop();
    }
    const gain=ctx.createGain(),source=ctx.createBufferSource();
    gain.gain.value=velocity/127*.39;
    source.buffer=buffer;source.connect(gain).connect(bus);
    voices.add(source);
    source.onended=()=>{voices.delete(source);source.disconnect();gain.disconnect();};
    source.start();
    const p=keys[index];
    clearTimeout(p.flash);p.setAttribute('data-hit','');
    p.flash=setTimeout(()=>p.removeAttribute('data-hit'),125);
    $('hit').textContent='ABCD'[hit.bank]+' · '+names[index]+' · '+note+' / '+velocity;
    if (recording) {
      const ms=Math.max(0,stamp-origin);
      notes.push({ms,note,velocity,channel});
      $('count').textContent=notes.length+(notes.length===1?' hit':' hits');
      if (notes.length>=10000 || ms>600000) end();
    }
    if (learning) learn(false);
  }
  let storage;
  try {storage=localStorage;} catch {}
  const input=new PadInput((hit,at)=>{
    if(input.config.count===16) hit.bank=bank;
    strike(hit,at);
  },reflect,storage);
  function learn(on) {
    learning=on;input.learn(null);
    $('learn').setAttribute('aria-pressed',String(on));
    say(on?'Tap a sound below, then strike the physical pad to assign it.':input.port?'Ready · '+input.port.name:'Play here or connect USB MIDI.');
  }
  function reflect(i) {
    $('input').replaceChildren(new Option('Choose input',''),...i.ports.map(p=>new Option(p.name||'MIDI input',p.id)));
    $('input').value=i.port?.id||'';
    $('input').hidden=!i.ports.length;
    $('settings').hidden=!i.port;
    $('learn').hidden=!i.port;
    $('channel').value=i.config.channel;
    $('base').value=i.config.base;
    $('count-mode').value=i.config.count;
    $('bank').disabled=i.config.count===64 && !!i.port;
    if (!i.port) learn(false);
    say(i.port?'Ready · '+i.port.name:i.id?'Disconnected. Reconnect or choose an input.':i.ports.length?'Choose your MIDI input.':'Waiting for USB MIDI…');
  }
  function release() {
    ++request;
    input.detach();stopVoices();end();
    ctx?.close().catch(()=>{});ctx=bus=null;sounds.clear();
    $('input').hidden=$('settings').hidden=$('learn').hidden=true;
    $('bank').disabled=false;
    connect.disabled=false;connect.textContent='Connect MIDI';
    learn(false);
  }
  connect.onclick=async()=>{
    if(input.access) {release();return;}
    if(!navigator.requestMIDIAccess) return say('USB MIDI needs a compatible browser such as Chrome on Android. Touch pads still work.');
    const id=++request;
    connect.disabled=true;
    try {
      prime();
      const access=await navigator.requestMIDIAccess({sysex:false});
      if(id!==request || !sheet.open || document.hidden) return;
      input.attach(access);connect.textContent='Disconnect';
    } catch {if(id===request) say('MIDI unavailable. Check the cable and browser permission, then try again.');}
    finally {if(id===request)connect.disabled=false;}
  };
  $('input').onchange=e=>{stopVoices();learn(false);input.choose(e.target.value);};
  $('bank').onchange=e=>{bank=Number(e.target.value);};
  $('learn').onclick=()=>learn(!learning);
  $('clear').onclick=()=>{learn(false);input.configure(defaults());};
  for(let c=1;c<=16;c++) $('channel').add(new Option('Channel '+c,c));
  for(const key of ['base','channel','count-mode']) $(key).onchange=()=>{
    const count=Number($('count-mode').value);
    input.configure({channel:Number($('channel').value),count,base:Math.min(128-count,Math.max(0,Math.round(Number($('base').value))))});
  };
  for (let i=0;i<16;i++){
    const key=document.createElement('button');
    key.type='button';key.textContent=names[i];key.style.gridRow=4-Math.floor(i/4);
    key.style.gridColumn=1+i%4;
    const tap=()=>{
      if(learning) {input.learn(i);say('Strike the MIDI pad for '+names[i]+'.');return;}
      strike({index:i,note:36+16*bank+i,channel:10,velocity:100,bank},performance.now());
    };
    key.onpointerdown=e=>{if(e.button===0){e.preventDefault();tap();}};
    key.onclick=e=>{if(!e.detail)tap();};
    keys.push(key);grid.append(key);
  }
  function end() {
    if (!recording) return;
    recording=false;
    $('record').textContent='Record MIDI';
    $('record').setAttribute('aria-pressed','false');
    if(!notes.length) return;
    if(url) URL.revokeObjectURL(url);
    url=URL.createObjectURL(new Blob([makeTake(notes,bpm)],{type:'audio/midi'}));
    $('save').href=url;$('save').hidden=false;
    $('record').disabled=true;$('again').hidden=false;
  }
  $('record').onclick=()=>{
    if (recording) return end();
    prime();origin=performance.now();notes=[];recording=true;
    bpm=Math.min(300,Math.max(30,Number(tempo())||120));
    $('count').textContent='0 hits';$('record').textContent='Stop';$('record').setAttribute('aria-pressed','true');
  };
  $('again').onclick=()=>{
    if (!confirm('Clear this local MIDI take? Save it first if you want to keep it.')) return;
    URL.revokeObjectURL(url);url=null;notes=[];
    $('save').hidden=$('again').hidden=true;$('record').disabled=false;$('count').textContent='';
  };
  sheet.addEventListener('close',release);
  window.addEventListener('pagehide',release);
  document.addEventListener('visibilitychange',()=>{if(document.hidden && sheet.open)release();});
  for (const open of document.querySelectorAll('[data-pads]')) open.onclick=()=>{
    document.getElementById('more').close();
    if (appAction('pads',tempo())) return;
    sheet.showModal();
    say('Play locally or connect your controller. No microphone.');
  };
}
