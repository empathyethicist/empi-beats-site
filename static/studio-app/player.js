// ---- tempo map: base bpm with ramps (bars), the same integral the renderer uses ----
export function tempoMap(base, ramps = []) {
  const segs = []; let bpm = base; let beat = 0;
  for (const r of ramps.slice().sort((a, b) => a.at_bar - b.at_bar)) {
    const s = r.at_bar * 4; const len = Math.max(0, (r.over_bars || 0) * 4);
    if (s > beat) segs.push({ from: beat, to: s, a: bpm, k: 0 });
    if (len > 0) segs.push({ from: s, to: s + len, a: bpm, k: (r.to_bpm - bpm) / len });
    bpm = r.to_bpm; beat = s + len;
  }
  segs.push({ from: beat, to: Infinity, a: bpm, k: 0 });
  const sec = (x) => { let t = 0; for (const g of segs) { if (x <= g.from) break; const d = Math.min(x, g.to) - g.from; t += g.k === 0 ? 60 / g.a * d : 60 / g.k * Math.log((g.a + g.k * d) / g.a); } return t; };
  // Match the live grid at the nearest audio frame. Searching for the
  // last boundary at or before this frame keeps a seek on its chosen bar.
  const secOfBar = bar => sec((bar-1)*4);
  function barAt(seconds) {
    const frame = Math.round(seconds*44100);
    let lo=1, hi=1025;
    while (lo<hi) {
      const m=Math.ceil((lo+hi)/2);
      if (Math.round(secOfBar(m)*44100)<=frame) lo=m;
      else hi=m-1;
    }
    return lo;
  }
  return {secOfBar,barAt};
}

// EMPI Studio. The public catalog streams the published MP3. Private
// projects feed short, synchronized pages to the same Rust mixer.
import { StudioEngine } from './engine/engine.js';

const RATE = 44100, PAGE = 128 * 1024;
const config = { codec:'mp4a.40.2', sampleRate:RATE, numberOfChannels:2,
  description:new Uint8Array([0x12,0x10]) };
const empty = () => ({ left:new Float32Array(0), right:new Float32Array(0) });

export function region(table, page) {
  if (table.rate !== RATE || table.page !== PAGE || !Number.isInteger(page) || page < 0) throw Error('Unsupported preview');
  const length = Math.min(table.frames-page*PAGE,PAGE);
  if (length <= 0) return null;
  // Packet zero primes the decoder. Warm up a seek with the preceding
  // packets to restore AAC filter overlap before the requested sound.
  const first = page*128+1, start = Math.max(0,first-8);
  const end = Math.min(first+Math.ceil(length/1024),table.sizes.length);
  const sizes = table.sizes.slice(start,end);
  const from = table.start + table.sizes.slice(0,start).reduce((x,y) => x+y,0);
  return { from, bytes:sizes.reduce((x,y) => x+y,0), sizes, skip:first-start, length };
}

export async function decodeAAC(data, r) {
  if (data.byteLength !== r.bytes) throw Error('Short audio response');
  const left = new Float32Array(r.length), right = new Float32Array(r.length);
  let packets = 0, failure;
  const decoder = new AudioDecoder({
    error:() => { failure = true; },
    output:(audio) => {
      try {
        const packet = packets++;
        if (audio.numberOfFrames !== 1024 || audio.sampleRate !== RATE || audio.numberOfChannels !== 2) { failure = true; return; }
        if (packet < r.skip) return;
        const at = (packet-r.skip)*1024, frameCount = Math.min(1024, r.length-at);
        audio.copyTo(left.subarray(at), { format:'f32-planar', planeIndex:0, frameCount });
        audio.copyTo(right.subarray(at), { format:'f32-planar', planeIndex:1, frameCount });
      } catch { failure = true; }
      finally { audio.close(); }
    },
  });
  try {
    decoder.configure(config);
    let offset = 0;
    r.sizes.forEach((size,i) => {
      decoder.decode(new EncodedAudioChunk({ type:'key', timestamp:Math.round(i*1024e6/RATE),
        data:new Uint8Array(data,offset,size) }));
      offset += size;
    });
    await decoder.flush();
    if (failure || packets !== r.sizes.length) throw Error('Unexpected decoder timing');
    return {left,right};
  } finally { if (decoder.state !== 'closed') decoder.close(); }
}

