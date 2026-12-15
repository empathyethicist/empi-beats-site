//! Mixing DSP: biquad EQ (RBJ cookbook), a feed-forward compressor, drive, an equal-power panner, a
//! clipper, sidechain ducking, and the two effect buses (a Freeverb reverb, a tempo-synced delay).
//! Everything is per-sample, deterministic and allocation-free after setup.

use core::f32::consts::PI;

#[inline]
pub fn db(x: f32) -> f32 { 10f32.powf(x / 20.0) }

/// Exponential smoothing coefficient for a time constant in ms.
#[inline]
pub fn coef(ms: f32, sr: f32) -> f32 { if ms <= 0.0 { 0.0 } else { (-1.0 / (ms * 0.001 * sr)).exp() } }

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind { HighPass, LowShelf, Peak, HighShelf, LowPass }

/// A stereo biquad (transposed direct form II). Bypassed when flat.
#[derive(Clone, Copy, Debug)]
pub struct Biquad { b0: f32, b1: f32, b2: f32, a1: f32, a2: f32, z: [[f32; 2]; 2], pub on: bool }

impl Default for Biquad { fn default() -> Self { Biquad { b0: 1.0, b1: 0.0, b2: 0.0, a1: 0.0, a2: 0.0, z: [[0.0; 2]; 2], on: false } } }

impl Biquad {
    pub fn set(&mut self, kind: Kind, hz: f32, q: f32, gain_db: f32, sr: f32) {
        let flat = match kind { Kind::HighPass | Kind::LowPass => hz <= 0.0, _ => gain_db.abs() < 1e-3 || hz <= 0.0 };
        if flat { self.on = false; return; }
        let w = 2.0 * PI * hz.min(sr * 0.49) / sr; let (s, c) = (w.sin(), w.cos());
        let a = db(gain_db / 2.0); let alpha = s / (2.0 * q.max(0.05));
        let (b0, b1, b2, a0, a1, a2) = match kind {
            Kind::HighPass => ((1.0 + c) / 2.0, -(1.0 + c), (1.0 + c) / 2.0, 1.0 + alpha, -2.0 * c, 1.0 - alpha),
            Kind::LowPass => ((1.0 - c) / 2.0, 1.0 - c, (1.0 - c) / 2.0, 1.0 + alpha, -2.0 * c, 1.0 - alpha),
            Kind::Peak => (1.0 + alpha * a, -2.0 * c, 1.0 - alpha * a, 1.0 + alpha / a, -2.0 * c, 1.0 - alpha / a),
            Kind::LowShelf => {
                let k = 2.0 * a.sqrt() * alpha;
                (a * ((a + 1.0) - (a - 1.0) * c + k), 2.0 * a * ((a - 1.0) - (a + 1.0) * c), a * ((a + 1.0) - (a - 1.0) * c - k),
                 (a + 1.0) + (a - 1.0) * c + k, -2.0 * ((a - 1.0) + (a + 1.0) * c), (a + 1.0) + (a - 1.0) * c - k)
            }
            Kind::HighShelf => {
                let k = 2.0 * a.sqrt() * alpha;
                (a * ((a + 1.0) + (a - 1.0) * c + k), -2.0 * a * ((a - 1.0) + (a + 1.0) * c), a * ((a + 1.0) + (a - 1.0) * c - k),
                 (a + 1.0) - (a - 1.0) * c + k, 2.0 * ((a - 1.0) - (a + 1.0) * c), (a + 1.0) - (a - 1.0) * c - k)
            }
        };
        self.b0 = b0 / a0; self.b1 = b1 / a0; self.b2 = b2 / a0; self.a1 = a1 / a0; self.a2 = a2 / a0; self.on = true;
    }

