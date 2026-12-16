// EMPI Studio Engine — the main-thread API the Studio uses. It loads the wasm core into an
// AudioWorklet and drives it with messages; the audio thread does all the work, sample-accurately.

import type { ClipSpec, RampSpec } from './core.ts';
import { toParams, moveFrames, MASTER, REVERB, DELAY } from './mixspec.ts';
import type { MixSpec, Strip } from './mixspec.ts';

/** Live input ports (SuperCollider, plugins, a mic): each becomes a lane. */
export const LIVE_PORTS = 4;

export interface EngineState { frame: number; seconds: number; meters: { peak: number; rms: number; gr: number }[]; master: { peak: number; gr: number } }

export class StudioEngine {
  readonly ctx: AudioContext;
  readonly node: AudioWorkletNode;
  private nextBuf = 1;
  private lanes = 0;
  private asks = new Map<number, (frame: number) => void>();
  private nextAsk = 1;
  private nextPort = 0;
  /** Where the engine's files are served (absolute). */
  base = './engine/';
  private whens = new Map<number, (w: { bar: number; at: number | null }) => void>();
  state: EngineState = { frame: 0, seconds: 0, meters: [], master: { peak: 0, gr: 0 } };
  /** Lane names, so a mix spec can address lanes by name. */
  readonly laneNames = new Map<string, number>();
  onState: ((s: EngineState) => void) | null = null;
  /** EMPI's SuperCollider instruments (see supercollider.ts), running in this engine. */
  empi: import('./supercollider.ts').EmpiInstruments | null = null;

  private constructor(ctx: AudioContext, node: AudioWorkletNode) {
    this.ctx = ctx; this.node = node;
    node.port.onmessage = (ev: MessageEvent) => {
      const m = ev.data;
      if (m.op === 'state') {
        const meters = [];
        for (let i = 0; i < m.meters.length; i += 2) meters.push({ peak: m.meters[i], rms: m.meters[i + 1], gr: m.gr[i / 2] });
        this.state = { frame: m.frame, seconds: m.frame / ctx.sampleRate, meters, master: m.master };
        if (this.onState) this.onState(this.state);
      } else if (m.op === 'whenMany') { const f = this.whens.get(m.ask); this.whens.delete(m.ask); if (f) f({ bar: 0, at: null, ats: m.ats } as never); }
      else if (m.op === 'when') { const f = this.whens.get(m.ask); this.whens.delete(m.ask); if (f) f({ bar: m.bar, at: m.at }); }
      else if (m.op === 'swapped') { const f = this.asks.get(m.ask); this.asks.delete(m.ask); if (f) f(m.at); }
    };
  }

