// EMPI Studio Engine — the AudioWorklet processor: the wasm engine on the browser's audio thread.
// The main thread (engine.ts) sends commands over the port; the processor answers with the
// position and the lane meters a few times a second. The build concatenates core.ts before this file.

declare const sampleRate: number;
declare const currentTime: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(options?: unknown); }

type Command =
  | { op:'listen'; lanes:number[]; generation:number; end:number }
  | ({ op:'page' } & PageRequest & StereoPage)
  | { op: 'buffer'; id: number; data: Float32Array }
  | { op: 'lane' }
  | { op: 'clip'; lane: number; clip: ClipSpec }
  | { op: 'mix'; lane: number; gain: number; mute: boolean; solo: boolean }
  | { op: 'tempo'; bpm: number; ramps: RampSpec[] }
  | { op: 'play'; on: boolean }
  | { op: 'seek'; frame: number }
  | { op: 'loop'; start: number; end: number }
  | { op: 'swap'; lane: number; everyBars: number; xfade: number; clip: ClipSpec; ask: number }
  | { op: 'trigger'; buf: number; lane: number; semitones: number; gain: number }
  | { op: 'input'; port: number; lane: number }
  | { op:'moves'; lane:number; sequence:number[][] }
  | { op: 'params'; at: number; set: [number, number][] }
  | { op: 'when'; ask: number; bar?: number; every?: number }
  | { op: 'whenMany'; ask: number; bars: number[] };

const SILENT = new Float32Array(0);
const REPORT_EVERY = 8; // blocks (8 × 128 frames ≈ 21 ms at 48 kHz)

class StudioProcessor extends AudioWorkletProcessor {
  private core: EngineCore;
  private ids = new Map<number, number>(); // main-thread buffer id → engine buffer id
  private blocks = 0;
  private playing = false;
  private pages?: ProjectPages;
  private loopStart = 0;
  private loopEnd = 0;

  constructor(options: { processorOptions: { module: WebAssembly.Module } }) {
    super(options);
    this.core = new EngineCore(new WebAssembly.Instance(options.processorOptions.module, {}), sampleRate);
    this.port.onmessage = (ev: MessageEvent<Command>) => this.command(ev.data);
  }

  private command(c: Command): void {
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

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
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
      const meters: number[] = [];
      const gr: number[] = [];
      for (let i = 0; i < this.core.laneCount; i++) { const m = this.core.meter(i); meters.push(m.peak, m.rms); gr.push(this.core.reduction(i)); }
      this.port.postMessage({ op: 'state', frame: this.core.frame, meters, gr, master: { peak: this.core.masterPeak, gr: this.core.reduction(-1) } });
    }
    return true;
  }
}

registerProcessor('empi-studio-engine', StudioProcessor);
