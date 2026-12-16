// EMPI Studio Engine — the mix spec (empi_mix_v1): every channel-strip setting by name. The same
// names address lanes, the reverb and delay returns and the master bus, in the engine (live) and in
// a saved mix (a project's record), so a mix is data EMPI and the Founder can both read and change.

/** Parameter ids, matching engine/src/mix.rs. */
export const PARAM = {
  gainDb: 0, pan: 1, hpHz: 2, lowDb: 3, lowHz: 4, midDb: 5, midHz: 6, midQ: 7, highDb: 8, highHz: 9,
  compThresholdDb: 10, compRatio: 11, compAttackMs: 12, compReleaseMs: 13, compMakeupDb: 14, driveDb: 15,
  sendReverb: 16, sendDelay: 17, duckKey: 18, duckDb: 19, duckReleaseMs: 20, clip: 21, clipDb: 22,
  reverbSize: 23, reverbDamp: 24, delayBeats: 25, delayFeedback: 26, delayToneHz: 27, mid2Db: 28, mid2Hz: 29, mid2Q: 30,
  midKey: 31, mid2Key: 32, dynReleaseMs: 33,
} as const;

export type ParamName = keyof typeof PARAM;
/** One strip's settings; `duckKey` names the lane it ducks under, `clip` turns the clipper on. */
export type Strip = Partial<Record<Exclude<ParamName, 'duckKey' | 'midKey' | 'mid2Key' | 'clip'>, number>> & {
  duckKey?: string | null; midKey?: string | null; mid2Key?: string | null; clip?: boolean;
  /** Reserved for immersive delivery (Dolby Atmos ADM BWF: beds/objects, binaural render mode); the
   * stereo engine carries these and does not render them yet. */
  position?: { azimuth: number; elevation: number; distance: number }; binaural?: 'off' | 'near' | 'mid' | 'far';
};
/** Fields a strip may carry that the stereo engine does not render. */
export const RESERVED = ['position', 'binaural'];

/** Attack, hold and return to the lane's existing settings. The filter
 * is the wet share of a 1.4 kHz low pass. Other values multiply the
 * current stereo side and send levels. The dry master stays independent. */
export interface Move {
  seconds: [number, number, number, number];
  filter?: number; width?: number; reverb?: number; delay?: number;
}

export function moveFrames(moves: Move[] = [], sr: number): number[][] {
  if (!Array.isArray(moves) || moves.length > 128) throw Error('Invalid move count');
  let end = 0;
  return moves.map(({ seconds, filter = 0, width = 1, reverb = 1, delay = 1 }) => {
    if (!Array.isArray(seconds) || seconds.length !== 4 || !seconds.every(Number.isFinite)) throw Error('Invalid move times');
    const [a,b,c,d] = seconds.map(s => Math.round(s*sr));
    if (!(a >= end && a < b && b <= c && c < d && d <= 0xffffffff)) throw Error('Overlapping or invalid move');
    if (![filter,width,reverb,delay].every(v => Number.isFinite(v) && v >= 0) ||
        filter > 1 || width > 1.25 || reverb > 2 || delay > 2) throw Error('Invalid move amount');
    end = d;
    return [a,b,c,d,filter,width,reverb,delay];
  });
}

export interface MixSpec {
  schema: 'empi_mix_v1';
  lanes?: Record<string, Strip>;
  automation?: Record<string, Move[]>;
  reverb?: Strip;
  delay?: Strip;
  master?: Strip;
}

/** Strip addresses in the engine. */
export const MASTER = -1, REVERB = -2, DELAY = -3;

/** A strip's settings as (id, value) pairs, resolving a ducking key's lane name to its index. */
export function toParams(s: Strip, laneIndex: (name: string) => number | undefined): [number, number][] {
  const out: [number, number][] = [];
  for (const [k, v] of Object.entries(s)) {
    if (RESERVED.includes(k)) continue;
    if (!(k in PARAM)) throw new Error(`no mix setting ${k}`);
    const id = PARAM[k as ParamName];
    if (k === 'duckKey' || k === 'midKey' || k === 'mid2Key') { const i = v == null ? -1 : laneIndex(String(v)); if (i === undefined) throw new Error(`no lane ${v} to duck under`); out.push([id, i]); }
    else if (k === 'clip') out.push([id, v ? 1 : 0]);
    else if (typeof v === 'number' && Number.isFinite(v)) out.push([id, v]);
    else throw new Error(`${k} must be a number`);
  }
  return out;
}
