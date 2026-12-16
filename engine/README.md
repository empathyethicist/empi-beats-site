# EMPI Studio Engine

The Studio's audio engine: a Rust core compiled to WebAssembly, running inside an AudioWorklet,
driven by a TypeScript API. AGPL-3.0-or-later.

- Sample-accurate multitrack on one tempo map (the same exact integral as EMPI's renderer).
- Lanes with gain / mute / solo and peak / RMS meters.
- Transport with seek and loops.
- Swaps that land on a bar (or phrase) line with an equal-power crossfade; nothing sounds early.
- Sampler voices, pitched in semitones (EMPI's sampler area builds on these).
- SuperCollider in the engine: scsynth (SuperSonic 0.66.0, vendored in `supersonic/`, the same release
  the Dwell client locks) starts with the engine on the same AudioContext, plays as a live lane, and
  loads EMPI's own instruments (`synthdefs/`, the renderer's SynthDefs, exported by Empi-House
  `server/tools/export_synthdefs.js` and compiled with sclang). `engine.empi.play('t_808glide',
  { note: 40, when: 'next-bar' })` lands on the bar line.

Build and test (Rust stable with the wasm32-unknown-unknown target, Node ≥ 22.13; no npm packages):

    node engine/build.mjs --test

Output goes to `static/studio-app/engine/`: `empi_studio_engine.wasm`, `worklet.js`, `engine.js`,
`core.js`. `check.html` there plays the newest project through the engine.

## Arrangement automation

A saved mix may carry an `automation` object keyed by lane name. Each lane has up to 128 moves in order. Each move starts at the current settings, rises to the specified values, holds and returns. The four absolute times in seconds come from the arrangement tempo map. Adjacent moves may touch. The core checks each boundary on the playback frame, including across a seek or loop.

```json
{
  "automation": {
    "chords": [
      { "seconds": [6, 7.5, 7.875, 8], "filter": 0.7, "width": 0.55 },
      { "seconds": [12, 12.2, 12.6, 13], "delay": 1.5 }
    ]
  }
}
```

`filter` blends in a 1.4 kHz low pass from zero through one. `width` multiplies the stereo side signal from zero through 1.25. The default is one. `reverb` and `delay` multiply the two existing sends by zero through two. An unsent signal stays dry. Width changes preserve the mono centre. Apply once to dry input. The mobile player streams the finished master or post-strip taps, which already include their moves.

Sources: `src/` (Rust: `tempo.rs`, `engine.rs`, the C ABI in `lib.rs`), `ts/` (TypeScript: `core.ts`
wraps the wasm, `worklet.ts` is the audio-thread processor, `engine.ts` is the main-thread API).
