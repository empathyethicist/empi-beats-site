// EMPI’s Studio. Follow the clock of the audio that actually reached
// the phone. Never advance playback time by the render or wall clock.
import {decodeAAC} from './player.js';
const RATE=44100, PAGE=65536;
export const barAt=(ends,frame)=>{const i=ends.findIndex(f=>frame<f);return i<0?ends.length:i+1;};
export const nameOf=rev=>rev==='rough'?'Rough take':rev==='master'?'Master':'Mix '+rev.slice(3);
export function newest(take) {
  const choices=take.revisions.filter(r=>take.audio[r]?.pages && !take.audio[r].error);
  if (choices.includes('master')) return 'master';
  if (choices.includes('mix'+take.kept)) return 'mix'+take.kept;
  return choices.at(-1);
}
export function unpack(buffer) {
  const bytes=new Uint8Array(buffer), data=new Uint8Array(bytes.length);
  const v=new DataView(buffer), skip=v.getUint32(0,true), length=v.getUint32(4,true);
  let pos=0;
  const sizes=[];
  for(let i=8;i<bytes.length;) {
    if (i+7>bytes.length || bytes[i]!==255 || (bytes[i+1]&0xf6)!==0xf0) throw Error('Invalid preview');
    const header=bytes[i+1]&1?7:9;
    const n=((bytes[i+3]&3)<<11) | (bytes[i+4]<<3) | (bytes[i+5]>>5);
    if (n<=header || i+n>bytes.length) throw Error('Incomplete preview');
    sizes.push(n-header);
    data.set(bytes.subarray(i+header,i+n),pos); pos+=n-header;
    i+=n;
  }
  if (!length || length>PAGE || skip>8 || sizes.length!==Math.ceil(length/1024)+skip) throw Error('Unexpected preview timing');
  return {data:data.buffer.slice(0,pos),r:{bytes:pos,sizes,skip,length}};
}

