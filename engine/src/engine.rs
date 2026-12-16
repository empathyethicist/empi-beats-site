//! The engine: buffers, lanes of clips on a sample-accurate timeline, a mixer, a transport, swaps
//! at bar boundaries with crossfades, and sampler voices. `process` renders one block (the
//! AudioWorklet asks for 128 frames at a time) into stereo output; everything is deterministic.

use crate::dsp::{Delay, Reverb};
use crate::mix::{self, Strip};
use crate::tempo::TempoMap;

/// Audio the engine plays: interleaved stereo f32 at the engine's sample rate.
pub struct Buffer { pub data: Vec<f32>, pub frames: usize }

/// A region of a buffer placed on a lane's timeline.
#[derive(Clone, Copy, Debug)]
pub struct Clip {
    pub buf: usize,
    /// Timeline frame where the clip starts.
    pub start: u64,
    /// Frame inside the buffer it starts from.
    pub offset: u64,
    pub len: u64,
    pub gain: f32,
    /// Equal-power fades, in frames.
    pub fade_in: u64,
    pub fade_out: u64,
}

pub struct Lane {
    pub clips: Vec<Clip>,
    pub gain: f32,
    pub mute: bool,
    pub solo: bool,
    pub peak: f32,
    pub rms: f32,
    /// The lane's channel strip (EQ, compressor, drive, duck, pan, sends).
    pub strip: Strip,
    pub automation: crate::automation::Automation,
}

/// A pending swap: from `at` the lane's clips become `clips`, the old fading out and the new in over
/// `xfade` frames; nothing of the new state sounds before `at` (the pre-boundary gate).
struct Swap { lane: usize, at: u64, xfade: u64, clips: Vec<Clip> }

/// A sampler voice: one buffer, pitched by a playback rate, with an attack/release envelope.
#[derive(Clone, Copy)]
struct Voice { buf: usize, pos: f64, rate: f64, gain: f32, lane: usize, age: u64, attack: u64, release_at: u64, release: u64, alive: bool }

pub struct Engine {
    pub sr: f64,
    pub buffers: Vec<Buffer>,
    pub lanes: Vec<Lane>,
    pub tempo: TempoMap,
    pub frame: u64,
    pub playing: bool,
    pub loop_range: Option<(u64, u64)>,
    swaps: Vec<Swap>,
    fading: Vec<(usize, Vec<Clip>, u64, u64)>, // (lane, old clips, from, until): the outgoing side of a swap
    voices: Vec<Voice>,
    pub out: Vec<f32>,
    /// f64 scratch the host fills (tempo ramps); aligned for f64 by construction.
    pub scratch: Vec<f64>,
    /// Live input ports for this block (interleaved stereo each): SuperCollider (SuperSonic), a WAM
    /// plugin, a mic. Port i plays on `input_lanes[i]`; live input sounds whether or not the
    /// transport runs.
    pub inputs: Vec<Vec<f32>>,
    pub input_lanes: Vec<Option<usize>>,
    /// The master bus strip, and the reverb and delay returns with their effects.
    pub master: Strip,
    pub fx: [Strip; 2],
    reverb: Reverb,
    delay: Delay,
    pub master_peak: f32,
    /// Per-lane taps (each lane after its strip, interleaved stereo, this block) when enabled: the
    /// ear's masking check and offline lane files.
    pub taps: Option<Vec<Vec<f32>>>,
}

/// Strip addresses: a lane index, or one of these.
pub const MASTER: i32 = -1;
pub const REVERB: i32 = -2;
pub const DELAY: i32 = -3;

#[inline]
fn eq_power(x: f32) -> (f32, f32) { let a = x.clamp(0.0, 1.0) * core::f32::consts::FRAC_PI_2; (a.cos(), a.sin()) }

