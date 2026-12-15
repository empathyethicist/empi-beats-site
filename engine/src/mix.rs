//! The channel strip every lane, effect return and the master bus run through, addressed by one
//! numbered parameter set (the same names the mix spec uses; see ../ts/mixspec.ts).
//! Order: high-pass → low shelf → mid peak → second mid peak → high shelf → compressor → drive → sidechain duck →
//! fader → clipper → pan. Sends are post-fader.

use crate::dsp::{self, Biquad, Comp, Follower, Kind, Smooth};

pub const GAIN_DB: usize = 0;
pub const PAN: usize = 1;
pub const HP_HZ: usize = 2;
pub const LOW_DB: usize = 3;
pub const LOW_HZ: usize = 4;
pub const MID_DB: usize = 5;
pub const MID_HZ: usize = 6;
pub const MID_Q: usize = 7;
pub const HIGH_DB: usize = 8;
pub const HIGH_HZ: usize = 9;
pub const COMP_THRESHOLD_DB: usize = 10;
pub const COMP_RATIO: usize = 11;
pub const COMP_ATTACK_MS: usize = 12;
pub const COMP_RELEASE_MS: usize = 13;
pub const COMP_MAKEUP_DB: usize = 14;
pub const DRIVE_DB: usize = 15;
pub const SEND_REVERB: usize = 16;
pub const SEND_DELAY: usize = 17;
pub const DUCK_KEY: usize = 18;
pub const DUCK_DB: usize = 19;
pub const DUCK_RELEASE_MS: usize = 20;
pub const CLIP_ON: usize = 21;
pub const CLIP_DB: usize = 22;
pub const REVERB_SIZE: usize = 23;
pub const REVERB_DAMP: usize = 24;
pub const DELAY_BEATS: usize = 25;
pub const DELAY_FEEDBACK: usize = 26;
pub const DELAY_TONE_HZ: usize = 27;
pub const MID2_DB: usize = 28;
pub const MID2_HZ: usize = 29;
pub const MID2_Q: usize = 30;
/// Dynamic EQ: a mid band keyed to a lane cuts (or boosts) only while that lane plays.
pub const MID_KEY: usize = 31;
pub const MID2_KEY: usize = 32;
pub const DYN_RELEASE_MS: usize = 33;
pub const NPARAM: usize = 34;

pub const DEFAULTS: [f32; NPARAM] = [
    0.0, 0.0, 0.0, 0.0, 120.0, 0.0, 1000.0, 1.0, 0.0, 8000.0, // gain, pan, hp, low, mid, high
    0.0, 1.0, 10.0, 120.0, 0.0, 0.0,                          // compressor, drive
    0.0, 0.0, -1.0, 0.0, 120.0, 0.0, -0.3,                    // sends, duck, clip
    0.5, 0.5, 0.75, 0.35, 6000.0,                             // reverb, delay
    0.0, 2500.0, 1.0,                                         // second mid
    -1.0, -1.0, 150.0,                                        // dynamic EQ keys, release
];

pub struct Strip {
    pub p: [f32; NPARAM],
    hp: Biquad, low: Biquad, mid: Biquad, mid2: Biquad, high: Biquad,
    pub comp: Comp,
    gain: Smooth, pan: Smooth, send_rv: Smooth, send_dl: Smooth,
    /// This strip's own level, for strips that key from it.
    pub key: Follower,
    duck: Follower,
    dyn_mid: Follower,
    dyn_mid2: Follower,
    /// Applied gains of the dynamic mid bands (dB) and a sample counter for coefficient updates.
    dyn_at: [f32; 2],
    tick: u32,
    sr: f32,
}

impl Strip {
    pub fn new(sr: f32) -> Self {
        let mut s = Strip { p: DEFAULTS, hp: Biquad::default(), low: Biquad::default(), mid: Biquad::default(), mid2: Biquad::default(), high: Biquad::default(),
            comp: Comp::default(), gain: Smooth::new(1.0, sr), pan: Smooth::new(0.0, sr), send_rv: Smooth::new(0.0, sr), send_dl: Smooth::new(0.0, sr),
            key: Follower::default(), duck: Follower::default(), dyn_mid: Follower::default(), dyn_mid2: Follower::default(), dyn_at: [0.0; 2], tick: 0, sr };
        s.key.times(1.0, 80.0, sr);
        for i in 0..NPARAM { s.apply(i); }
        s
    }

    pub fn set(&mut self, id: usize, v: f32) { if id < NPARAM && v.is_finite() { self.p[id] = v; self.apply(id); } }

