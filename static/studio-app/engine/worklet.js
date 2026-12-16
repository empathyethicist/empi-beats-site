// EMPI Studio Engine (AGPL-3.0-or-later). Built from engine/ts by engine/build.mjs; edit the .ts sources.
// EMPI Studio Engine — the typed wrapper over the wasm core. Shared by the AudioWorklet (where it
// renders audio) and by tests (where it renders offline), so both run the same code.

































/** A clip on a lane, in frames at the engine's sample rate. */

/** A tempo change: from bar `atBar` (0-based) to `toBpm` over `overBars` (0 = a step). */


class EngineCore {
           x         ;
           sr        ;
          e        ;
          lanes = 0;

  constructor(instance                      , sampleRate        ) {
    this.x = instance.exports                      ;
    this.sr = sampleRate;
    this.e = this.x.ese_new(sampleRate);
  }

  /** Copy interleaved stereo audio into the engine; returns its buffer id. */
  addBuffer(interleaved              )         {
    const frames = interleaved.length >> 1;
    const id = this.x.ese_add_buffer(this.e, frames);
    // Views are taken after the allocation: growing wasm memory replaces its ArrayBuffer.
    const ptr = this.x.ese_buffer_ptr(this.e, id);
    new Float32Array(this.x.memory.buffer, ptr, frames * 2).set(interleaved);
    return id;
  }

  addLane()         { this.lanes += 1; return this.x.ese_add_lane(this.e); }
  get laneCount()         { return this.lanes; }

  addClip(lane        , c          )       {
    this.x.ese_add_clip(this.e, lane, c.buf, c.start, c.offset ?? 0, c.len, c.gain ?? 1, c.fadeIn ?? 0, c.fadeOut ?? 0);
  }

  setLane(lane        , gain        , mute         , solo         )       { this.x.ese_lane(this.e, lane, gain, mute ? 1 : 0, solo ? 1 : 0); }

  tempo(bpm        , ramps             = [])       {
    const ptr = this.x.ese_scratch_f64(this.e, ramps.length * 3);
    const f64 = new Float64Array(this.x.memory.buffer, ptr, ramps.length * 3);
    ramps.forEach((r, i) => { f64[3 * i] = r.atBar; f64[3 * i + 1] = r.toBpm; f64[3 * i + 2] = r.overBars; });
    this.x.ese_tempo(this.e, bpm, ramps.length);
  }

  play(on         )       { this.x.ese_transport(this.e, on ? 1 : 0); }
  seek(frame        )       { this.x.ese_seek(this.e, frame); }
  get frame()         { return this.x.ese_frame(this.e); }
  loop(start        , end        )       { this.x.ese_loop(this.e, start, end); }

  /** Swap a lane to a new clip at the next bar (or phrase of `everyBars`); returns the landing frame. */
  swap(lane        , everyBars        , xfade        , c          )         {
    return this.x.ese_swap(this.e, lane, everyBars, xfade, c.buf, c.start, c.offset ?? 0, c.len, c.gain ?? 1);
  }

  trigger(buf        , lane        , semitones = 0, gain = 1, attack = 64, hold = 1e9, release = 256)       {
    this.x.ese_trigger(this.e, buf, lane, semitones, gain, attack, hold, release);
  }

  meter(lane        )                                { return { peak: this.x.ese_meter(this.e, lane, 0), rms: this.x.ese_meter(this.e, lane, 1) }; }

  /** Route live input port `port` (SuperCollider, a WAM plugin, a mic) to a lane; -1 turns it off. */
  inputLane(port        , lane        )       { this.x.ese_input_lane(this.e, port, lane); }

  /** Stage `n` frames of live input on `port` (left, right) for the next `process`. */
  input(port        , left              , right              , n        )       {
    const ptr = this.x.ese_input_ptr(this.e, port, n); // may grow memory: take the buffer after it
    const v = new Float32Array(this.x.memory.buffer, ptr, n * 2);
    for (let i = 0; i < n; i++) { v[2 * i] = left[i] ?? 0; v[2 * i + 1] = right[i] ?? 0; }
  }

  moves(lane        , sequence            )       {
    this.x.ese_clear_moves(this.e,lane);
    for (const [a,b,c,d,filter,width,reverb,delay] of sequence) {
      if (!this.x.ese_move(this.e,lane,a,b,c,d,filter,width,reverb,delay)) {
        this.x.ese_clear_moves(this.e,lane);
        throw Error('Invalid lane automation');
      }
    }
  }
  /** Set mix parameter `id` on a strip: a lane index, -1 master, -2 reverb, -3 delay. */
  param(at        , id        , value        )       { this.x.ese_param(this.e, at, id, value); }
  /** Compressor gain reduction (dB) on a strip. */
  reduction(at        )         { return this.x.ese_strip_meter(this.e, at, 0); }
  get masterPeak()         { return this.x.ese_strip_meter(this.e, -1, 1); }