impl Engine {
    pub fn new(sr: f64) -> Self {
        Engine { sr, buffers: Vec::new(), lanes: Vec::new(), tempo: TempoMap::new(120.0, &[]), frame: 0, playing: false,
            loop_range: None, swaps: Vec::new(), fading: Vec::new(), voices: Vec::new(), out: vec![0.0; 2 * 128], scratch: Vec::new(), inputs: Vec::new(), input_lanes: Vec::new(),
            master: Strip::new(sr as f32), fx: [Strip::new(sr as f32), Strip::new(sr as f32)], reverb: Reverb::new(sr as f32), delay: Delay::new(sr as f32), master_peak: 0.0, taps: None }
    }

    pub fn add_buffer(&mut self, frames: usize) -> usize { self.buffers.push(Buffer { data: vec![0.0; frames * 2], frames }); self.buffers.len() - 1 }
    pub fn add_lane(&mut self) -> usize { self.lanes.push(Lane { clips: Vec::new(), gain: 1.0, mute: false, solo: false, peak: 0.0, rms: 0.0, strip: Strip::new(self.sr as f32), automation: crate::automation::Automation::new(self.sr as f32) }); self.lanes.len() - 1 }

    pub fn seek(&mut self, frame: u64) { self.frame = frame; self.voices.clear(); for lane in &mut self.lanes { lane.automation.seek(frame); } }

    /// Schedule a swap of a lane's clips at the next boundary (bar, or every N bars) after `from`.
    pub fn swap_at_boundary(&mut self, lane: usize, from: u64, every_bars: f64, xfade: u64, clips: Vec<Clip>) -> u64 {
        let bar = self.tempo.next_boundary(from, self.sr, every_bars);
        let at = self.tempo.frame_of_bar(bar, self.sr);
        self.swaps.push(Swap { lane, at, xfade, clips });
        at
    }

    /// Trigger a sampler voice now (pitch in semitones from the buffer's own pitch).
    pub fn trigger(&mut self, buf: usize, lane: usize, semitones: f64, gain: f32, attack: u64, hold: u64, release: u64) {
        let rate = 2f64.powf(semitones / 12.0);
        self.voices.push(Voice { buf, pos: 0.0, rate, gain, lane, age: 0, attack, release_at: attack + hold, release, alive: true });
    }

    /// The strip at an address (lane index, MASTER, REVERB, DELAY).
    pub fn strip(&mut self, at: i32) -> Option<&mut Strip> {
        match at { MASTER => Some(&mut self.master), REVERB => Some(&mut self.fx[0]), DELAY => Some(&mut self.fx[1]), i if i >= 0 => self.lanes.get_mut(i as usize).map(|l| &mut l.strip), _ => None }
    }

    /// Set a mix parameter on a strip; the effect settings on the returns also reach their effect.
    pub fn set_param(&mut self, at: i32, id: usize, v: f32) {
        if let Some(st) = self.strip(at) { st.set(id, v); }
        if at == REVERB { self.reverb.size = self.fx[0].p[mix::REVERB_SIZE]; self.reverb.damp = self.fx[0].p[mix::REVERB_DAMP]; }
        if at == DELAY { self.delay.feedback = self.fx[1].p[mix::DELAY_FEEDBACK]; let hz = self.fx[1].p[mix::DELAY_TONE_HZ]; self.delay.set_tone(hz, self.sr as f32); }
    }

    fn clip_sample(&self, c: &Clip, t: u64) -> (f32, f32) {
        if t < c.start || t >= c.start + c.len { return (0.0, 0.0); }
        let i = t - c.start; let b = &self.buffers[c.buf]; let src = (c.offset + i) as usize;
        if src >= b.frames { return (0.0, 0.0); }
        let mut g = c.gain;
        if c.fade_in > 0 && i < c.fade_in { g *= eq_power(i as f32 / c.fade_in as f32).1; }
        let left = c.len - i;
        if c.fade_out > 0 && left <= c.fade_out { g *= eq_power(left as f32 / c.fade_out as f32).1; }
        (b.data[2 * src] * g, b.data[2 * src + 1] * g)
    }

