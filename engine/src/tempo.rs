//! One tempo map for the whole session: a base tempo and ramps (or steps) at bars. Time from a beat
//! is the exact integral of 60 / bpm, the same arithmetic EMPI's renderer uses (fluidity.js), so the
//! browser and the render agree to the sample.

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ramp {
    /// Bar (0-based) where the change starts.
    pub at_bar: f64,
    pub to_bpm: f64,
    /// 0 = a step.
    pub over_bars: f64,
}

#[derive(Clone, Copy, Debug)]
struct Seg {
    from: f64,
    to: f64,
    a: f64,
    k: f64,
}

#[derive(Clone, Debug)]
pub struct TempoMap {
    segs: Vec<Seg>,
    pub beats_per_bar: f64,
}

impl TempoMap {
    pub fn new(base_bpm: f64, ramps: &[Ramp]) -> Self {
        let mut r: Vec<Ramp> = ramps.to_vec();
        r.sort_by(|a, b| a.at_bar.partial_cmp(&b.at_bar).unwrap_or(core::cmp::Ordering::Equal));
        let mut segs = Vec::new();
        let (mut bpm, mut beat) = (base_bpm, 0.0);
        for x in r {
            let s = x.at_bar * 4.0;
            let len = (x.over_bars * 4.0).max(0.0);
            if s > beat { segs.push(Seg { from: beat, to: s, a: bpm, k: 0.0 }); }
            if len > 0.0 { segs.push(Seg { from: s, to: s + len, a: bpm, k: (x.to_bpm - bpm) / len }); }
            bpm = x.to_bpm;
            beat = s + len;
        }
        segs.push(Seg { from: beat, to: f64::INFINITY, a: bpm, k: 0.0 });
        TempoMap { segs, beats_per_bar: 4.0 }
    }

    /// Seconds at a beat position.
    pub fn sec_at_beat(&self, x: f64) -> f64 {
        let mut t = 0.0;
        for g in &self.segs {
            if x <= g.from { break; }
            let d = x.min(g.to) - g.from;
            t += if g.k == 0.0 { 60.0 / g.a * d } else { 60.0 / g.k * ((g.a + g.k * d) / g.a).ln() };
        }
        t
    }

    pub fn bpm_at_beat(&self, x: f64) -> f64 {
        let g = self.segs.iter().find(|g| x >= g.from && x < g.to).unwrap_or(self.segs.last().unwrap());
        g.a + g.k * (x - g.from)
    }

    /// Beat position at a time (bisection on the monotonic integral).
    pub fn beat_at_sec(&self, t: f64) -> f64 {
        let (mut lo, mut hi) = (0.0f64, 1.0f64);
        while self.sec_at_beat(hi) < t { hi *= 2.0; }
        for _ in 0..60 { let m = 0.5 * (lo + hi); if self.sec_at_beat(m) < t { lo = m; } else { hi = m; } }
        lo
    }

    /// Frame (at `sr`) where a 1-based bar starts.
    pub fn frame_of_bar(&self, bar: f64, sr: f64) -> u64 { (self.sec_at_beat((bar - 1.0) * self.beats_per_bar) * sr).round() as u64 }

    /// The first bar boundary at or after a frame (1-based bar number), optionally a multiple of `every` bars.
    pub fn next_boundary(&self, frame: u64, sr: f64, every: f64) -> f64 {
        let beat = self.beat_at_sec(frame as f64 / sr);
        let bar0 = beat / self.beats_per_bar;
        let n = (bar0 / every - 1e-9).ceil() * every;
        n + 1.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn constant_tempo() {
        let m = TempoMap::new(120.0, &[]);
        assert!((m.sec_at_beat(8.0) - 4.0).abs() < 1e-12);
        assert!((m.beat_at_sec(4.0) - 8.0).abs() < 1e-9);
        assert_eq!(m.frame_of_bar(3.0, 48000.0), 192000);
    }

    #[test]
    fn ramp_is_the_exact_integral() {
        // 90 → 120 over 2 bars from bar 4: the same numbers as fluidity.js's test.
        let m = TempoMap::new(90.0, &[Ramp { at_bar: 4.0, to_bpm: 120.0, over_bars: 2.0 }]);
        let k = 30.0 / 8.0;
        let expect = 16.0 * 60.0 / 90.0 + (60.0 / k) * (120.0f64 / 90.0).ln();
        assert!((m.sec_at_beat(24.0) - expect).abs() < 1e-9);
        assert!((m.bpm_at_beat(20.0) - 105.0).abs() < 1e-9);
        assert!((m.sec_at_beat(28.0) - m.sec_at_beat(24.0) - 2.0).abs() < 1e-9);
        let t = m.sec_at_beat(21.3);
        assert!((m.beat_at_sec(t) - 21.3).abs() < 1e-7);
    }

    #[test]
    fn next_boundary_lands_on_the_bar() {
        let m = TempoMap::new(120.0, &[]); // 2 s per bar
        assert_eq!(m.next_boundary(48000 * 3, 48000.0, 1.0), 3.0); // 3 s → next bar starts at 4 s = bar 3
        assert_eq!(m.next_boundary(48000 * 4, 48000.0, 1.0), 3.0); // exactly on it
        assert_eq!(m.next_boundary(48000 * 3, 48000.0, 8.0), 9.0); // phrase = 8 bars
    }
}
