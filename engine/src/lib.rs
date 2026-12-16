//! EMPI Studio Engine — the Studio's audio engine: sample-accurate multitrack on one tempo map,
//! lanes with gain / mute / solo and meters, a transport with loops, swaps that land on bar lines
//! with crossfades (nothing early), and sampler voices. Runs as wasm32 inside an AudioWorklet (the
//! C ABI below; the TypeScript layer in ../ts drives it) and natively for tests.
//!
//! Licence: AGPL-3.0-or-later (the Studio is open source).

pub mod automation;
pub mod dsp;
pub mod engine;
pub mod mix;
pub mod tempo;

use engine::{Clip, Engine};
use tempo::{Ramp, TempoMap};

// ---- C ABI for the AudioWorklet (one engine per worklet; pointers into wasm memory) ----

/// # Safety
/// `e` must come from `ese_new` and still be live; the worklet is the only caller (one thread).
#[inline]
unsafe fn eng<'a>(e: *mut Engine) -> &'a mut Engine { &mut *e }

#[no_mangle]
pub extern "C" fn ese_new(sample_rate: f64) -> *mut Engine { Box::into_raw(Box::new(Engine::new(sample_rate))) }

/// # Safety
/// `e` must come from `ese_new` and not have been freed.
#[no_mangle]
pub unsafe extern "C" fn ese_free(e: *mut Engine) { if !e.is_null() { drop(Box::from_raw(e)); } }

/// Allocate a stereo buffer of `frames`; returns its id. Fill it through `ese_buffer_ptr`.
/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_add_buffer(e: *mut Engine, frames: u32) -> u32 { eng(e).add_buffer(frames as usize) as u32 }

/// # Safety
/// `e` must be a live engine and `buf` a buffer id it returned.
#[no_mangle]
pub unsafe extern "C" fn ese_buffer_ptr(e: *mut Engine, buf: u32) -> *mut f32 { eng(e).buffers[buf as usize].data.as_mut_ptr() }

/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_add_lane(e: *mut Engine) -> u32 { eng(e).add_lane() as u32 }

/// # Safety
/// `e` must be a live engine and `lane` a lane id it returned.
#[no_mangle]
pub unsafe extern "C" fn ese_add_clip(e: *mut Engine, lane: u32, buf: u32, start: f64, offset: f64, len: f64, gain: f32, fade_in: f64, fade_out: f64) {
    eng(e).lanes[lane as usize].clips.push(Clip { buf: buf as usize, start: start as u64, offset: offset as u64, len: len as u64, gain, fade_in: fade_in as u64, fade_out: fade_out as u64 });
}

/// # Safety
/// `e` must be a live engine and `lane` valid.
#[no_mangle]
pub unsafe extern "C" fn ese_lane(e: *mut Engine, lane: u32, gain: f32, mute: u32, solo: u32) {
    let l = &mut eng(e).lanes[lane as usize]; l.gain = gain; l.mute = mute != 0; l.solo = solo != 0;
}

/// Peak (0) or RMS (1) of a lane over the last block.
/// # Safety
/// `e` must be a live engine and `lane` valid.
#[no_mangle]
pub unsafe extern "C" fn ese_meter(e: *mut Engine, lane: u32, which: u32) -> f32 { let l = &eng(e).lanes[lane as usize]; if which == 0 { l.peak } else { l.rms } }

/// Scratch for `n` f64 values the host fills before a call that reads it (tempo ramps).
/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_scratch_f64(e: *mut Engine, n: u32) -> *mut f64 { let s = &mut eng(e).scratch; s.clear(); s.resize(n as usize, 0.0); s.as_mut_ptr() }

/// Tempo map: base bpm, then `n` ramps as triples (at_bar, to_bpm, over_bars) already in the scratch.
/// # Safety
/// `e` must be a live engine; the scratch must hold `3 * n` values.
#[no_mangle]
pub unsafe extern "C" fn ese_tempo(e: *mut Engine, base_bpm: f64, n: u32) {
    let en = eng(e);
    let r: Vec<Ramp> = en.scratch.chunks(3).take(n as usize).filter(|c| c.len() == 3).map(|c| Ramp { at_bar: c[0], to_bpm: c[1], over_bars: c[2] }).collect();
    en.tempo = TempoMap::new(base_bpm, &r);
}

/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_transport(e: *mut Engine, playing: u32) { eng(e).playing = playing != 0; }
/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_seek(e: *mut Engine, frame: f64) { eng(e).seek(frame as u64); }
/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_frame(e: *mut Engine) -> f64 { eng(e).frame as f64 }
/// Loop between two frames; `end <= start` clears the loop.
/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_loop(e: *mut Engine, start: f64, end: f64) { eng(e).loop_range = if end > start { Some((start as u64, end as u64)) } else { None }; }

