// EMPI Studio Engine — SuperCollider in the engine. scsynth (SuperSonic, in its own AudioWorklet)
// starts with the engine on the same AudioContext, so both run on one sample clock. Its output is a
// live lane of the engine (mixed, metered, muted, soloed), and EMPI's instruments, the same SynthDefs
// the offline renderer uses, are loaded at start from synthdefs/manifest.json.

import type { StudioEngine } from './engine.ts';

interface SuperSonicLike {
  init(): Promise<void>;
  loadSynthDef(src: string | ArrayBuffer): Promise<unknown>;
  sendOSC(data: Uint8Array): void;
  readonly initTime: number;
  readonly node: { input: AudioWorkletNode; connect(n: AudioNode): unknown } | null;
}
interface SuperSonicModule { SuperSonic: { new (o: object): SuperSonicLike; osc: { encodeSingleBundle(t: number | 1, addr: string, args: unknown[]): Uint8Array; encodeMessage(addr: string, args: unknown[]): Uint8Array } } }

export interface Instrument { name: string; base: string; genres: string[]; controls: string[]; buffers: boolean }
/** When a note sounds: now, the next bar (or a multiple of bars), or a given bar. */
export type When = 'now' | 'next-bar' | { every: number } | { bar: number };

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class EmpiInstruments {
  readonly lane: number;
  readonly instruments: Map<string, Instrument>;
  private sonic: SuperSonicLike;
  private osc: SuperSonicModule['SuperSonic']['osc'];
  private engine: StudioEngine;

  private constructor(engine: StudioEngine, sonic: SuperSonicLike, osc: SuperSonicModule['SuperSonic']['osc'], lane: number, instruments: Map<string, Instrument>) {
    this.engine = engine; this.sonic = sonic; this.osc = osc; this.lane = lane; this.instruments = instruments;
  }

  /** Start scsynth on the engine's context and load every instrument in the manifest. */
  static async start(engine: StudioEngine, base = './engine/'): Promise<EmpiInstruments> {
    const mod = (await import(`${base}supersonic/supersonic.js`)) as SuperSonicModule;
    const sonic = new mod.SuperSonic({ baseURL: `${base}supersonic/`, audioContext: engine.ctx, autoConnect: false, mode: 'postMessage' });
    await sonic.init();
    const lane = engine.live(sonic.node!.input, 'empi');
    const manifest = await (await fetch(`${base}synthdefs/manifest.json`)).json();
    const instruments = new Map<string, Instrument>();
    await Promise.all(manifest.synthdefs.map(async (d: Instrument) => {
      await sonic.loadSynthDef(await (await fetch(`${base}synthdefs/${d.name}.scsyndef`)).arrayBuffer());
      instruments.set(d.name, d);
    }));
    return new EmpiInstruments(engine, sonic, mod.SuperSonic.osc, lane, instruments);
  }

  /** The instrument for a genre: its own tuning (`t_subline_trap`) when it has one, else the shared one. */
  forGenre(base: string, genre: string): string { return this.instruments.has(`${base}_${genre}`) ? `${base}_${genre}` : base; }

  /**
   * Play an instrument. `note` (MIDI) sets `freq`; other controls by name. Returns the AudioContext
   * time it sounds at, or null when asked for a bar while the transport is stopped.
   */
  async play(name: string, opts: { note?: number; when?: When; [control: string]: unknown } = {}): Promise<number | null> {
    if (!this.instruments.has(name)) throw new Error(`EMPI has no instrument ${name}`);
    const { note, when = 'now', ...controls } = opts;
    const args: unknown[] = [name, -1, 0, 0];
    if (note != null) args.push('freq', midiHz(note));
    for (const [k, v] of Object.entries(controls)) if (typeof v === 'number') args.push(k, v);
    if (when === 'now') { this.sonic.sendOSC(this.osc.encodeMessage('/s_new', args)); return this.engine.ctx.currentTime; }
    const w = await this.engine.when(when === 'next-bar' ? {} : when);
    if (w.at == null) return null;
    // NTP = when the context started + context time: the bundle lands on that sample.
    this.sonic.sendOSC(this.osc.encodeSingleBundle(this.sonic.initTime + w.at, '/s_new', args));
    return w.at;
  }
}