    fn apply(&mut self, id: usize) {
        let (p, sr) = (self.p, self.sr);
        match id {
            GAIN_DB => self.gain.target = dsp::db(p[GAIN_DB]),
            PAN => self.pan.target = p[PAN].clamp(-1.0, 1.0),
            HP_HZ => self.hp.set(Kind::HighPass, p[HP_HZ], 0.707, 0.0, sr),
            LOW_DB | LOW_HZ => self.low.set(Kind::LowShelf, p[LOW_HZ], 0.707, p[LOW_DB], sr),
            MID_DB | MID_HZ | MID_Q | MID_KEY => { let g = if p[MID_KEY] >= 0.0 { self.dyn_at[0] } else { p[MID_DB] }; self.mid.set(Kind::Peak, p[MID_HZ], p[MID_Q], g, sr) }
            MID2_DB | MID2_HZ | MID2_Q | MID2_KEY => { let g = if p[MID2_KEY] >= 0.0 { self.dyn_at[1] } else { p[MID2_DB] }; self.mid2.set(Kind::Peak, p[MID2_HZ], p[MID2_Q], g, sr) }
            HIGH_DB | HIGH_HZ => self.high.set(Kind::HighShelf, p[HIGH_HZ], 0.707, p[HIGH_DB], sr),
            COMP_THRESHOLD_DB => self.comp.threshold = p[COMP_THRESHOLD_DB],
            COMP_RATIO => self.comp.ratio = p[COMP_RATIO].max(1.0),
            COMP_ATTACK_MS | COMP_RELEASE_MS => self.comp.times(p[COMP_ATTACK_MS], p[COMP_RELEASE_MS], sr),
            COMP_MAKEUP_DB => self.comp.makeup = p[COMP_MAKEUP_DB],
            SEND_REVERB => self.send_rv.target = p[SEND_REVERB].clamp(0.0, 1.0),
            SEND_DELAY => self.send_dl.target = p[SEND_DELAY].clamp(0.0, 1.0),
            DUCK_RELEASE_MS => self.duck.times(1.0, p[DUCK_RELEASE_MS], sr),
            DYN_RELEASE_MS => { self.dyn_mid.times(5.0, p[DYN_RELEASE_MS], sr); self.dyn_mid2.times(5.0, p[DYN_RELEASE_MS], sr); }
            _ => {}
        }
    }

    /// The lanes keying this strip's dynamic mid bands, if any.
    pub fn mid_keys(&self) -> [Option<usize>; 2] {
        let k = |i: usize| if self.p[i] >= 0.0 { Some(self.p[i] as usize) } else { None };
        [k(MID_KEY), k(MID2_KEY)]
    }

    /// The lane this strip ducks under, if any.
    pub fn duck_key(&self) -> Option<usize> { if self.p[DUCK_KEY] >= 0.0 && self.p[DUCK_DB] > 0.0 { Some(self.p[DUCK_KEY] as usize) } else { None } }

    /// Process one stereo sample. `key` is the ducking key's level (0 when not ducking).
    /// Returns (left, right, reverb send, delay send) — sends are mono-summed.
    #[inline]
    pub fn run(&mut self, l: f32, r: f32, key: f32) -> (f32, f32, f32, f32) { self.run_keyed(l, r, key, [0.0, 0.0]) }

    /// As `run`, with the levels of the lanes keying the dynamic mid bands.
    #[inline]
    pub fn run_keyed(&mut self, l: f32, r: f32, key: f32, mid_keys: [f32; 2]) -> (f32, f32, f32, f32) {
        // Dynamic mid bands: the band's gain follows its key (full depth at about half scale);
        // coefficients update every 32 samples and only when the gain moved.
        if self.p[MID_KEY] >= 0.0 || self.p[MID2_KEY] >= 0.0 {
            let e0 = self.dyn_mid.run((mid_keys[0] * 2.0).min(1.0)); let e1 = self.dyn_mid2.run((mid_keys[1] * 2.0).min(1.0));
            self.tick = self.tick.wrapping_add(1);
            if self.tick % 32 == 0 {
                let (p, sr) = (self.p, self.sr);
                if p[MID_KEY] >= 0.0 { let g = p[MID_DB] * e0; if (g - self.dyn_at[0]).abs() > 0.05 { self.mid.set(Kind::Peak, p[MID_HZ], p[MID_Q], g, sr); self.dyn_at[0] = g; } }
                if p[MID2_KEY] >= 0.0 { let g = p[MID2_DB] * e1; if (g - self.dyn_at[1]).abs() > 0.05 { self.mid2.set(Kind::Peak, p[MID2_HZ], p[MID2_Q], g, sr); self.dyn_at[1] = g; } }
            }
        }
        let mut x = [l, r];
        for (ch, v) in x.iter_mut().enumerate() { *v = self.high.run(ch, self.mid2.run(ch, self.mid.run(ch, self.low.run(ch, self.hp.run(ch, *v))))); }
        self.key.run(x[0].abs().max(x[1].abs()));
        let cg = self.comp.gain(x[0].abs().max(x[1].abs()));
        let pre = dsp::db(self.p[DRIVE_DB]);
        // Ducking: the key at about half scale takes the full depth.
        let duck = if self.p[DUCK_DB] > 0.0 { dsp::db(-self.p[DUCK_DB] * self.duck.run((key * 2.0).min(1.0))) } else { 1.0 };
        let g = self.gain.next() * cg * duck;
        let clip_on = self.p[CLIP_ON] > 0.5; let ceiling = dsp::db(self.p[CLIP_DB]);
        for v in x.iter_mut() { *v = dsp::drive(*v, pre) * g; if clip_on { *v = dsp::clip(*v, ceiling); } }
        let (pl, pr) = dsp::pan(self.pan.next());
        let (ol, or) = (x[0] * pl, x[1] * pr);
        let mono = 0.5 * (ol + or);
        (ol, or, mono * self.send_rv.next(), mono * self.send_dl.next())
    }

    pub fn reduction_db(&self) -> f32 { self.comp.reduction_db() }
}