/// Swap a lane to one new clip at the next boundary (every `every_bars` bars), crossfading over
/// `xfade` frames; returns the frame where it lands.
/// # Safety
/// `e` must be a live engine; ids valid.
#[no_mangle]
pub unsafe extern "C" fn ese_swap(e: *mut Engine, lane: u32, every_bars: f64, xfade: f64, buf: u32, start: f64, offset: f64, len: f64, gain: f32) -> f64 {
    let from = eng(e).frame;
    let c = Clip { buf: buf as usize, start: start as u64, offset: offset as u64, len: len as u64, gain, fade_in: 0, fade_out: 0 };
    eng(e).swap_at_boundary(lane as usize, from, every_bars, xfade as u64, vec![c]) as f64
}

/// A sampler voice now: semitones from the buffer's pitch, gain, attack / hold / release in frames.
/// # Safety
/// `e` must be a live engine; ids valid.
#[no_mangle]
pub unsafe extern "C" fn ese_trigger(e: *mut Engine, buf: u32, lane: u32, semitones: f64, gain: f32, attack: f64, hold: f64, release: f64) {
    eng(e).trigger(buf as usize, lane as usize, semitones, gain, attack as u64, hold as u64, release as u64);
}

/// Render `n` frames; returns a pointer to `2 * n` interleaved stereo samples.
/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_process(e: *mut Engine, n: u32) -> *const f32 { eng(e).process(n as usize); eng(e).out.as_ptr() }

/// Live-input staging on `port` for the next `ese_process` of `n` frames (interleaved stereo).
/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_input_ptr(e: *mut Engine, port: u32, n: u32) -> *mut f32 {
    let en = eng(e); let p = port as usize;
    if en.inputs.len() <= p { en.inputs.resize(p + 1, Vec::new()); }
    let i = &mut en.inputs[p]; i.clear(); i.resize(2 * n as usize, 0.0); i.as_mut_ptr()
}

/// Route live input `port` to `lane`; a negative lane turns that port off.
/// # Safety
/// `e` must be a live engine and `lane` valid.
#[no_mangle]
pub unsafe extern "C" fn ese_input_lane(e: *mut Engine, port: u32, lane: i32) {
    let en = eng(e); let p = port as usize;
    if en.input_lanes.len() <= p { en.input_lanes.resize(p + 1, None); }
    en.input_lanes[p] = if lane < 0 { None } else { Some(lane as usize) };
}

/// Transport frame where a 1-based bar starts on the tempo map.
/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_frame_of_bar(e: *mut Engine, bar: f64) -> f64 { let en = eng(e); en.tempo.frame_of_bar(bar, en.sr) as f64 }

/// The next bar (1-based) at or after the transport position, on a multiple of `every` bars.
/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_next_bar(e: *mut Engine, every: f64) -> f64 { let en = eng(e); en.tempo.next_boundary(en.frame, en.sr, every) }

/// Set mix parameter `id` (see mix.rs) on a strip: a lane index, -1 master, -2 reverb, -3 delay.
/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_param(e: *mut Engine, at: i32, id: u32, value: f32) { eng(e).set_param(at, id as usize, value); }

/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_clear_moves(e: *mut Engine, lane: u32) {
    if let Some(l) = eng(e).lanes.get_mut(lane as usize) { l.automation.clear(); }
}

/// # Safety
/// `e` must be a live engine. Times are timeline frames.
#[no_mangle]
pub unsafe extern "C" fn ese_move(e: *mut Engine, lane: u32, a: u32, b: u32, c: u32, d: u32,
                                 filter: f32, width: f32, reverb: f32, delay: f32) -> u32 {
    let Some(l) = eng(e).lanes.get_mut(lane as usize) else { return 0; };
    l.automation.push(automation::Move { frames:[a as u64,b as u64,c as u64,d as u64],
        filter, width, reverb, delay }) as u32
}

/// Compressor gain reduction (dB) on a strip, and the master's peak over the last block (at = -1, which = 1).
/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_strip_meter(e: *mut Engine, at: i32, which: u32) -> f32 {
    let en = eng(e);
    if at == engine::MASTER && which == 1 { return en.master_peak; }
    en.strip(at).map(|s| s.reduction_db()).unwrap_or(0.0)
}

/// Turn per-lane taps on or off.
/// # Safety
/// `e` must be a live engine.
#[no_mangle]
pub unsafe extern "C" fn ese_taps(e: *mut Engine, on: u32) { eng(e).taps = if on != 0 { Some(Vec::new()) } else { None }; }

/// A lane's tap for the last block (2 × frames interleaved), or null when taps are off.
/// # Safety
/// `e` must be a live engine and `lane` valid.
#[no_mangle]
pub unsafe extern "C" fn ese_tap_ptr(e: *mut Engine, lane: u32) -> *const f32 { eng(e).taps.as_ref().and_then(|t| t.get(lane as usize)).map(|v| v.as_ptr()).unwrap_or(core::ptr::null()) }