export class Monitor {
  constructor(draw,error) {
    this.draw=draw;
    this.error=error;
    this.frame=0;
    this.generation=0;
    this.sources=new Set();
    this.playing=false;
    this.auto=true;
    this.flac=typeof AudioDecoder==='undefined';
  }
  get comparison() {
    const a=this.audition;
    if (!a) return this.offer && {change:this.offer.change,phase:this.offer.buffer?'next':'loading'};
    const dt=this.ctx.currentTime-a.at;
    return {change:a.change,phase:dt<0?'next':dt*RATE<a.change.frames?'before':'after'};
  }
  async compare(change) {
    if (!this.take || this.audition || !this.take.changes?.some(c=>c.key===change.key)) return;
    this.offer?.abort.abort();
    const abort=new AbortController(), id=this.generation;
    const offer=this.offer={change,abort};
    const timeout=setTimeout(()=>abort.abort(),12000);
    this.draw();
    try {
      if (!this.ctx || this.ctx.state==='closed') this.ctx=new AudioContext({sampleRate:RATE,latencyHint:'interactive'});
      const ctx=this.ctx;
      await ctx.resume();
      const r=await fetch('/api/live/'+this.take.id+'/changes/'+change.key,
        {cache:'no-store',redirect:'error',signal:abort.signal});
      const bytes=Number(r.headers.get('content-length'));
      if (!r.ok || r.headers.get('content-type')!=='audio/flac' || !bytes || bytes>4*1024*1024) throw Error('Missing comparison');
      const buffer=await ctx.decodeAudioData(await r.arrayBuffer());
      if (this.offer!==offer || id!==this.generation) return;
      if (buffer.length!==2*change.frames || buffer.sampleRate!==RATE || buffer.numberOfChannels!==2) throw Error('Bar length');
      offer.buffer=buffer;
      this.schedule();
      this.draw();
    } catch {
      if (id!==this.generation || this.offer!==offer) return;
      this.offer=null;
      this.error('Couldn’t play the comparison. Tap Compare to try again.');
      this.draw();
    } finally {clearTimeout(timeout);}
  }
  schedule() {
    if (!this.offer?.buffer || this.audition) return false;
    const {change,buffer}=this.offer;
    const ctx=this.ctx, now=ctx.currentTime;
    const follow=this.playing, frame=this.position(), ends=this.take.score.ends;
    let at=now+.035, back=frame;
    // Insert at an already scheduled bar edge. When none is buffered,
    // keep streaming until the next boundary is covered.
    if (follow && this.clock && !this.waiting) {
      const edge=ends.find(f=>f>frame+.07*RATE);
      if (edge && edge>this.until) return false;
      if (edge) {back=edge;at=this.clock.at+(edge-this.clock.start)/RATE;}
    }
    const node=ctx.createBufferSource();
    node.buffer=buffer;
    node.connect(ctx.destination);
    const old=this.clock;
    this.offer=null;
    clearTimeout(this.timer);
    this.generation++;
    this.abort?.abort();
    this.abort=new AbortController();
    this.pending=this.transition=this.loading=null;
    for (const source of this.sources) {
      if (source.monitorGain && at>now+.02) {
        const gain=source.monitorGain.gain;
        gain.cancelScheduledValues(at-.008);
        gain.setValueAtTime(1,at-.008).linearRampToValueAtTime(0,at);
      }
      source.stop(at);
    }
    this.playing=true;
    this.until=back;
    const preview=this.audition={at,back,frame,old,change,follow,start:ends[change.bar-2] || 0};
    this.clock=follow?{at:at+buffer.length/RATE,start:back}:null;
    this.sources.add(node);
    node.onended=()=>{
      node.disconnect();
      this.sources.delete(node);
      if (this.audition!==preview) return;
      this.audition=null;
      if (!follow) {this.frame=back;this.playing=false;}
      if (this.auto) this.update(this.take);
      else this.wake();
      this.draw();
    };
    node.start(at);
    if (follow) this.wake();
    this.draw();
    return true;
  }
  position() {
    const a=this.audition;
    if (a) {
      const elapsed=this.ctx.currentTime-a.at;
      if (elapsed<0) return a.old?Math.min(a.back,Math.max(a.frame,a.old.start+Math.floor((this.ctx.currentTime-a.old.at)*RATE))):a.frame;
      const count=a.change.frames;
      return a.start+Math.min(count*2-1,Math.floor(elapsed*RATE))%count;
    }
    if (!this.clock) return this.frame;
    const {at,start}=this.clock;
    return Math.min(this.until,Math.max(start,start+Math.floor((this.ctx.currentTime-at)*RATE)));
  }
  get bar() {return barAt(this.take.score.ends,this.position());}
  get waiting() {return this.playing && !this.audition && (!this.clock || this.position()>=this.until);}
  update(take) {
    if (this.take?.id!==take.id) {
      this.stop();
      this.rev=undefined;this.frame=0;this.auto=true;
    }
    this.take=take;
    const comparison=this.comparison;
    if (comparison && !take.changes?.some(c=>c.key===comparison.change.key)) this.stop();
    if (this.audition) return;
    const next=newest(take);
    if (!next && !take.active && this.playing) {this.stop();this.draw();return;}
    if (this.rev && take.audio[this.rev]?.error && next && this.auto) {
      this.seek(this.position(),next);return;
    }
    if (this.auto && next && next!==this.rev) {
      if (!this.rev || !this.playing) this.rev=next;
      else this.queue(next);
    }
    if (this.pending && next===this.rev && this.auto) this.pending=null;
    this.wake();
  }
  queue(rev) {
    if (rev===this.rev) {this.pending=null;return;}
    if (!this.playing || !this.clock) {this.seek(this.position(),rev);return;}
    if (this.pending?.rev===rev || this.transition?.rev===rev) return;
    const point=this.take.score.ends.find(t=>t>this.until+.12*RATE);
    if (point) this.pending={rev,point};
    else this.pending={rev,point:Infinity};
  }
  select(rev) {
    this.auto=rev==='auto';
    const choice=this.auto?newest(this.take):rev;
    if (choice) this.queue(choice);
  }
  seek(frame,rev=this.rev) {
    const playing=this.playing;
    this.stop();
    this.frame=Math.max(0,Math.floor(frame));this.rev=rev;
    if (playing) this.play();
    else this.draw();
  }
  play() {
    if (this.playing || !this.take || (!this.take.active && !this.rev)) return;
    try {
      if (!this.ctx || this.ctx.state==='closed') this.ctx=new AudioContext({sampleRate:RATE,latencyHint:'interactive'});
      const id=this.generation;
      this.ctx.resume().catch(()=>{if (this.generation===id) this.fail();});
    } catch {this.fail();return;}
    const audio=this.take.audio[this.rev];
    if (audio?.finished && this.frame>=audio.frames) this.frame=0;
    this.abort=new AbortController();
    this.until=this.frame;
    this.playing=true;
    this.draw();
    this.wake();
  }
  stop() {
    this.frame=this.audition?.back ?? this.position();
    this.offer?.abort.abort();
    this.offer=this.audition=null;
    this.generation++;
    clearTimeout(this.timer);
    this.playing=false;
    this.abort?.abort();
    for (const source of this.sources) { try {source.stop();}catch { /* already ended */ } source.disconnect(); }
    this.sources.clear();
    this.clock=this.pending=this.transition=this.loading=null;
  }
  dispose() {
    this.stop();
    const ctx=this.ctx; this.ctx=null;
    if (ctx) ctx.close().catch(()=>{});
  }
  fail() {this.stop();this.error('Audio paused. Check your connection and tap play.');this.draw();}
  async read(rev,i,signal) {
    const where='/api/live/'+this.take.id+'/'+rev+'/'+i;
    const request=async url=>{
      const ctrl=new AbortController();
      const abort=()=>ctrl.abort();
      if (signal.aborted) throw Error('Cancelled');
      const timer=setTimeout(abort,9000);
      signal.addEventListener('abort',abort,{once:true});
      try {
        const r=await fetch(url,{signal:ctrl.signal,cache:'no-store',redirect:'error'});
        if (!r.ok) throw Error('Audio unavailable');
        return await r.arrayBuffer();
      } finally {clearTimeout(timer);signal.removeEventListener('abort',abort);}
    };
    const ctx=this.ctx;
    if (!this.flac) {
      const input=await request(where);
      try {
        const {data,r}=unpack(input);
        const {left,right}=await decodeAAC(data,r);
        const b=ctx.createBuffer(2,left.length,RATE);
        b.copyToChannel(left,0);b.copyToChannel(right,1);
        return b;
      } catch (e) {
        if (signal.aborted) throw e;
        this.flac=true;
      }
    }
    return ctx.decodeAudioData(await request(where+'?format=flac'));
  }
  wake() {
    if (!this.playing || this.loading!=null || this.audition && !this.audition.follow) return;
    clearTimeout(this.timer);
    const id=this.generation;
    this.pump(id).catch(()=>{if (id===this.generation) this.fail();});
  }
  async pump(id) {
    const again=()=>{this.timer=setTimeout(()=>this.wake(),85);};
    if (this.schedule()) return;
    if (this.transition && this.position()>=this.transition.point) {
      this.rev=this.transition.rev; this.transition=null;
      this.draw();
    }
    if (!this.rev || this.until-(this.audition?.back ?? this.position())>RATE*1.58) return again();
    let rev=this.transition?.rev || this.rev;
    if (this.pending && this.until===this.pending.point && !this.transition) {
      const newAudio=this.take.audio[this.pending.rev];
      if (newAudio?.frames>this.until) {
        this.transition=this.pending;this.pending=null;
        rev=this.transition.rev;
      } else {
        this.pending.point=this.take.score.ends.find(t=>t>this.until+RATE*.15) || Infinity;
      }
    }
    const audio=this.take.audio[rev];
    const index=Math.floor(this.until/PAGE);
    if (!audio || this.until>=audio.frames || index>=audio.pages) {
      if (audio?.error || ['failed','stopped','interrupted'].includes(this.take.phase) && !audio?.finished) return this.fail();
      if (audio?.finished && this.waiting) {
        const next=this.pending?.rev;
        this.stop();
        if (next) this.rev=next;
        this.frame=0;
        this.draw();
        return;
      }
      return again();
    }
    this.loading=id;
    const buffer=await this.read(rev,index,this.abort.signal);
    if (id!==this.generation || !this.playing) return;
    this.loading=null;
    const offset=this.until-index*PAGE;
    let end=index*PAGE+buffer.length;
    if (this.pending && !this.transition) end=Math.min(end,this.pending.point);
    const count=end-this.until;
    if (buffer.sampleRate!==RATE || count<=0) throw Error('Invalid window');
    const node=this.ctx.createBufferSource(),gain=this.ctx.createGain();
    node.buffer=buffer;
    node.connect(gain).connect(this.ctx.destination);
    node.monitorGain=gain;
    const now=this.ctx.currentTime;
    let at=this.clock && this.clock.at+(this.until-this.clock.start)/RATE;
    const resume=!this.clock || at<now;
    if (resume) {
      at=now+.035;
      this.clock={at,start:this.until};
    }
    const duration=count/RATE, edge=Math.min(.008,duration/2);
    if (resume || this.transition?.point===this.until || this.audition?.back===this.until)
      gain.gain.setValueAtTime(0,at).linearRampToValueAtTime(1,at+edge);
    if (this.pending?.point===end)
      gain.gain.setValueAtTime(1,at+duration-edge).linearRampToValueAtTime(0,at+duration);
    this.sources.add(node);
    node.onended=()=>{this.sources.delete(node);node.disconnect();gain.disconnect();};
    node.start(at,offset/RATE,duration);
    this.until=end;
    if (resume) this.draw();
    again();
  }
}