    #[inline]
    pub fn run(&mut self, ch: usize, x: f32) -> f32 {
        if !self.on { return x; }
        let z = &mut self.z[ch];
        let y = self.b0 * x + z[0];
        z[0] = self.b1 * x - self.a1 * y + z[1];
        z[1] = self.b2 * x - self.a2 * y;
        y
    }
}

/// Feed-forward compressor on the stereo-linked peak, soft knee, smoothed in dB.
#[derive(Clone, Copy, Debug)]
pub struct Comp { pub threshold: f32, pub ratio: f32, att: f32, rel: f32, pub makeup: f32, gr: f32 }

impl Default for Comp { fn default() -> Self { Comp { threshold: 0.0, ratio: 1.0, att: 0.0, rel: 0.0, makeup: 0.0, gr: 0.0 } } }

impl Comp {
    pub fn times(&mut self, attack_ms: f32, release_ms: f32, sr: f32) { self.att = coef(attack_ms, sr); self.rel = coef(release_ms, sr); }
    /// Gain (linear) for this sample, from the detector level `x` (linear peak).
    #[inline]
    pub fn gain(&mut self, x: f32) -> f32 {
        if self.ratio <= 1.0 { return db(self.makeup); }
        let lvl = 20.0 * x.max(1e-9).log10(); let over = lvl - self.threshold; let knee = 6.0;
        let want = if over <= -knee / 2.0 { 0.0 } else if over >= knee / 2.0 { over * (1.0 - 1.0 / self.ratio) }
            else { let t = over + knee / 2.0; (1.0 - 1.0 / self.ratio) * t * t / (2.0 * knee) };
        let k = if want > self.gr { self.att } else { self.rel };
        self.gr = want + k * (self.gr - want);
        db(self.makeup - self.gr)
    }
    pub fn reduction_db(&self) -> f32 { self.gr }
}

/// Envelope follower (peak, attack/release) used for sidechain keys.
#[derive(Clone, Copy, Debug, Default)]
pub struct Follower { pub env: f32, att: f32, rel: f32 }
impl Follower {
    pub fn times(&mut self, attack_ms: f32, release_ms: f32, sr: f32) { self.att = coef(attack_ms, sr); self.rel = coef(release_ms, sr); }
    #[inline]
    pub fn run(&mut self, x: f32) -> f32 { let k = if x > self.env { self.att } else { self.rel }; self.env = x + k * (self.env - x); self.env }
}

/// Smoothed parameter (one-pole, ~10 ms) so moves never click.
#[derive(Clone, Copy, Debug)]
pub struct Smooth { pub v: f32, pub target: f32, k: f32 }
impl Smooth {
    pub fn new(v: f32, sr: f32) -> Self { Smooth { v, target: v, k: coef(10.0, sr) } }
    #[inline]
    pub fn next(&mut self) -> f32 { self.v = self.target + self.k * (self.v - self.target); self.v }
}

/// Drive: gain into tanh and back down, so level stays put and the waveform rounds over.
#[inline]
pub fn drive(x: f32, pre: f32) -> f32 { if pre <= 1.0 { x } else { (x * pre).tanh() / pre.tanh() } }

/// Clipper: hard at the ceiling with a short soft region below it.
#[inline]
pub fn clip(x: f32, ceiling: f32) -> f32 {
    let knee = ceiling * 0.9; let a = x.abs();
    if a <= knee { x } else { let over = ((a - knee) / (ceiling - knee)).min(1e3); x.signum() * (knee + (ceiling - knee) * over.tanh()) }
}

/// Equal-power pan: −1 left … +1 right.
#[inline]
pub fn pan(p: f32) -> (f32, f32) { if p.abs() < 1e-6 { return (1.0, 1.0); } let a = (p.clamp(-1.0, 1.0) + 1.0) * PI / 4.0; (a.cos() * core::f32::consts::SQRT_2, a.sin() * core::f32::consts::SQRT_2) }

// ---- effect buses ----

