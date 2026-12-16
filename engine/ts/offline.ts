// EMPI Studio Engine — offline: the same engine mixing a whole song without a browser (Node on the
// render worker), so a render and the Studio mix the same stems with the same code and settings.

import { EngineCore } from './core.ts';
import type { RampSpec } from './core.ts';
import { toParams, moveFrames, MASTER, REVERB, DELAY } from './mixspec.ts';
import type { MixSpec } from './mixspec.ts';

export interface OfflineLane { name: string; data: Float32Array } // interleaved stereo

export interface OfflineResult { frames: number; mix: Float32Array; taps: Record<string, Float32Array> | null }

/**
 * Mix `lanes` with `spec` at `sampleRate`. The render runs `tailSeconds` past the longest lane so
 * reverb and delay tails ring out. Deterministic: same inputs, same samples.
 */
export function mixOffline(module: WebAssembly.Module, sampleRate: number, lanes: OfflineLane[], spec: MixSpec,
  opts: { bpm?: number; ramps?: RampSpec[]; taps?: boolean; tailSeconds?: number; block?: number } = {}): OfflineResult {
  const core = new EngineCore(new WebAssembly.Instance(module, {}), sampleRate);
  const names = new Map<string, number>();
  let longest = 0;
  for (const l of lanes) {
    const buf = core.addBuffer(l.data); const i = core.addLane(); names.set(l.name, i);
    const frames = l.data.length >> 1; longest = Math.max(longest, frames);
    core.addClip(i, { buf, start: 0, len: frames });
  }
  core.tempo(opts.bpm ?? 120, opts.ramps ?? []);
  for (const [name,lane] of names) core.moves(lane,moveFrames(spec.automation?.[name],sampleRate));
  const at = (t: string) => (t === 'master' ? MASTER : t === 'reverb' ? REVERB : t === 'delay' ? DELAY : names.get(t));
  const apply = (target: string, s: object) => { const a = at(target); if (a !== undefined) for (const [id, v] of toParams(s, (n) => names.get(n))) core.param(a, id, v); };
  for (const [name, s] of Object.entries(spec.lanes ?? {})) if (names.has(name)) apply(name, s);
  for (const t of ['reverb', 'delay', 'master'] as const) if (spec[t]) apply(t, spec[t]!);
  const frames = longest + Math.round((opts.tailSeconds ?? 2) * sampleRate);
  const mix = new Float32Array(frames * 2);
  const taps = opts.taps ? Object.fromEntries(lanes.map((l) => [l.name, new Float32Array(frames * 2)])) : null;
  if (taps) core.taps(true);
  core.play(true);
  const block = opts.block ?? 4096;
  for (let f = 0; f < frames; f += block) {
    const n = Math.min(block, frames - f);
    mix.set(core.process(n), f * 2);
    if (taps) for (const [name, i] of names) taps[name].set(core.tap(i, n), f * 2);
  }
  core.free();
  return { frames, mix, taps };
}
