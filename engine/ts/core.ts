// EMPI Studio Engine — the typed wrapper over the wasm core. Shared by the AudioWorklet (where it
// renders audio) and by tests (where it renders offline), so both run the same code.

export interface Exports {
  memory: WebAssembly.Memory;
  ese_new(sr: number): number;
  ese_free(e: number): void;
  ese_add_buffer(e: number, frames: number): number;
  ese_buffer_ptr(e: number, buf: number): number;
  ese_add_lane(e: number): number;
  ese_add_clip(e: number, lane: number, buf: number, start: number, offset: number, len: number, gain: number, fadeIn: number, fadeOut: number): void;
  ese_lane(e: number, lane: number, gain: number, mute: number, solo: number): void;
  ese_meter(e: number, lane: number, which: number): number;
  ese_scratch_f64(e: number, n: number): number;
  ese_tempo(e: number, bpm: number, n: number): void;
  ese_transport(e: number, playing: number): void;
  ese_seek(e: number, frame: number): void;
  ese_frame(e: number): number;
  ese_loop(e: number, start: number, end: number): void;
  ese_swap(e: number, lane: number, everyBars: number, xfade: number, buf: number, start: number, offset: number, len: number, gain: number): number;
  ese_trigger(e: number, buf: number, lane: number, semitones: number, gain: number, attack: number, hold: number, release: number): void;
  ese_process(e: number, n: number): number;
  ese_input_ptr(e: number, port: number, n: number): number;
  ese_input_lane(e: number, port: number, lane: number): void;
  ese_frame_of_bar(e: number, bar: number): number;
  ese_next_bar(e: number, every: number): number;
  ese_clear_moves(e: number, lane: number): void;
  ese_move(e: number, lane: number, a: number, b: number, c: number, d: number,
           filter: number, width: number, reverb: number, delay: number): number;
  ese_param(e: number, at: number, id: number, value: number): void;
  ese_strip_meter(e: number, at: number, which: number): number;
  ese_taps(e: number, on: number): void;
  ese_tap_ptr(e: number, lane: number): number;
}

/** A clip on a lane, in frames at the engine's sample rate. */
export interface ClipSpec { buf: number; start: number; offset?: number; len: number; gain?: number; fadeIn?: number; fadeOut?: number }
/** A tempo change: from bar `atBar` (0-based) to `toBpm` over `overBars` (0 = a step). */
export interface RampSpec { atBar: number; toBpm: number; overBars: number }

export class EngineCore {
  readonly x: Exports;
  readonly sr: number;
  private e: number;
  private lanes = 0;

  constructor(instance: WebAssembly.Instance, sampleRate: number) {
    this.x = instance.exports as unknown as Exports;
    this.sr = sampleRate;
    this.e = this.x.ese_new(sampleRate);
  }

  /** Copy interleaved stereo audio into the engine; returns its buffer id. */
  addBuffer(interleaved: Float32Array): number {
    const frames = interleaved.length >> 1;
    const id = this.x.ese_add_buffer(this.e, frames);
    // Views are taken after the allocation: growing wasm memory replaces its ArrayBuffer.
    const ptr = this.x.ese_buffer_ptr(this.e, id);
    new Float32Array(this.x.memory.buffer, ptr, frames * 2).set(interleaved);
    return id;
  }

  addLane(): number { this.lanes += 1; return this.x.ese_add_lane(this.e); }
  get laneCount(): number { return this.lanes; }

  addClip(lane: number, c: ClipSpec): void {
    this.x.ese_add_clip(this.e, lane, c.buf, c.start, c.offset ?? 0, c.len, c.gain ?? 1, c.fadeIn ?? 0, c.fadeOut ?? 0);
  }

  setLane(lane: number, gain: number, mute: boolean, solo: boolean): void { this.x.ese_lane(this.e, lane, gain, mute ? 1 : 0, solo ? 1 : 0); }