struct Comb { buf: Vec<f32>, i: usize, store: f32 }
impl Comb {
    fn new(n: usize) -> Self { Comb { buf: vec![0.0; n.max(1)], i: 0, store: 0.0 } }
    #[inline]
    fn run(&mut self, x: f32, fb: f32, damp: f32) -> f32 {
        let y = self.buf[self.i]; self.store = y * (1.0 - damp) + self.store * damp;
        self.buf[self.i] = x + self.store * fb; self.i = (self.i + 1) % self.buf.len(); y
    }
}
struct Allpass { buf: Vec<f32>, i: usize }
impl Allpass {
    fn new(n: usize) -> Self { Allpass { buf: vec![0.0; n.max(1)], i: 0 } }
    #[inline]
    fn run(&mut self, x: f32) -> f32 { let b = self.buf[self.i]; self.buf[self.i] = x + b * 0.5; self.i = (self.i + 1) % self.buf.len(); b - x }
}

/// Freeverb (Jezar's public-domain design): 8 combs + 4 allpasses per side, tuned at 44.1 kHz.
pub struct Reverb { combs: [Vec<Comb>; 2], aps: [Vec<Allpass>; 2], pub size: f32, pub damp: f32 }
impl Reverb {
    pub fn new(sr: f32) -> Self {
        let s = sr / 44100.0; let c = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]; let a = [556, 441, 341, 225];
        let side = |spread: usize| (c.iter().map(|&n| Comb::new(((n + spread) as f32 * s) as usize)).collect(), a.iter().map(|&n| Allpass::new(((n + spread) as f32 * s) as usize)).collect());
        let (c0, a0) = side(0); let (c1, a1) = side(23);
        Reverb { combs: [c0, c1], aps: [a0, a1], size: 0.5, damp: 0.5 }
    }
    #[inline]
    pub fn run(&mut self, l: f32, r: f32) -> (f32, f32) {
        let fb = 0.7 + 0.28 * self.size.clamp(0.0, 1.0); let damp = 0.4 * self.damp.clamp(0.0, 1.0); let x = (l + r) * 0.015;
        let mut o = [0.0f32; 2];
        for ch in 0..2 {
            let mut acc = 0.0; for c in self.combs[ch].iter_mut() { acc += c.run(x, fb, damp); }
            for a in self.aps[ch].iter_mut() { acc = a.run(acc); }
            o[ch] = acc;
        }
        (o[0], o[1])
    }
}