  /**
   * Start the engine in `ctx`. EMPI's SuperCollider instruments start with it (on the same clock, as
   * a live lane) unless `{ supercollider: false }`; they are then at `engine.empi`.
   */
  static async create(ctx: AudioContext, base = './engine/', opts: { supercollider?: boolean } = {}): Promise<StudioEngine> {
    // One absolute base: imports resolve against the module, fetches against the page.
    const abs = new URL(base, globalThis.location?.href ?? base).href;
    await ctx.audioWorklet.addModule(`${abs}worklet.js`);
    const module = await WebAssembly.compileStreaming(fetch(`${abs}empi_studio_engine.wasm`));
    const node = new AudioWorkletNode(ctx, 'empi-studio-engine', { numberOfInputs: LIVE_PORTS, channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2], processorOptions: { module } });
    node.connect(ctx.destination);
    const engine = new StudioEngine(ctx, node);
    engine.base = abs;
    if (opts.supercollider !== false) {
      const { EmpiInstruments } = await import(`${abs}supercollider.js`);
      engine.empi = await EmpiInstruments.start(engine, abs);
    }
    return engine;
  }

  /** Decode and load audio; returns a buffer id. The engine resamples nothing: decode at ctx's rate. */
  async load(url: string): Promise<{ id: number; frames: number }> {
    const audio = await this.ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
    return this.loadBuffer(audio);
  }

  loadBuffer(audio: AudioBuffer): { id: number; frames: number } {
    const n = audio.length; const l = audio.getChannelData(0); const r = audio.numberOfChannels > 1 ? audio.getChannelData(1) : l;
    const data = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { data[2 * i] = l[i]; data[2 * i + 1] = r[i]; }
    const id = this.nextBuf++;
    this.node.port.postMessage({ op: 'buffer', id, data }, [data.buffer]);
    return { id, frames: n };
  }

  /** Add a lane; a name lets mix specs and EMPI address it (kick, bass, …). */
  addLane(name?: string): number { this.node.port.postMessage({ op: 'lane' }); const i = this.lanes++; if (name) this.laneNames.set(name, i); return i; }

  /** Set channel-strip settings on a lane (by name or index), or on 'master', 'reverb' or 'delay'. */
  strip(target: string | number, settings: Strip): void {
    const at = typeof target === 'number' ? target : target === 'master' ? MASTER : target === 'reverb' ? REVERB : target === 'delay' ? DELAY : this.laneNames.get(target);
    if (at === undefined) throw new Error(`no lane ${target}`);
    this.node.port.postMessage({ op: 'params', at, set: toParams(settings, (n) => this.laneNames.get(n)) });
  }

  /** Apply a whole mix (empi_mix_v1): lanes by name, the returns and the master. */
  applyMix(spec: MixSpec): void {
    if (spec.schema !== 'empi_mix_v1') throw new Error(`unknown mix schema ${spec.schema}`);
    // Resolve every time before changing the currently playing mix.
    const moves = Array.from(this.laneNames, ([name,lane]) => ({
      op:'moves', lane, sequence:moveFrames(spec.automation?.[name],this.ctx.sampleRate),
    }));
    for (const m of moves) this.node.port.postMessage(m);
    for (const [name, s] of Object.entries(spec.lanes ?? {})) if (this.laneNames.has(name)) this.strip(name, s);
    for (const t of ['reverb', 'delay', 'master'] as const) if (spec[t]) this.strip(t, spec[t]!);
  }
  addClip(lane: number, clip: ClipSpec): void { this.node.port.postMessage({ op: 'clip', lane, clip }); }
  mix(lane: number, gain: number, mute = false, solo = false): void { this.node.port.postMessage({ op: 'mix', lane, gain, mute, solo }); }
  tempo(bpm: number, ramps: RampSpec[] = []): void { this.node.port.postMessage({ op: 'tempo', bpm, ramps }); }

  async play(): Promise<void> { if (this.ctx.state !== 'running') await this.ctx.resume(); this.node.port.postMessage({ op: 'play', on: true }); }
  pause(): void { this.node.port.postMessage({ op: 'play', on: false }); }
  seek(seconds: number): void { this.node.port.postMessage({ op: 'seek', frame: Math.max(0, Math.round(seconds * this.ctx.sampleRate)) }); }
  loop(startSec: number, endSec: number): void { const sr = this.ctx.sampleRate; this.node.port.postMessage({ op: 'loop', start: Math.round(startSec * sr), end: Math.round(endSec * sr) }); }
  clearLoop(): void { this.node.port.postMessage({ op: 'loop', start: 0, end: 0 }); }

  /** Swap a lane at the next bar (or phrase); resolves with the time (s) it lands. */
  swap(lane: number, clip: ClipSpec, everyBars = 1, xfadeSec = 0.05): Promise<number> {
    const ask = this.nextAsk++;
    return new Promise((done) => {
      this.asks.set(ask, (frame) => done(frame / this.ctx.sampleRate));
      this.node.port.postMessage({ op: 'swap', lane, everyBars, xfade: Math.round(xfadeSec * this.ctx.sampleRate), clip, ask });
    });
  }

  /** A live source (SuperCollider, a mic) becomes a lane: mixed, metered, muted and soloed like the rest. */
  live(source: AudioNode, name = 'live'): number {
    if (this.nextPort >= LIVE_PORTS) throw new Error(`all ${LIVE_PORTS} live inputs are in use`);
    const port = this.nextPort++;
    const lane = this.addLane(name);
    this.node.port.postMessage({ op: 'input', port, lane });
    source.connect(this.node, 0, port);
    return lane;
  }

  /** Load a Web Audio Module (WAM 2) plugin by URL: an instrument becomes a lane; an effect can sit on the master. */
  async plugin(url: string, opts: { name?: string; role?: 'instrument' | 'master' } = {}) {
    const { loadPlugin } = await import(`${this.base}plugins.js`);
    return loadPlugin(this, url, this.base, opts);
  }

  /** Join an Ableton Link session through the EMPI Link bridge: follow (or lead) its tempo and beat. */
  async link(url = 'ws://127.0.0.1:20809') {
    const { LinkFollower } = await import(`${this.base}link.js`);
    return new LinkFollower(this, url);
  }

  /** Context times (s) for many bar positions (1-based, fractional) at once; null while stopped. */
  whenMany(bars: number[]): Promise<number[] | null> {
    const ask = this.nextAsk++;
    return new Promise((done) => { this.whens.set(ask, ((w: { ats: number[] | null }) => done(w.ats)) as never); this.node.port.postMessage({ op: 'whenMany', ask, bars }); });
  }

  /** When a bar plays (AudioContext seconds): a given bar, or the next one on a multiple of `every`. */
  when(opts: { bar?: number; every?: number } = {}): Promise<{ bar: number; at: number | null }> {
    const ask = this.nextAsk++;
    return new Promise((done) => { this.whens.set(ask, done); this.node.port.postMessage({ op: 'when', ask, ...opts }); });
  }

  /** Play a sampler voice now on a lane, pitched in semitones. */
  trigger(buf: number, lane: number, semitones = 0, gain = 1): void { this.node.port.postMessage({ op: 'trigger', buf, lane, semitones, gain }); }
}