  tempo(bpm: number, ramps: RampSpec[] = []): void {
    const ptr = this.x.ese_scratch_f64(this.e, ramps.length * 3);
    const f64 = new Float64Array(this.x.memory.buffer, ptr, ramps.length * 3);
    ramps.forEach((r, i) => { f64[3 * i] = r.atBar; f64[3 * i + 1] = r.toBpm; f64[3 * i + 2] = r.overBars; });
    this.x.ese_tempo(this.e, bpm, ramps.length);
  }

  play(on: boolean): void { this.x.ese_transport(this.e, on ? 1 : 0); }
  seek(frame: number): void { this.x.ese_seek(this.e, frame); }
  get frame(): number { return this.x.ese_frame(this.e); }
  loop(start: number, end: number): void { this.x.ese_loop(this.e, start, end); }

  /** Swap a lane to a new clip at the next bar (or phrase of `everyBars`); returns the landing frame. */
  swap(lane: number, everyBars: number, xfade: number, c: ClipSpec): number {
    return this.x.ese_swap(this.e, lane, everyBars, xfade, c.buf, c.start, c.offset ?? 0, c.len, c.gain ?? 1);
  }

  trigger(buf: number, lane: number, semitones = 0, gain = 1, attack = 64, hold = 1e9, release = 256): void {
    this.x.ese_trigger(this.e, buf, lane, semitones, gain, attack, hold, release);
  }

  meter(lane: number): { peak: number; rms: number } { return { peak: this.x.ese_meter(this.e, lane, 0), rms: this.x.ese_meter(this.e, lane, 1) }; }

  /** Route live input port `port` (SuperCollider, a WAM plugin, a mic) to a lane; -1 turns it off. */
  inputLane(port: number, lane: number): void { this.x.ese_input_lane(this.e, port, lane); }

  /** Stage `n` frames of live input on `port` (left, right) for the next `process`. */
  input(port: number, left: Float32Array, right: Float32Array, n: number): void {
    const ptr = this.x.ese_input_ptr(this.e, port, n); // may grow memory: take the buffer after it
    const v = new Float32Array(this.x.memory.buffer, ptr, n * 2);
    for (let i = 0; i < n; i++) { v[2 * i] = left[i] ?? 0; v[2 * i + 1] = right[i] ?? 0; }
  }

  moves(lane: number, sequence: number[][]): void {
    this.x.ese_clear_moves(this.e,lane);
    for (const [a,b,c,d,filter,width,reverb,delay] of sequence) {
      if (!this.x.ese_move(this.e,lane,a,b,c,d,filter,width,reverb,delay)) {
        this.x.ese_clear_moves(this.e,lane);
        throw Error('Invalid lane automation');
      }
    }
  }
  /** Set mix parameter `id` on a strip: a lane index, -1 master, -2 reverb, -3 delay. */
  param(at: number, id: number, value: number): void { this.x.ese_param(this.e, at, id, value); }
  /** Compressor gain reduction (dB) on a strip. */
  reduction(at: number): number { return this.x.ese_strip_meter(this.e, at, 0); }
  get masterPeak(): number { return this.x.ese_strip_meter(this.e, -1, 1); }

  /** Per-lane taps (each lane after its strip) for every block from now on. */
  taps(on: boolean): void { this.x.ese_taps(this.e, on ? 1 : 0); }
  /** A lane's tap for the last block of `n` frames (interleaved view, valid until the next call). */
  tap(lane: number, n: number): Float32Array { const ptr = this.x.ese_tap_ptr(this.e, lane); return new Float32Array(this.x.memory.buffer, ptr, n * 2); }

  frameOfBar(bar: number): number { return this.x.ese_frame_of_bar(this.e, bar); }
  nextBar(every = 1): number { return this.x.ese_next_bar(this.e, every); }

  /** Render `n` frames; returns an interleaved stereo view (valid until the next call). */
  process(n: number): Float32Array {
    // Processing may grow wasm memory (new taps, a bigger block): take the buffer after the call.
    const ptr = this.x.ese_process(this.e, n);
    return new Float32Array(this.x.memory.buffer, ptr, n * 2);
  }

  free(): void { this.x.ese_free(this.e); this.e = 0; }
}