  /** Per-lane taps (each lane after its strip) for every block from now on. */
  taps(on         )       { this.x.ese_taps(this.e, on ? 1 : 0); }
  /** A lane's tap for the last block of `n` frames (interleaved view, valid until the next call). */
  tap(lane        , n        )               { const ptr = this.x.ese_tap_ptr(this.e, lane); return new Float32Array(this.x.memory.buffer, ptr, n * 2); }

  frameOfBar(bar        )         { return this.x.ese_frame_of_bar(this.e, bar); }
  nextBar(every = 1)         { return this.x.ese_next_bar(this.e, every); }

  /** Render `n` frames; returns an interleaved stereo view (valid until the next call). */
  process(n        )               {
    // Processing may grow wasm memory (new taps, a bigger block): take the buffer after the call.
    const ptr = this.x.ese_process(this.e, n);
    return new Float32Array(this.x.memory.buffer, ptr, n * 2);
  }

  free()       { this.x.ese_free(this.e); this.e = 0; }
}

// Bounded pages for long projects. The Rust clock advances only when
// every audible track is ready for the entire audio quantum.
const PAGE_FRAMES = 128 * 1024;



class ProjectPages {
          lanes           = [];
          generation = 0;
          end = 0;
          first = -1;
          next = -1;
          pages = new Map                    ();
          pending = new Set        ();
          left = new Float32Array(128);
          right = new Float32Array(128);
          port             ;
          stalled = false;

  constructor(port             ) { this.port = port; }
  listen(core            , lanes          , generation        , end        )       {
    // Unroute old inputs before they can repeat the last block.
    for (const lane of this.lanes) core.inputLane(16+lane,-1);
    this.generation = generation;
    this.lanes = lanes;
    this.end = end;
    this.first = this.next = -1;
    this.pending.clear();
    for (const key of this.pages.keys()) if (!lanes.includes(key % 16)) this.pages.delete(key);
    for (const lane of lanes) core.inputLane(16+lane,lane);
  }
  receive(c                          )       {
    const key = c.page*16+c.lane;
    if (c.generation !== this.generation || !this.pending.delete(key)) return;
    this.pages.set(key,{ left:c.left, right:c.right });
  }
          plan(frame        , loopStart        , loopEnd        ) {
    const page = Math.floor(frame/PAGE_FRAMES);
    const boundary = Math.min(this.end,loopEnd || this.end,(page+1)*PAGE_FRAMES);
    const ahead = boundary-frame < PAGE_FRAMES/2 ?
      (loopEnd && boundary === loopEnd ? Math.floor(loopStart/PAGE_FRAMES) : boundary < this.end ? page+1 : -1) : -1;
    if (this.first === page && this.next === ahead) return;
    this.first = page;
    this.next = ahead;
    for (const set of [this.pages, this.pending]) for (const key of set.keys()) {
      const p = Math.floor(key/16);
      if (p !== page && p !== ahead) set.delete(key);
    }
    for (const p of [page,ahead]) {
      if (p < 0 || p*PAGE_FRAMES >= this.end) continue;
      for (const lane of this.lanes) {
        const k = p*16+lane;
        if (this.pages.has(k) || this.pending.has(k)) continue;
        this.pending.add(k);
        this.port.postMessage({ op:'request', generation:this.generation, lane, page:p });
      }
    }
  }
          ready(ok         )          {
    if (this.stalled === ok) {
      this.stalled = !ok;
      this.port.postMessage({ op:'waiting', waiting:!ok, generation:this.generation });
    }
    return ok;
  }
  stage(core            , n        , playing         , loopStart        , loopEnd        )          {
    const frame = core.frame;
    if (n > this.left.length) {
      this.left = new Float32Array(n);
      this.right = new Float32Array(n);
    }
    if (playing) this.plan(frame,loopStart,loopEnd);
    for (const lane of this.lanes) {
      let t = frame, i = 0;
      while (playing && i < n && t < this.end) {
        const page = Math.floor(t/PAGE_FRAMES);
        const data = this.pages.get(page*16+lane);
        if (!data) return this.ready(false);
        const start = t-page*PAGE_FRAMES;
        const count = Math.min(n-i,PAGE_FRAMES-start,this.end-t,loopEnd ? loopEnd-t : n);
        if (count < 1) return this.ready(false);
        for (let j=0;j<count;j++) {
          this.left[i+j] = data.left[start+j] || 0;
          this.right[i+j] = data.right[start+j] || 0;
        }
        t += count;
        i += count;
        if (loopEnd && t >= loopEnd) t = loopStart;
      }
      if (i < n) { this.left.fill(0,i,n); this.right.fill(0,i,n); }
      core.input(16+lane,this.left,this.right,n);
    }
    return this.ready(true);
  }
}