    /// Render `n` frames into `self.out` (interleaved stereo).
    pub fn process(&mut self, n: usize) {
        if self.out.len() < 2 * n { self.out.resize(2 * n, 0.0); }
        for v in self.out[..2 * n].iter_mut() { *v = 0.0; }
        let any_solo = self.lanes.iter().any(|l| l.solo);
        let nl = self.lanes.len();
        let mut peak = vec![0.0f32; nl]; let mut sq = vec![0.0f32; nl]; let mut mpeak = 0.0f32;
        if let Some(t) = self.taps.as_mut() { t.resize(nl, Vec::new()); for v in t.iter_mut() { v.clear(); v.resize(2 * n, 0.0); } }
        // The delay follows the tempo map: its time in beats at the current tempo.
        let bpm = self.tempo.bpm_at_beat(self.tempo.beat_at_sec(self.frame as f64 / self.sr));
        self.delay.frames = (self.fx[1].p[mix::DELAY_BEATS] as f64 * 60.0 / bpm * self.sr) as f32;
        for k in 0..n {
            // Swaps that reach their boundary take effect on this exact frame.
            if self.playing {
                let t = self.frame;
                let due: Vec<usize> = (0..self.swaps.len()).filter(|&i| self.swaps[i].at <= t).collect();
                for &i in due.iter().rev() {
                    let s = self.swaps.remove(i);
                    let old = core::mem::replace(&mut self.lanes[s.lane].clips, s.clips);
                    self.fading.push((s.lane, old, s.at, s.at + s.xfade));
                    // the incoming clips fade in from the boundary
                    for c in self.lanes[s.lane].clips.iter_mut() { if c.start <= s.at && s.xfade > 0 { let into = s.at - c.start; c.fade_in = c.fade_in.max(into + s.xfade); } }
                }
                self.fading.retain(|f| t < f.3);
            }
            let (mut ol, mut or) = (0.0f32, 0.0f32); let (mut srv, mut sdl) = (0.0f32, 0.0f32);
            for li in 0..nl {
                let lane = &self.lanes[li];
                let audible = if any_solo { lane.solo } else { !lane.mute };
                let (mut l, mut r) = (0.0f32, 0.0f32);
                if self.playing {
                    let t = self.frame;
                    for c in &lane.clips { let (a, b) = self.clip_sample(c, t); l += a; r += b; }
                    for (fl, old, from, until) in &self.fading {
                        if *fl != li || t < *from || t >= *until { continue; }
                        let g = eq_power((t - from) as f32 / (until - from) as f32).0;
                        for c in old { let (a, b) = self.clip_sample(c, t); l += a * g; r += b * g; }
                    }
                }
                // sampler voices on this lane
                for v in self.voices.iter_mut().filter(|v| v.alive && v.lane == li) {
                    let b = &self.buffers[v.buf]; let i = v.pos as usize;
                    if i + 1 >= b.frames { v.alive = false; continue; }
                    let f = (v.pos - i as f64) as f32;
                    let env = if v.age < v.attack { v.age as f32 / v.attack.max(1) as f32 }
                        else if v.age >= v.release_at { 1.0 - ((v.age - v.release_at) as f32 / v.release.max(1) as f32) } else { 1.0 };
                    if env <= 0.0 { v.alive = false; continue; }
                    let s = |c: usize| b.data[2 * i + c] * (1.0 - f) + b.data[2 * (i + 1) + c] * f;
                    l += s(0) * env * v.gain; r += s(1) * env * v.gain;
                    v.pos += v.rate; v.age += 1;
                }
                for (port, lane) in self.input_lanes.iter().enumerate() {
                    if *lane == Some(li) { if let Some(buf) = self.inputs.get(port) { if 2 * k + 1 < buf.len() { l += buf[2 * k]; r += buf[2 * k + 1]; } } }
                }
                let trim = lane.gain;
                let level = |k: Option<usize>| k.and_then(|kl| self.lanes.get(kl)).map(|kl| kl.strip.key.env).unwrap_or(0.0);
                let key = level(lane.strip.duck_key());
                let mk = lane.strip.mid_keys(); let mid_keys = [level(mk[0]), level(mk[1])];
                let (l, r, room, echo) = self.lanes[li].automation.run(self.frame, l, r);
                let (l, r, rv, dl) = self.lanes[li].strip.run_keyed(l * trim, r * trim, key, mid_keys);
                let m = l.abs().max(r.abs()); if m > peak[li] { peak[li] = m; } sq[li] += 0.5 * (l * l + r * r);
                if let Some(t) = self.taps.as_mut() { t[li][2 * k] = l; t[li][2 * k + 1] = r; }
                if audible { ol += l; or += r; srv += rv * room; sdl += dl * echo; }
            }
            let (rl, rr) = self.reverb.run(srv, srv);
            let (al, ar, _, _) = self.fx[0].run(rl, rr, 0.0);
            let (dl, dr) = self.delay.run(sdl, sdl);
            let (bl, br, _, _) = self.fx[1].run(dl, dr, 0.0);
            let (ml, mr, _, _) = self.master.run(ol + al + bl, or + ar + br, 0.0);
            mpeak = mpeak.max(ml.abs().max(mr.abs()));
            self.out[2 * k] = ml; self.out[2 * k + 1] = mr;
            if self.playing {
                self.frame += 1;
                if let Some((a, b)) = self.loop_range { if self.frame >= b { self.frame = a; } }
            }
        }
        self.voices.retain(|v| v.alive);
        self.master_peak = mpeak;
        for li in 0..nl { let l = &mut self.lanes[li]; l.peak = peak[li]; l.rms = (sq[li] / n.max(1) as f32).sqrt(); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn engine_with_click(sr: f64) -> (Engine, usize) {
        let mut e = Engine::new(sr);
        let b = e.add_buffer(1000);
        for i in 0..1000 { e.buffers[b].data[2 * i] = 1.0; e.buffers[b].data[2 * i + 1] = 1.0; }
        (e, b)
    }

    #[test]
    fn a_clip_starts_on_its_exact_frame() {
        let (mut e, b) = engine_with_click(48000.0);
        let l = e.add_lane();
        e.lanes[l].clips.push(Clip { buf: b, start: 300, offset: 0, len: 100, gain: 0.5, fade_in: 0, fade_out: 0 });
        e.playing = true; e.process(128); e.process(128); e.process(128);
        // frames 256..383 are block 3; the clip starts at 300 → index 44 in that block
        assert_eq!(e.out[2 * 43], 0.0); assert_eq!(e.out[2 * 44], 0.5);
    }

    #[test]
    fn mute_solo_and_meters() {
        let (mut e, b) = engine_with_click(48000.0);
        let a = e.add_lane(); let c = e.add_lane();
        for l in [a, c] { e.lanes[l].clips.push(Clip { buf: b, start: 0, offset: 0, len: 500, gain: 1.0, fade_in: 0, fade_out: 0 }); }
        e.playing = true; e.process(64); assert_eq!(e.out[0], 2.0);
        e.lanes[a].mute = true; e.process(64); assert_eq!(e.out[0], 1.0);
        e.lanes[a].mute = false; e.lanes[c].solo = true; e.process(64); assert_eq!(e.out[0], 1.0);
        assert!((e.lanes[a].peak - 1.0).abs() < 1e-6, "a muted or unsoloed lane still meters");
    }

    #[test]
    fn a_swap_waits_for_its_bar_then_crossfades() {
        let sr = 1000.0; // 120 bpm: one bar = 2000 frames
        let mut e = Engine::new(sr);
        let old = e.add_buffer(10000); let new = e.add_buffer(10000);
        for i in 0..10000 { e.buffers[old].data[2 * i] = 1.0; e.buffers[new].data[2 * i] = -1.0; }
        let l = e.add_lane();
        e.lanes[l].clips.push(Clip { buf: old, start: 0, offset: 0, len: 10000, gain: 1.0, fade_in: 0, fade_out: 0 });
        let at = e.swap_at_boundary(l, 2500, 1.0, 500, vec![Clip { buf: new, start: 0, offset: 0, len: 10000, gain: 1.0, fade_in: 0, fade_out: 0 }]);
        assert_eq!(at, 4000, "the next bar after 2.5 s is bar 3 at 4 s");
        e.playing = true;
        let mut outs = Vec::new();
        for _ in 0..50 { e.process(100); outs.extend(e.out[..200].iter().step_by(2).copied()); }
        assert_eq!(outs[3999], 1.0, "nothing of the new sound before the boundary");
        assert!(outs[4250] < 0.5 && outs[4250] > -0.5, "inside the crossfade both play");
        assert!((outs[4600] + 1.0).abs() < 1e-6, "after it only the new sound");
    }

    #[test]
    fn loop_and_seek() {
        let (mut e, b) = engine_with_click(48000.0);
        let l = e.add_lane(); e.lanes[l].clips.push(Clip { buf: b, start: 0, offset: 0, len: 1000, gain: 1.0, fade_in: 0, fade_out: 0 });
        e.loop_range = Some((100, 200)); e.seek(150); e.playing = true; e.process(100);
        assert_eq!(e.frame, 150, "50 frames to the end, wrap to 100, 50 more");
    }

    #[test]
    fn live_input_plays_on_its_lane_even_when_stopped() {
        let mut e = Engine::new(48000.0);
        let a = e.add_lane(); let b = e.add_lane();
        e.input_lanes = vec![None, Some(b)]; e.inputs = vec![vec![9.0; 16], vec![0.25; 2 * 8]];
        e.process(8);
        assert_eq!(e.out[0], 0.25);
        assert!((e.lanes[b].peak - 0.25).abs() < 1e-6 && e.lanes[a].peak == 0.0);
        e.lanes[b].mute = true; e.process(8); assert_eq!(e.out[0], 0.0, "mute applies to live input; an unrouted port is silent");
    }

    #[test]
    fn the_mix_strip_master_and_sidechain() {
        let (mut e, b) = engine_with_click(48000.0);
        let kick = e.add_lane(); let bass = e.add_lane();
        for l in [kick, bass] { e.lanes[l].clips.push(Clip { buf: b, start: 0, len: 1000, gain: 0.5, offset: 0, fade_in: 0, fade_out: 0 }); }
        e.playing = true; e.process(400);
        assert!((e.out[2 * 399] - 1.0).abs() < 1e-3, "flat strips sum at unity");
        e.set_param(bass as i32, mix::DUCK_KEY, kick as f32); e.set_param(bass as i32, mix::DUCK_DB, 12.0);
        e.process(400);
        assert!(e.out[2 * 399] < 0.75, "the bass ducks under the kick");
        e.set_param(MASTER, mix::CLIP_ON, 1.0); e.set_param(MASTER, mix::CLIP_DB, -6.0); e.set_param(MASTER, mix::GAIN_DB, 12.0);
        e.process(199);
        assert!(e.out[2 * 198] <= crate::dsp::db(-6.0) + 1e-4 && e.master_peak <= crate::dsp::db(-6.0) + 1e-4, "the master clipper holds its ceiling");
    }

    #[test]
    fn sends_reach_the_reverb_and_a_tempo_synced_delay() {
        let mut e = Engine::new(1000.0); // 120 bpm: a beat is 500 frames
        let b = e.add_buffer(10); for i in 0..10 { e.buffers[b].data[2 * i] = 1.0; e.buffers[b].data[2 * i + 1] = 1.0; }
        let l = e.add_lane(); e.lanes[l].clips.push(Clip { buf: b, start: 100, len: 1, gain: 1.0, offset: 0, fade_in: 0, fade_out: 0 });
        e.set_param(l as i32, mix::SEND_DELAY, 1.0); e.set_param(DELAY, mix::DELAY_BEATS, 1.0); e.set_param(DELAY, mix::DELAY_FEEDBACK, 0.0);
        e.playing = true; let mut out = Vec::new();
        for _ in 0..8 { e.process(100); out.extend(e.out[..200].iter().step_by(2).copied()); }
        assert!(out[100] > 0.9, "the dry hit");
        assert!(out[101..599].iter().all(|v| v.abs() < 1e-6), "silence until the echo");
        let echo = (598..603).map(|i| out[i]).fold(0.0f32, f32::max);
        assert!(echo > 0.9, "the echo one beat (500 frames) after the hit");
    }

    #[test]
    fn taps_carry_each_lane_after_its_strip() {
        let mut e = Engine::new(48000.0);
        let b = e.add_buffer(20000); for v in e.buffers[b].data.iter_mut() { *v = 1.0; }
        let a = e.add_lane(); let c = e.add_lane();
        for l in [a, c] { e.lanes[l].clips.push(Clip { buf: b, start: 0, len: 20000, gain: 1.0, offset: 0, fade_in: 0, fade_out: 0 }); }
        e.set_param(c as i32, mix::GAIN_DB, -6.0); e.lanes[c].mute = true; e.taps = Some(Vec::new()); e.playing = true;
        e.process(10000); e.process(64);
        let t = e.taps.as_ref().unwrap();
        assert!((t[a][0] - 1.0).abs() < 1e-4);
        assert!((t[c][0] - crate::dsp::db(-6.0)).abs() < 1e-3, "post-fader, and tapped even when muted");
        assert!((e.out[0] - 1.0).abs() < 1e-4, "the muted lane stays out of the mix");
    }

    #[test]
    fn a_dynamic_eq_band_cuts_only_while_its_key_plays() {
        let sr = 48000.0; let mut e = Engine::new(sr);
        let n = 96000; let tone = e.add_buffer(n);
        for i in 0..n { let v = (2.0 * core::f32::consts::PI * 1000.0 * i as f32 / sr as f32).sin() * 0.5; e.buffers[tone].data[2 * i] = v; e.buffers[tone].data[2 * i + 1] = v; }
        let click = e.add_buffer(n); for i in 0..n / 2 { e.buffers[click].data[2 * i] = 0.5; e.buffers[click].data[2 * i + 1] = 0.5; } // key plays the first second only
        let chords = e.add_lane(); let lead = e.add_lane();
        e.lanes[chords].clips.push(Clip { buf: tone, start: 0, len: n as u64, gain: 1.0, offset: 0, fade_in: 0, fade_out: 0 });
        e.lanes[lead].clips.push(Clip { buf: click, start: 0, len: n as u64, gain: 1.0, offset: 0, fade_in: 0, fade_out: 0 });
        e.set_param(chords as i32, mix::MID_HZ, 1000.0); e.set_param(chords as i32, mix::MID_Q, 1.0); e.set_param(chords as i32, mix::MID_DB, -12.0);
        e.set_param(chords as i32, mix::MID_KEY, lead as f32);
        e.taps = Some(Vec::new()); e.playing = true;
        let mut peak_on = 0.0f32; let mut peak_off = 0.0f32;
        for b in 0..(n / 128) { e.process(128); let t = &e.taps.as_ref().unwrap()[chords]; let m = t.iter().fold(0.0f32, |a, v| a.max(v.abs()));
            if (200..300).contains(&b) { peak_on = peak_on.max(m); } if (600..700).contains(&b) { peak_off = peak_off.max(m); } }
        assert!(peak_on < 0.5 * crate::dsp::db(-9.0), "cut while the lead plays ({peak_on})");
        assert!(peak_off > 0.5 * crate::dsp::db(-1.0), "flat when the lead is silent ({peak_off})");
    }

    #[test]
    fn a_sampler_voice_plays_pitched() {
        let mut e = Engine::new(48000.0);
        let b = e.add_buffer(1000);
        for i in 0..1000 { e.buffers[b].data[2 * i] = i as f32; e.buffers[b].data[2 * i + 1] = i as f32; }
        let l = e.add_lane();
        e.trigger(b, l, 12.0, 1.0, 0, 100000, 10);
        e.process(4);
        assert_eq!(&e.out[..8], &[0.0, 0.0, 2.0, 2.0, 4.0, 4.0, 6.0, 6.0], "an octave up reads two frames per frame");
    }
}