/// Stereo delay with feedback through a low-pass; the time is set per block from the tempo map.
pub struct Delay { buf: [Vec<f32>; 2], w: usize, pub frames: f32, pub feedback: f32, tone: Biquad }
impl Delay {
    pub fn new(sr: f32) -> Self { let n = (sr * 4.0) as usize; let mut tone = Biquad::default(); tone.set(Kind::LowPass, 6000.0, 0.707, 0.0, sr); Delay { buf: [vec![0.0; n], vec![0.0; n]], w: 0, frames: sr * 0.25, feedback: 0.35, tone } }
    pub fn set_tone(&mut self, hz: f32, sr: f32) { self.tone.set(Kind::LowPass, hz, 0.707, 0.0, sr); }
    #[inline]
    pub fn run(&mut self, l: f32, r: f32) -> (f32, f32) {
        let n = self.buf[0].len(); let d = self.frames.clamp(1.0, (n - 2) as f32);
        let read = |b: &Vec<f32>, w: usize| { let p = (w as f32 + n as f32 - d) % n as f32; let i = p as usize; let f = p - i as f32; b[i] * (1.0 - f) + b[(i + 1) % n] * f };
        let (yl, yr) = (read(&self.buf[0], self.w), read(&self.buf[1], self.w));
        let fl = self.tone.run(0, yl); let fr = self.tone.run(1, yr);
        let fb = self.feedback.clamp(0.0, 0.95);
        self.buf[0][self.w] = l + fl * fb; self.buf[1][self.w] = r + fr * fb;
        self.w = (self.w + 1) % n;
        (yl, yr)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const SR: f32 = 48000.0;
    fn sine_rms(f: &mut dyn FnMut(f32) -> f32, hz: f32) -> f32 {
        let n = 48000; let mut acc = 0.0;
        for i in 0..n { let y = f((2.0 * PI * hz * i as f32 / SR).sin()); if i > n / 2 { acc += y * y; } }
        (acc / (n / 2) as f32).sqrt() / core::f32::consts::FRAC_1_SQRT_2
    }

    #[test]
    fn eq_shapes_the_spectrum() {
        let mut hp = Biquad::default(); hp.set(Kind::HighPass, 200.0, 0.707, 0.0, SR);
        assert!(sine_rms(&mut |x| hp.run(0, x), 40.0) < 0.06, "40 Hz under a 200 Hz high-pass");
        assert!((sine_rms(&mut |x| hp.run(0, x), 2000.0) - 1.0).abs() < 0.02, "2 kHz passes");
        let mut pk = Biquad::default(); pk.set(Kind::Peak, 1000.0, 1.0, -6.0, SR);
        assert!((20.0 * sine_rms(&mut |x| pk.run(0, x), 1000.0).log10() + 6.0).abs() < 0.2, "−6 dB at the centre");
        let mut ls = Biquad::default(); ls.set(Kind::LowShelf, 120.0, 0.707, 4.0, SR);
        assert!((20.0 * sine_rms(&mut |x| ls.run(0, x), 30.0).log10() - 4.0).abs() < 0.4);
        let mut flat = Biquad::default(); flat.set(Kind::Peak, 1000.0, 1.0, 0.0, SR); assert!(!flat.on);
    }

    #[test]
    fn compressor_reduces_above_threshold_only() {
        let mut c = Comp { threshold: -12.0, ratio: 4.0, makeup: 0.0, ..Default::default() }; c.times(5.0, 100.0, SR);
        for _ in 0..48000 { c.gain(db(-30.0)); } assert!(c.reduction_db() < 0.01, "below threshold: untouched");
        for _ in 0..48000 { c.gain(db(0.0)); } assert!((c.reduction_db() - 9.0).abs() < 0.2, "12 dB over at 4:1 → 9 dB");
    }

    #[test]
    fn pan_law_and_clip_and_drive() {
        let (l, r) = pan(0.0); assert!((l - 1.0).abs() < 1e-5 && (r - 1.0).abs() < 1e-5, "centre at unity");
        let (l, r) = pan(-1.0); assert!(r.abs() < 1e-5 && (l - core::f32::consts::SQRT_2).abs() < 1e-5);
        assert!(clip(5.0, 0.8) <= 0.8 + 1e-6 && clip(0.5, 0.8) == 0.5);
        assert!((drive(1.0, 4.0) - 1.0).abs() < 1e-6 && drive(0.25, 4.0) > 0.25, "drive keeps peaks, lifts the body");
    }

    #[test]
    fn delay_echoes_on_time_and_reverb_tails_off() {
        let mut d = Delay::new(SR); d.frames = 1000.0; d.feedback = 0.0;
        let mut out = Vec::new(); for i in 0..2000 { out.push(d.run(if i == 0 { 1.0 } else { 0.0 }, 0.0).0); }
        let at = out.iter().enumerate().max_by(|a, b| a.1.partial_cmp(b.1).unwrap()).unwrap().0;
        assert_eq!(at, 1000);
        let mut rv = Reverb::new(SR); let mut early = 0.0; let mut late = 0.0;
        for i in 0..96000 { let (l, _) = rv.run(if i < 10 { 1.0 } else { 0.0 }, 0.0); if (4800..9600).contains(&i) { early += l.abs(); } if i >= 86400 { late += l.abs(); } }
        assert!(early > 0.0 && late < early * 0.05, "a tail that decays");
    }
}
