// EMPI Studio Engine — the AudioWorklet processor: the wasm engine on the browser's audio thread.
// The main thread (engine.ts) sends commands over the port; the processor answers with the
// position and the lane meters a few times a second. The build concatenates core.ts before this file.

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(options?: unknown); }

type Command =
  | { op: 'buffer'; id: number; data: Float32Array }
  | { op: 'lane' }
  | { op: 'clip'; lane: number; clip: ClipSpec }
  | { op: 'mix'; lane: number; gain: number; mute: boolean; solo: boolean }
  | { op: 'tempo'; bpm: number; ramps: RampSpec[] }
  | { op: 'play'; on: boolean }
  | { op: 'seek'; frame: number }
  | { op: 'loop'; start: number; end: number }
  | { op: 'swap'; lane: number; everyBars: number; xfade: number; clip: ClipSpec; ask: number }
  | { op: 'trigger'; buf: number; lane: number; semitones: number; gain: number };

const REPORT_EVERY = 8; // blocks (8 × 128 frames ≈ 21 ms at 48 kHz)

class StudioProcessor extends AudioWorkletProcessor {
  private core: EngineCore;
  private ids = new Map<number, number>(); // main-thread buffer id → engine buffer id
  private blocks = 0;

  constructor(options: { processorOptions: { module: WebAssembly.Module } }) {
    super(options);
    this.core = new EngineCore(new WebAssembly.Instance(options.processorOptions.module, {}), sampleRate);
    this.port.onmessage = (ev: MessageEvent<Command>) => this.command(ev.data);
  }

  private command(c: Command): void {
    const core = this.core;
    switch (c.op) {
      case 'buffer': this.ids.set(c.id, core.addBuffer(c.data)); break;
      case 'lane': core.addLane(); break;
      case 'clip': core.addClip(c.lane, { ...c.clip, buf: this.ids.get(c.clip.buf) ?? 0 }); break;
      case 'mix': core.setLane(c.lane, c.gain, c.mute, c.solo); break;
      case 'tempo': core.tempo(c.bpm, c.ramps); break;
      case 'play': core.play(c.on); break;
      case 'seek': core.seek(c.frame); break;
      case 'loop': core.loop(c.start, c.end); break;
      case 'swap': this.port.postMessage({ op: 'swapped', ask: c.ask, at: core.swap(c.lane, c.everyBars, c.xfade, { ...c.clip, buf: this.ids.get(c.clip.buf) ?? 0 }) }); break;
      case 'trigger': core.trigger(this.ids.get(c.buf) ?? 0, c.lane, c.semitones, c.gain); break;
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]; const l = out[0]; const r = out[1] ?? out[0]; const n = l.length;
    const s = this.core.process(n);
    for (let i = 0; i < n; i++) { l[i] = s[2 * i]; r[i] = s[2 * i + 1]; }
    if (++this.blocks % REPORT_EVERY === 0) {
      const meters: number[] = [];
      for (let i = 0; i < this.core.laneCount; i++) { const m = this.core.meter(i); meters.push(m.peak, m.rms); }
      this.port.postMessage({ op: 'state', frame: this.core.frame, meters });
    }
    return true;
  }
}

registerProcessor('empi-studio-engine', StudioProcessor);
