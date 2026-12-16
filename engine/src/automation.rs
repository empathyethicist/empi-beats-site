//! Time on the arrangement is absolute, including after a seek or a loop.
//! Only one move per lane at a time. A single envelope can change the tone,
//! stereo field and both sends together without touching the user's faders.

#[derive(Clone, Copy)]
pub struct Move {
    pub frames: [u64; 4],
    pub filter: f32,
    pub width: f32,
    pub reverb: f32,
    pub delay: f32,
}

pub struct Automation {
    events: Vec<Move>,
    index: usize,
    low: [f32; 2],
    alpha: f32,
}

impl Automation {
    pub fn new(sr: f32) -> Self {
        Self { events: Vec::new(), index: 0, low: [0.0; 2],
            alpha: 1.0 - (-core::f32::consts::TAU * 1400.0 / sr).exp() }
    }

    pub fn push(&mut self, m: Move) -> bool {
        let [a, b, c, d] = m.frames;
        if self.events.len() >= 128 || !(a < b && b <= c && c < d)
            || self.events.last().is_some_and(|prior| prior.frames[3] > a)
            || !(0.0..=1.0).contains(&m.filter) || !(0.0..=1.25).contains(&m.width)
            || !(0.0..=2.0).contains(&m.reverb) || !(0.0..=2.0).contains(&m.delay) {
            return false;
        }
        self.events.push(m);
        true
    }

    pub fn clear(&mut self) {
        self.events.clear();
        self.index = 0;
        self.low = [0.0; 2];
    }

    pub fn seek(&mut self, frame: u64) {
        self.index = self.events.partition_point(|m| m.frames[3] <= frame);
        self.low = [0.0; 2];
    }

    /// A parallel one-pole low pass. Its state stays warm between moves.
    /// The side channel changes width without moving the mono centre.
    #[inline]
    pub fn run(&mut self, frame: u64, l: f32, r: f32) -> (f32, f32, f32, f32) {
        if self.events.is_empty() { return (l, r, 1.0, 1.0); }
        if self.index > 0 && frame < self.events[self.index-1].frames[3] { self.seek(frame); }
        while self.index < self.events.len() && frame >= self.events[self.index].frames[3] {
            self.index += 1;
        }
        self.low[0] += self.alpha * (l - self.low[0]);
        self.low[1] += self.alpha * (r - self.low[1]);
        let Some(m) = self.events.get(self.index) else { return (l, r, 1.0, 1.0); };
        let [a, b, c, d] = m.frames;
        if frame <= a { return (l, r, 1.0, 1.0); }
        let amount = if frame < b { (frame-a) as f32 / (b-a) as f32 }
            else if frame > c { (d-frame) as f32 / (d-c) as f32 } else { 1.0 };
        let blend = amount * m.filter;
        let l = l + blend * (self.low[0] - l);
        let r = r + blend * (self.low[1] - r);
        let side = (l-r) * (0.5 * amount * (m.width-1.0));
        (l+side, r-side, 1.0 + amount*(m.reverb-1.0), 1.0 + amount*(m.delay-1.0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn envelopes_keep_the_centre_and_return_after_a_loop() {
        let mut lane = Automation::new(44100.0);
        let event = Move { frames:[3, 5, 8, 10], filter:0.0, width:0.0, reverb:1.5, delay:0.0 };
        assert!(lane.push(event));
        assert!(!lane.push(event));
        assert!(!lane.push(Move { frames:[20, 21, 22, 23], width:f32::NAN, ..event }));
        assert_eq!(lane.run(3, 1.0, 0.0), (1.0,0.0,1.0,1.0));
        assert_eq!(lane.run(4, 1.0, 0.0), (0.75,0.25,1.25,0.5));
        assert_eq!(lane.run(7, 1.0, 0.0), (0.5,0.5,1.5,0.0));
        assert_eq!(lane.run(9, 1.0, 0.0), (0.75,0.25,1.25,0.5));
        assert_eq!(lane.run(10, 1.0, 0.0), (1.0,0.0,1.0,1.0));
        assert_eq!(lane.run(6, 1.0, 0.0), (0.5,0.5,1.5,0.0));
        lane.clear();
        assert_eq!(lane.run(6, 1.0, 0.0), (1.0,0.0,1.0,1.0));
    }
}