// The network can disappear while reading a body as well as before the
// headers arrive. Cancel both kinds of stalls and release the listener.
async function read(url, signal, {headers,format}={}) {
  if (signal.aborted) throw signal.reason;
  const ctrl = new AbortController();
  const cancel = () => ctrl.abort();
  signal.addEventListener('abort',cancel,{once:true});
  const timeout = setTimeout(cancel,12000);
  try {
    const response = await fetch(url,{signal:ctrl.signal,headers,redirect:'error',cache:'no-store'});
    if (!response.ok || (headers && response.status !== 206)) {
      ctrl.abort();
      throw Error('Check connection or reopen EMPI’s Listen Room');
    }
    return await (format==='json' ? response.json() : response.arrayBuffer());
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort',cancel);
  }
}

export class StudioPlayer {
  constructor(project, notify, fail) {
    this.p = project;
    this.names = ['master', ...project.lanes.filter(v=>v.silent!==true).map((v) => v.lane)];
    this.tables = new Map();
    this.indexing = new Map();
    this.generation = 0;
    this.notify = notify;
    this.fail = fail;
    this.abort = new AbortController();
    this.settings = {};
    this.profile = 'pending';
    this.waiting = false;
    this.time = 0;
  }
  get seconds() { return this.audio?.currentTime ?? this.time; }
  meter(lane) { return this.engine?.state.meters[this.names.indexOf(lane)]?.peak || 0; }
  status(waiting) {
    if (this.waiting === waiting) return;
    this.waiting = waiting;
    this.notify(waiting);
  }
  set(name, settings) {
    this.settings[name] = { ...settings };
    this.engine?.strip(this.names.indexOf(name),settings);
  }
  async start() {
    this.ctx = new AudioContext({ sampleRate:RATE, latencyHint:'playback' });
    const engine = await StudioEngine.create(this.ctx,'./engine/',{supercollider:false});
    if (this.disposed) { engine.node.disconnect(); return; }
    this.engine = engine;
    engine.node.onprocessorerror = () => this.fail('Audio engine interrupted. Reopen the song.');
    if (this.p.recording) {
      const a = this.audio = new Audio();
      a.preload = 'none';
      a.crossOrigin = 'anonymous';
      a.src = 'https://empibeats.com/audio/'+this.p.id+'.mp3';
      a.onwaiting = () => this.status(true);
      a.onplaying = () => this.status(false);
      a.onended = () => { this.time = a.duration; };
      engine.live(this.ctx.createMediaElementSource(a),'recording');
      this.profile = 'stereo';
    } else {
      this.names.forEach((v) => engine.addLane(v === 'master' ? 'recording' : v));
      if (this.p.bpm) engine.tempo(this.p.bpm, (this.p.session?.stages?.fluidity?.tempo?.ramps || [])
        .map((r) => ({atBar:r.at_bar, toBpm:r.to_bpm, overBars:r.over_bars})));
      this.profile = 'flac';
      try { if ((await AudioDecoder.isConfigSupported(config)).supported) this.profile = 'aac'; } catch { /* native FLAC */ }
      engine.node.port.addEventListener('message', ({data:m}) => {
        if (m.generation !== this.generation || this.disposed) return;
        if (m.op === 'request') this.reply(m);
        if (m.op === 'waiting') this.status(m.waiting);
      });
      engine.onState = (state) => { if (this.playing && !this.waiting) this.time = state.seconds; };
    }
    for (const [name,s] of Object.entries(this.settings)) this.set(name,s);
  }
  async indexFor(name,url,signal) {
    if (this.tables.has(name)) return this.tables.get(name);
    // The first two audio pages can arrive together. Share the request,
    // but never let an abandoned seek poison a subsequent play.
    const active = this.indexing.get(name);
    if (active && !active.signal.aborted) return active.promise;
    const promise = read(url,signal,{format:'json'});
    const request = {promise,signal};
    this.indexing.set(name,request);
    try {
      const table = await promise;
      if (!signal.aborted) this.tables.set(name,table);
      return table;
    } finally {
      if (this.indexing.get(name) === request) this.indexing.delete(name);
    }
  }
  async length(estimate,signal) {
    if (this.p.recording) return estimate;
    try {
      const table = await this.indexFor('master','/api/projects/'+this.p.id+'/stream/master',signal);
      if (table.rate===RATE && Number.isSafeInteger(table.frames) && table.frames>0)
        return table.frames/RATE;
    } catch (e) { if (signal.aborted) throw e; }
    return estimate;
  }
  async getPage(lane,page,signal) {
    const name = this.names[lane];
    const url = '/api/projects/'+this.p.id+'/stream/'+name;
    // A room return can outlast every dry part. Never request a FLAC
    // page beyond a shorter lane, even when the native decoder is absent.
    let r;
    try {
      r = region(await this.indexFor(name,url,signal),page);
      if (!r) return empty();
    } catch (e) {
      if (signal.aborted) throw e;
    }
    if (this.profile === 'aac' && r) {
      try {
        const path = name === 'master' ? 'master.m4a' : 'lanes/'+name+'.m4a';
        const data = await read('/media/'+this.p.id+'/'+path,signal,{headers:{Range:'bytes='+r.from+'-'+(r.from+r.bytes-1)}});
        return await decodeAAC(data,r);
      } catch (e) {
        if (signal.aborted) throw e;
        this.profile = 'flac';
      }
    }
    const data = await read(url+'/'+page+'.flac',signal);
    const buffer = await this.ctx.decodeAudioData(data);
    return { left:buffer.getChannelData(0).slice(0,PAGE),
      right:buffer.getChannelData(Math.min(1,buffer.numberOfChannels-1)).slice(0,PAGE) };
  }
  async reply(request) {
    const {signal} = this.abort;
    try {
      const {left,right} = await this.getPage(request.lane,request.page,signal);
      if (signal.aborted || this.disposed || request.generation !== this.generation) return;
      this.engine.node.port.postMessage({ ...request,op:'page',left,right },[left.buffer,right.buffer]);
    } catch {
      if (!signal.aborted) this.fail('Playback interrupted. Check your connection and press play to retry.');
    }
  }
  select(names) {
    this.wanted = names;
    if (this.request && !this.playing) return;
    this.abort.abort();
    this.abort = new AbortController();
    this.generation++;
    if (!this.engine || this.audio) return;
    // Allow headroom for the summed track taps. Keep the stereo master untouched.
    const ensemble=names.length>1;
    this.engine.strip?.('master',{gainDb:ensemble?-6:0,clip:ensemble,clipDb:-1.5});
    const lanes = names.map((name) => this.names.indexOf(name));
    this.names.forEach((_,i) => this.engine.mix(i,1,!lanes.includes(i)));
    this.engine.node.port.postMessage({ op:'listen',lanes,generation:this.generation,end:Math.round(this.duration*RATE) });
  }
  loop(range) {
    this.range = range;
    if (!this.engine || this.audio) return;
    if (range) this.engine.loop(range[0],range[1]);
    else this.engine.clearLoop();
  }
  async play(at,names,duration,range) {
    const token = this.request = {};
    this.wanted = names;
    this.status(true);
    // Pause may have cancelled the very first index before it was cached.
    // Give this attempt its own signal before loading the duration.
    if (this.abort.signal.aborted) this.abort = new AbortController();
    this.opening ||= this.start().catch(error=>{
      this.releaseAudio();
      throw error;
    });
    const awake = this.ctx?.resume();
    let seconds;
    try {
      [seconds] = await Promise.all([this.length(duration,this.abort.signal),awake,this.opening]);
    } catch (error) {
      if (this.request!==token || this.disposed) return;
      throw error;
    }
    if (this.request !== token || this.disposed) return;
    this.duration=seconds;
    if (seconds!==duration) this.onDuration?.(seconds);
    if (at>=seconds) at=0;
    if (range && at>=range[1]) at=range[0];
    this.playing = true;
    this.time = at;
    this.loop(range);
    this.select(this.wanted);
    this.engine.seek(at);
    if (this.audio) this.audio.currentTime = at;
    await this.engine.play();
    if (this.request !== token || this.disposed) return;
    if (this.audio) await this.audio.play();
    else this.status(false);
  }
  pause() {
    this.request = null;
    this.playing = false;
    this.abort.abort();
    this.generation++;
    this.engine?.pause();
    this.audio?.pause();
    this.status(false);
  }
  dispose() {
    this.disposed = true;
    this.pause();
    this.releaseAudio();
  }
  releaseAudio() {
    this.engine?.node.disconnect();
    if (this.audio) {
      this.audio.onwaiting = this.audio.onplaying = this.audio.onended = null;
      this.audio.removeAttribute('src'); this.audio.load();
    }
    this.ctx?.close().catch(()=>{});
    this.engine = this.ctx = this.audio = this.opening = null;
  }
}
