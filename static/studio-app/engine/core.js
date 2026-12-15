// EMPI Studio Engine (AGPL-3.0-or-later). Built from engine/ts by engine/build.mjs; edit the .ts sources.
// EMPI Studio Engine — the typed wrapper over the wasm core. Shared by the AudioWorklet (where it
// renders audio) and by tests (where it renders offline), so both run the same code.

                          
                             
                              
                            
                                                    
                                                 
                                  
                                                                                                                                                      
                                                                                    
                                                            
                                                
                                                     
                                                  
                                           
                               
                                                        
                                                                                                                                                     
                                                                                                                                          
                                            
                                                            
                                                              
                                                   
                                                 
                                                                    
                                                                
                                        
                                               
 

/** A clip on a lane, in frames at the engine's sample rate. */
                                                                                                                                        
/** A tempo change: from bar `atBar` (0-based) to `toBpm` over `overBars` (0 = a step). */
                                                                            

export class EngineCore {
           x         ;
           sr        ;
          e        ;
          lanes = 0;

  constructor(instance                      , sampleRate        ) {
    this.x = instance.exports                      ;
    this.sr = sampleRate;
    this.e = this.x.ese_new(sampleRate);
  }

  /** Copy interleaved stereo audio into the engine; returns its buffer id. */
  addBuffer(interleaved              )         {
    const frames = interleaved.length >> 1;
    const id = this.x.ese_add_buffer(this.e, frames);
    // Views are taken after the allocation: growing wasm memory replaces its ArrayBuffer.
    const ptr = this.x.ese_buffer_ptr(this.e, id);
    new Float32Array(this.x.memory.buffer, ptr, frames * 2).set(interleaved);
    return id;
  }

  addLane()         { this.lanes += 1; return this.x.ese_add_lane(this.e); }
  get laneCount()         { return this.lanes; }

  addClip(lane        , c          )       {
    this.x.ese_add_clip(this.e, lane, c.buf, c.start, c.offset ?? 0, c.len, c.gain ?? 1, c.fadeIn ?? 0, c.fadeOut ?? 0);
  }

  setLane(lane        , gain        , mute         , solo         )       { this.x.ese_lane(this.e, lane, gain, mute ? 1 : 0, solo ? 1 : 0); }

  tempo(bpm        , ramps             = [])       {
    const ptr = this.x.ese_scratch_f64(this.e, ramps.length * 3);
    const f64 = new Float64Array(this.x.memory.buffer, ptr, ramps.length * 3);
    ramps.forEach((r, i) => { f64[3 * i] = r.atBar; f64[3 * i + 1] = r.toBpm; f64[3 * i + 2] = r.overBars; });
    this.x.ese_tempo(this.e, bpm, ramps.length);
  }

  play(on         )       { this.x.ese_transport(this.e, on ? 1 : 0); }
  seek(frame        )       { this.x.ese_seek(this.e, frame); }
  get frame()         { return this.x.ese_frame(this.e); }
  loop(start        , end        )       { this.x.ese_loop(this.e, start, end); }

  /** Swap a lane to a new clip at the next bar (or phrase of `everyBars`); returns the landing frame. */
  swap(lane        , everyBars        , xfade        , c          )         {
    return this.x.ese_swap(this.e, lane, everyBars, xfade, c.buf, c.start, c.offset ?? 0, c.len, c.gain ?? 1);
  }

  trigger(buf        , lane        , semitones = 0, gain = 1, attack = 64, hold = 1e9, release = 256)       {
    this.x.ese_trigger(this.e, buf, lane, semitones, gain, attack, hold, release);
  }

  meter(lane        )                                { return { peak: this.x.ese_meter(this.e, lane, 0), rms: this.x.ese_meter(this.e, lane, 1) }; }

  /** Route live input port `port` (SuperCollider, a WAM plugin, a mic) to a lane; -1 turns it off. */
  inputLane(port        , lane        )       { this.x.ese_input_lane(this.e, port, lane); }

  /** Stage `n` frames of live input on `port` (left, right) for the next `process`. */
  input(port        , left              , right              , n        )       {
    const ptr = this.x.ese_input_ptr(this.e, port, n); // may grow memory: take the buffer after it
    const v = new Float32Array(this.x.memory.buffer, ptr, n * 2);
    for (let i = 0; i < n; i++) { v[2 * i] = left[i] ?? 0; v[2 * i + 1] = right[i] ?? 0; }
  }

  /** Set mix parameter `id` on a strip: a lane index, -1 master, -2 reverb, -3 delay. */
  param(at        , id        , value        )       { this.x.ese_param(this.e, at, id, value); }
  /** Compressor gain reduction (dB) on a strip. */
  reduction(at        )         { return this.x.ese_strip_meter(this.e, at, 0); }
  get masterPeak()         { return this.x.ese_strip_meter(this.e, -1, 1); }

  /** Per-lane taps (each lane after its strip) for every block from now on. */
  taps(on         )       { this.x.ese_taps(this.e, on ? 1 : 0); }
  /** A lane's tap for the last block of `n` frames (interleaved view, valid until the next call). */
  tap(lane        , n        )               { const ptr = this.x.ese_tap_ptr(this.e, lane); return new Float32Array(this.x.memory.buffer, ptr, n * 2); }

  frameOfBar(bar        )         { return this.x.ese_frame_of_bar(this.e, bar); }
  nextBar(every = 1)         { return this.x.ese_next_bar(this.e, every); }

  /** Render `n` frames; returns an interleaved stereo view (valid until the next call). */
  process(n        )               {
    // Processing may grow wasm memory (new taps, a bigger block): take the buffer after the call.
    const ptr = this.x.ese_process(this.e, n);
    return new Float32Array(this.x.memory.buffer, ptr, n * 2);
  }

  free()       { this.x.ese_free(this.e); this.e = 0; }
}
