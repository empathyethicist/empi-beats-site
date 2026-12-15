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

Sources: `src/` (Rust: `tempo.rs`, `engine.rs`, the C ABI in `lib.rs`), `ts/` (TypeScript: `core.ts`
wraps the wasm, `worklet.ts` is the audio-thread processor, `engine.ts` is the main-thread API).