// EMPI Studio Engine — the AudioWorklet processor: the wasm engine on the browser's audio thread.
// The main thread (engine.ts) sends commands over the port; the processor answers with the
// position and the lane meters a few times a second. The build concatenates core.ts before this file.

























const SILENT = new Float32Array(0);
const REPORT_EVERY = 8; // blocks (8 × 128 frames ≈ 21 ms at 48 kHz)

class StudioProcessor extends AudioWorkletProcessor {
          core            ;
          ids = new Map                (); // main-thread buffer id → engine buffer id
          blocks = 0;
          playing = false;
          pages               ;
          loopStart = 0;
          loopEnd = 0;

  constructor(options                                                      ) {
    super(options);
    this.core = new EngineCore(new WebAssembly.Instance(options.processorOptions.module, {}), sampleRate);
    this.port.onmessage = (ev                       ) => this.command(ev.data);
  }

          command(c         )       {
    const core = this.core;
    switch (c.op) {
      case 'listen':
        if (!this.pages) this.pages = new ProjectPages(this.port);
        this.pages.listen(core,c.lanes,c.generation,c.end);
        break;
      case 'page': this.pages?.receive(c); break;
      case 'buffer': this.ids.set(c.id, core.addBuffer(c.data)); break;
      case 'lane': core.addLane(); break;
      case 'clip': core.addClip(c.lane, { ...c.clip, buf: this.ids.get(c.clip.buf) ?? 0 }); break;
      case 'mix': core.setLane(c.lane, c.gain, c.mute, c.solo); break;
      case 'tempo': core.tempo(c.bpm, c.ramps); break;
      case 'play': core.play(c.on); this.playing = c.on; break;
      case 'seek': core.seek(c.frame); break;
      case 'loop': this.loopStart = c.start; this.loopEnd = c.end; core.loop(c.start, c.end); break;
      case 'swap': this.port.postMessage({ op: 'swapped', ask: c.ask, at: core.swap(c.lane, c.everyBars, c.xfade, { ...c.clip, buf: this.ids.get(c.clip.buf) ?? 0 }) }); break;
      case 'input': core.inputLane(c.port, c.lane); break;
      case 'moves': core.moves(c.lane,c.sequence); break;
      case 'params': for (const [id, v] of c.set) core.param(c.at, id, v); break;
      case 'when': {
        // When a bar plays, in AudioContext time: this block's start plus the frames until it. While
        // stopped, nothing is scheduled to the bar (null).
        const bar = c.bar ?? core.nextBar(c.every ?? 1);
        const at = this.playing ? currentTime + (core.frameOfBar(bar) - core.frame) / sampleRate : null;
        this.port.postMessage({ op: 'when', ask: c.ask, bar, at });
        break;
      }
      case 'whenMany': {
        // Context times for many bar positions at once (live parts are scheduled in batches).
        const ats = this.playing ? c.bars.map((b) => currentTime + (core.frameOfBar(b) - core.frame) / sampleRate) : null;
        this.port.postMessage({ op: 'whenMany', ask: c.ask, ats, frame: core.frame });
        break;
      }
      case 'trigger': core.trigger(this.ids.get(c.buf) ?? 0, c.lane, c.semitones, c.gain); break;
    }
  }

  process(inputs                  , outputs                  )          {
    const out = outputs[0]; const l = out[0]; const r = out[1] ?? out[0]; const n = l.length;
    // Each live port: a connected source's block, or silence so a last block never repeats.
    for (let port = 0; port < inputs.length; port++) {
      const live = inputs[port];
      if (live && live.length) this.core.input(port, live[0], live[1] ?? live[0], n); else this.core.input(port, SILENT, SILENT, n);
    }
    if (this.pages && !this.pages.stage(this.core,n,this.playing,this.loopStart,this.loopEnd)) {
      l.fill(0); r.fill(0); return true;
    }
    const s = this.core.process(n);
    for (let i = 0; i < n; i++) { l[i] = s[2 * i]; r[i] = s[2 * i + 1]; }
    if (++this.blocks % REPORT_EVERY === 0) {
      const meters           = [];
      const gr           = [];
      for (let i = 0; i < this.core.laneCount; i++) { const m = this.core.meter(i); meters.push(m.peak, m.rms); gr.push(this.core.reduction(i)); }
      this.port.postMessage({ op: 'state', frame: this.core.frame, meters, gr, master: { peak: this.core.masterPeak, gr: this.core.reduction(-1) } });
    }
    return true;
  }
}

registerProcessor('empi-studio-engine', StudioProcessor);
