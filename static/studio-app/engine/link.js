// EMPI Studio Engine (AGPL-3.0-or-later). Built from engine/ts by engine/build.mjs; edit the .ts sources.
// EMPI Studio Engine — Ableton Link through the EMPI Link bridge (bridge/link_bridge.py): the engine
// follows the session's tempo and keeps its transport phase-locked to the shared beat, so EMPI plays
// in time with other musicians' DAWs and apps; or it leads, setting the session tempo.

                                                

                                                                                                                           

const DRIFT_S = 0.03; // re-align when the transport is this far off the shared beat

export class LinkFollower {
  state                   = null;
  onState                                  = null;
          ws           ;
          engine              ;
          bpm = 0;

  constructor(engine              , url = 'ws://127.0.0.1:20809') {
    this.engine = engine;
    this.ws = new WebSocket(url);
    this.ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.type === 'link') this.follow(m); };
  }

          follow(m           )       {
    this.state = m;
    const e = this.engine;
    if (Math.abs(m.tempo - this.bpm) > 0.001) { this.bpm = m.tempo; e.tempo(m.tempo); }
    // The shared beat in seconds at the session tempo; the transport follows it.
    const want = (m.beat * 60) / m.tempo;
    if (Math.abs(e.state.seconds - want) > DRIFT_S) e.seek(want);
    if (this.onState) this.onState(m);
  }

  /** EMPI leads: set the session tempo for everyone in it. */
  setTempo(bpm        )       { this.ws.send(JSON.stringify({ type: 'tempo', bpm })); }
  /** Start or stop the session (start/stop sync). */
  play(on         )       { this.ws.send(JSON.stringify({ type: 'play', on })); }
  close()       { this.ws.close(); }
}
