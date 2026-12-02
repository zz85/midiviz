# Dussek in WebAssembly

> [Experiment #059](../059_dussek.html) (2 Dec 2026). [Dussek](https://ccoors.github.io/dussek/)
> by Christian Friedrich Coors ([github.com/ccoors/dussek](https://github.com/ccoors/dussek),
> commit `2c7d14b`, 1 Dec 2026): its real-time Rust engine compiled to WebAssembly and run in an
> AudioWorklet, with its 41 keyboard, string and percussion instruments.

## What is here

| Path | What |
|---|---|
| `engine/` | Dussek's `engine/` crate (src, Cargo.toml, Cargo.lock), AGPL-3.0-or-later, with the three changes below |
| `wasm/` | `dussek-wasm`: a small C ABI over the engine for JavaScript (`dk_create`, `dk_note_on`, `dk_control`, `dk_process`, …), built as a `cdylib` for `wasm32-unknown-unknown` |
| `dussek.wasm` | the build (1.6 MB, no imports): `./build.sh` |
| `dussek-core.js` | the module driven from JavaScript (`DussekModule`, `DussekEngine`); the same code in the worklet and in Node |
| `worklet.js` | the AudioWorklet processor `dussek`: MIDI-like messages in, stereo out, a peak limiter after the engine |
| `instruments/` | Dussek's exported instruments (`instrument.json` + `data.bin`, 0.4-1.1 MB each, 27 MB together), each with its `LICENSE.md` (CC BY 4.0 or CC BY-SA 4.0, and the recordings it was fitted from); `index.json` lists them for the menus |
| `test/` | `render.mjs`, `compare.mjs`, `browser.mjs`, `integration.mjs`, `export.mjs` (below) |

Weidinger, Dussek's brass and clarinet (5 instruments, 24 MB, a preview), and the test fixture
`registers_fixture` are left out. The brass plays as lines through other parts of the engine; the
C ABI here doesn't drive them.

The page plays it through `soundfont-engine/src/backends/dussek.js` (`DussekBackend`,
`loadSoundFont('dussek:<id>')`), so #032, #045 (#049, #050, #054), #030 and the video export
list it as a sound, and #022 as a synth (`dussek_piano.js`, `?dussek=<id>`).

## The changes to the engine

The engine needs neither threads nor files to play: it needs them to build an instrument. Three
changes, each marked `midiviz (#059)` in the source:

1. `src/par.rs`: `crate::par::scope` is `std::thread::scope` on every target but wasm32, where
   the same calls run each spawned closure at once, in order. The eight builds that spread over
   cores (the strings' compile per note, the rooms' impulse responses, the microphones' zones,
   the level measurements) go through it; each part is computed on its own and joined in order,
   so the values are the same either way.
2. `Instrument::from_bytes(json, data, name)` beside `Instrument::load(dir)`: the same parse,
   tie check (data.bin's SHA-256 against instrument.json) and build, from memory; the level
   table from instrument.json's `level.speed_db`, as `stored_dynamics` reads it from the file.
3. `ffi` (the plugin's C ABI) is left out of the wasm32 build: `wasm/src/lib.rs` is its own,
   smaller ABI, and without `ffi` the CLI and its dependencies drop out of the module.

Nothing else is changed; the engine's kernels take their portable path (16 resonators in a row,
which LLVM vectorizes to wasm SIMD128 with `-C target-feature=+simd128`).

## Numbers

- **Agreement**: `test/render.mjs` plays a 9 s passage on Grand A (a pedalled arpeggio over four
  octaves, a ff chord of eight notes, a soft melody) through the wasm build in Node, and
  `wasm/examples/native.rs` the same events through the same ABI built natively. The difference
  is −119 dB re the signal, at most 3.5e-7 (`test/compare.mjs`): rounding, since the native build
  uses AVX2 with fused multiply-adds and the wasm build neither.
- **Cost**: that passage takes 12% of one core in Node (Grand A, 56 voices at most), 10% on
  Upright D, 14% on Harpsichord E, 3% on the vibraphone. In Chromium the worklet reports 14-16%
  busy for a pedalled chord and a song. Dussek's own `bench` measures the native engine at 28% on
  its worst case (32 ff notes a second over the whole keyboard under the pedal, 86 voices).
- **Building an instrument**: 1-2 s for a grand or an upright, 1 s for the mallets, 3.6 s for
  Harpsichord E and 6 s for Harpsichord B (three registers), on one thread. It runs on the audio
  thread, so the output is silent meanwhile: at the start, at a change of instrument and at a
  change of tuning or microphones (a new engine, which then takes over the sounding strings with
  `Engine::adopt`, as the plugin does).
- **Level**: Dussek doesn't normalise its instruments' levels. Struck at velocity 118 the guitar
  peaks at +3.3 dBFS; a peak limiter in the worklet (instant attack, about 1 s back) keeps the
  output under −0.2 dBFS and counts the samples it touched.

## Not done

- No visualisation of the strings as Dussek's window draws them (the engine's telemetry is in the
  plugin's `ffi`, left out here).
- No morphing between instruments, no felt editor, no Scala files, no audio input (the ABI has
  `dk_input` and the engine takes it; the worklet has no input yet).
- Building on the audio thread: a worker could build the engine, but the engine's state lives in
  its module's memory, so it would have to be the same instance.

## Build and test

```sh
rustup target add wasm32-unknown-unknown
./dussek/build.sh                                     # dussek/dussek.wasm
node dussek/test/render.mjs grand_a                   # load time, real-time load, /tmp/dussek-grand_a.wav
(cd dussek/wasm && cargo run --release --example native -- ../instruments/grand_a /tmp/dussek-events.json /tmp/dussek-native.f32)
node dussek/test/compare.mjs /tmp/dussek-grand_a.f32 /tmp/dussek-native.f32   # PASS under -60 dB
CHROME=<chromium> node dussek/test/browser.mjs        # #059: keys, pedal, a song, the harpsichord, a retune
CHROME=<chromium> node dussek/test/integration.mjs    # the sound on #032
CHROME=<chromium> node dussek/test/export.mjs         # the video export's audio with Grand A
```

The browser tests take playwright-core from `/tmp/pw/node_modules` unless `PLAYWRIGHT` names it.

## Licences

The engine's code (`engine/`, and `wasm/`, which links it) is AGPL-3.0-or-later (`engine/LICENSE`):
this directory is its corresponding source. Each instrument is under the licence its `LICENSE.md`
gives, CC BY 4.0 or CC BY-SA 4.0, with the credit it asks for there; music made with them is
yours, without credit. Dussek is named after Jan Ladislav Dussek (1760-1812).
