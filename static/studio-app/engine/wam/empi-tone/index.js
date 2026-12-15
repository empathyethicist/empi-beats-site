// EMPI tone: the smallest Web Audio Module (WAM 2) — a sine with a gain — used to prove the EMPI
// Studio Engine's plugin slot end to end. A WAM is an ES module whose default export extends the
// SDK's WebAudioModule and builds its audio node.
import { WebAudioModule } from '../sdk.js';

export default class EmpiTone extends WebAudioModule {
  async createAudioNode() {
    const osc = new OscillatorNode(this.audioContext, { frequency: 220 });
    const out = new GainNode(this.audioContext, { gain: 0.3 });
    osc.connect(out); osc.start();
    return out;
  }
}
