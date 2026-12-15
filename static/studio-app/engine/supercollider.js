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
