// EMPI Studio Engine (AGPL-3.0-or-later). Built from engine/ts by engine/build.mjs; edit the .ts sources.
// EMPI Studio Engine — the main-thread API the Studio uses. It loads the wasm core into an
// AudioWorklet and drives it with messages; the audio thread does all the work, sample-accurately.

                                                    

                                                                                                        

export class StudioEngine {
           ctx              ;
           node                  ;
          nextBuf = 1;
          lanes = 0;
          asks = new Map                                 ();
          nextAsk = 1;
          whens = new Map                                                         ();
  state              = { frame: 0, seconds: 0, meters: [] };
  onState                                    = null;
  /** EMPI's SuperCollider instruments (see supercollider.ts), running in this engine. */
  empi                                                      = null;

          constructor(ctx              , node                  ) {
    this.ctx = ctx; this.node = node;
    node.port.onmessage = (ev              ) => {
      const m = ev.data;
      if (m.op === 'state') {
        const meters = [];
        for (let i = 0; i < m.meters.length; i += 2) meters.push({ peak: m.meters[i], rms: m.meters[i + 1] });
        this.state = { frame: m.frame, seconds: m.frame / ctx.sampleRate, meters };
        if (this.onState) this.onState(this.state);
      } else if (m.op === 'when') { const f = this.whens.get(m.ask); this.whens.delete(m.ask); if (f) f({ bar: m.bar, at: m.at }); }
      else if (m.op === 'swapped') { const f = this.asks.get(m.ask); this.asks.delete(m.ask); if (f) f(m.at); }
    };
  }

  /**
   * Start the engine in `ctx`. EMPI's SuperCollider instruments start with it (on the same clock, as
   * a live lane) unless `{ supercollider: false }`; they are then at `engine.empi`.
   */
  static async create(ctx              , base = './engine/', opts                              = {})                        {
    // One absolute base: imports resolve against the module, fetches against the page.
    const abs = new URL(base, globalThis.location?.href ?? base).href;
    await ctx.audioWorklet.addModule(`${abs}worklet.js`);
    const module = await WebAssembly.compileStreaming(fetch(`${abs}empi_studio_engine.wasm`));
    const node = new AudioWorkletNode(ctx, 'empi-studio-engine', { numberOfInputs: 1, channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2], processorOptions: { module } });
    node.connect(ctx.destination);
    const engine = new StudioEngine(ctx, node);
    if (opts.supercollider !== false) {
      const { EmpiInstruments } = await import(`${abs}supercollider.js`);
      engine.empi = await EmpiInstruments.start(engine, abs);
    }
    return engine;
  }

  /** Decode and load audio; returns a buffer id. The engine resamples nothing: decode at ctx's rate. */
  async load(url        )                                          {
    const audio = await this.ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
    return this.loadBuffer(audio);
  }

  loadBuffer(audio             )                                 {
    const n = audio.length; const l = audio.getChannelData(0); const r = audio.numberOfChannels > 1 ? audio.getChannelData(1) : l;
    const data = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { data[2 * i] = l[i]; data[2 * i + 1] = r[i]; }
    const id = this.nextBuf++;
    this.node.port.postMessage({ op: 'buffer', id, data }, [data.buffer]);
    return { id, frames: n };
  }

  addLane()         { this.node.port.postMessage({ op: 'lane' }); return this.lanes++; }
  addClip(lane        , clip          )       { this.node.port.postMessage({ op: 'clip', lane, clip }); }
  mix(lane        , gain        , mute = false, solo = false)       { this.node.port.postMessage({ op: 'mix', lane, gain, mute, solo }); }
  tempo(bpm        , ramps             = [])       { this.node.port.postMessage({ op: 'tempo', bpm, ramps }); }

  async play()                { if (this.ctx.state !== 'running') await this.ctx.resume(); this.node.port.postMessage({ op: 'play', on: true }); }
  pause()       { this.node.port.postMessage({ op: 'play', on: false }); }
  seek(seconds        )       { this.node.port.postMessage({ op: 'seek', frame: Math.max(0, Math.round(seconds * this.ctx.sampleRate)) }); }
  loop(startSec        , endSec        )       { const sr = this.ctx.sampleRate; this.node.port.postMessage({ op: 'loop', start: Math.round(startSec * sr), end: Math.round(endSec * sr) }); }
  clearLoop()       { this.node.port.postMessage({ op: 'loop', start: 0, end: 0 }); }

  /** Swap a lane at the next bar (or phrase); resolves with the time (s) it lands. */
  swap(lane        , clip          , everyBars = 1, xfadeSec = 0.05)                  {
    const ask = this.nextAsk++;
    return new Promise((done) => {
      this.asks.set(ask, (frame) => done(frame / this.ctx.sampleRate));
      this.node.port.postMessage({ op: 'swap', lane, everyBars, xfade: Math.round(xfadeSec * this.ctx.sampleRate), clip, ask });
    });
  }

  /** A live source (SuperCollider, a mic) becomes a lane: mixed, metered, muted and soloed like the rest. */
  live(source           )         {
    const lane = this.addLane();
    this.node.port.postMessage({ op: 'input', lane });
    source.connect(this.node);
    return lane;
  }

  /** When a bar plays (AudioContext seconds): a given bar, or the next one on a multiple of `every`. */
  when(opts                                   = {})                                              {
    const ask = this.nextAsk++;
    return new Promise((done) => { this.whens.set(ask, done); this.node.port.postMessage({ op: 'when', ask, ...opts }); });
  }

  /** Play a sampler voice now on a lane, pitched in semitones. */
  trigger(buf        , lane        , semitones = 0, gain = 1)       { this.node.port.postMessage({ op: 'trigger', buf, lane, semitones, gain }); }
}
