// EMPI Studio Engine (AGPL-3.0-or-later). Built from engine/ts by engine/build.mjs; edit the .ts sources.
// EMPI Studio Engine — SuperCollider in the engine. scsynth (SuperSonic, in its own AudioWorklet)
// starts with the engine on the same AudioContext, so both run on one sample clock. Its output is a
// live lane of the engine (mixed, metered, muted, soloed), and EMPI's instruments, the same SynthDefs
// the offline renderer uses, are loaded at start from synthdefs/manifest.json.

                                                

                          
                        
                                                            
                                  
                            
                                                                                    
 
                                                                                                                                                                                                                               

                                                                                                                  
/** When a note sounds: now, the next bar (or a multiple of bars), or a given bar. */
                                                                            

const midiHz = (m        ) => 440 * Math.pow(2, (m - 69) / 12);

export class EmpiInstruments {
           lane        ;
           instruments                         ;
          sonic                ;
          osc                                       ;
          engine              ;

          constructor(engine              , sonic                , osc                                       , lane        , instruments                         ) {
    this.engine = engine; this.sonic = sonic; this.osc = osc; this.lane = lane; this.instruments = instruments;
  }

  /** Start scsynth on the engine's context and load every instrument in the manifest. */
  static async start(engine              , base = './engine/')                           {
    const mod = (await import(`${base}supersonic/supersonic.js`))                    ;
    const sonic = new mod.SuperSonic({ baseURL: `${base}supersonic/`, audioContext: engine.ctx, autoConnect: false, mode: 'postMessage' });
    await sonic.init();
    const lane = engine.live(sonic.node .input, 'empi');
    const manifest = await (await fetch(`${base}synthdefs/manifest.json`)).json();
    const instruments = new Map                    ();
    await Promise.all(manifest.synthdefs.map(async (d            ) => {
      await sonic.loadSynthDef(await (await fetch(`${base}synthdefs/${d.name}.scsyndef`)).arrayBuffer());
      instruments.set(d.name, d);
    }));
    return new EmpiInstruments(engine, sonic, mod.SuperSonic.osc, lane, instruments);
  }

  /** The instrument for a genre: its own tuning (`t_subline_trap`) when it has one, else the shared one. */
  forGenre(base        , genre        )         { return this.instruments.has(`${base}_${genre}`) ? `${base}_${genre}` : base; }

  /**
   * Play EMPI's live parts (empi_live_parts_v1: per lane, events in beats) in time with the
   * transport: a scheduler looks LOOKAHEAD_S ahead every TICK_MS and sends each note as a
   * timestamped bundle. Seeks re-cue. Returns a stop function.
   */
  playParts(parts                                                                                                                      , opts                       = {})             {
    const TICK_MS = 100; const LOOKAHEAD_S = 0.4;
    const evs = Object.entries(parts.lanes).filter(([l]) => !opts.lanes || opts.lanes.includes(l)).flatMap(([, e]) => e).sort((a, b) => a.beat - b.beat);
    const beatsPerSec = parts.bpm / 60;
    let cursor = 0; let lastS = -1; let busy = false;
    const seekTo = (beat        ) => { cursor = evs.findIndex((e) => e.beat >= beat); if (cursor < 0) cursor = evs.length; };
    const tick = async () => {
      if (busy) return; busy = true;
      try {
        const s = this.engine.state.seconds; const beatNow = s * beatsPerSec;
        if (lastS < 0 || s < lastS - 0.05 || s > lastS + 1) seekTo(beatNow); // started, looped back or jumped
        lastS = s;
        const until = beatNow + LOOKAHEAD_S * beatsPerSec; const batch = [];
        while (cursor < evs.length && evs[cursor].beat < until) batch.push(evs[cursor++]);
        if (!batch.length) return;
        const ats = await this.engine.whenMany(batch.map((e) => 1 + e.beat / 4));
        if (!ats) return;
        batch.forEach((e, i) => {
          const name = this.forGenre(e.def, parts.genre); if (!this.instruments.has(name)) return;
          const args            = [name, -1, 0, 0]; for (const [k, v] of Object.entries(e.args)) args.push(k, v);
          this.sonic.sendOSC(this.osc.encodeSingleBundle(this.sonic.initTime + Math.max(ats[i], this.engine.ctx.currentTime), '/s_new', args));
        });
      } finally { busy = false; }
    };
    const timer = setInterval(tick, TICK_MS); tick();
    return () => clearInterval(timer);
  }

  /**
   * Play an instrument. `note` (MIDI) sets `freq`; other controls by name. Returns the AudioContext
   * time it sounds at, or null when asked for a bar while the transport is stopped.
   */
  async play(name        , opts                                                             = {})                         {
    if (!this.instruments.has(name)) throw new Error(`EMPI has no instrument ${name}`);
    const { note, when = 'now', ...controls } = opts;
    const args            = [name, -1, 0, 0];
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
