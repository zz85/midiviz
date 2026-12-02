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
| `build-worker.js` | builds an engine in a worker, each in a fresh instance of the module, and answers the instance's memory and the engine's pointer |
| `worklet.js` | the AudioWorklet processor `dussek`: restores a built engine's memory a slice per block, plays it, lets the engine it replaces ring out; MIDI-like messages in, stereo out, a peak limiter after the engines |
| `instruments/` | Dussek's exported instruments (`instrument.json` + `data.bin`, 0.4-1.1 MB each, 27 MB together), each with its `LICENSE.md` (CC BY 4.0 or CC BY-SA 4.0, and the recordings it was fitted from); `index.json` lists them for the menus |
| `test/` | `render.mjs`, `compare.mjs`, `browser.mjs`, `integration.mjs`, `export.mjs` (below) |

Weidinger, Dussek's brass and clarinet (5 instruments, 24 MB, a preview), and the test fixture
`registers_fixture` are left out. The brass plays as lines through other parts of the engine; the
C ABI here doesn't drive them.

The page plays it through `soundfont-engine/src/backends/dussek.js` (`DussekBackend`,
`loadSoundFont('dussek:<id>')`), so #032, #045 (#049, #050, #054), #030 and the video export
list it as a sound (each grand and upright, two harpsichords and the clavichord: `DUSSEK_SOUNDS` in the backend), and #022 as a synth (`dussek_piano.js`, `?dussek=<id>`). On #032 and #045 the studio (`?studio=1`) has two Dussek sections under Sound, from `pianist/sound-params.js`: its live parameters, and its microphones and tuning, each kept in the address bar as `dk...`.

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
  Harpsichord E and 6 s for Harpsichord B (three registers), on one thread: a worker's (below).
  The audio thread then takes 63 ms (Grand A, 47 MB) to 129 ms (Harpsichord B, 95 MB) to copy it
  in, 2 MB a block, at most 0.8 ms of a block.
- **Level**: Dussek doesn't normalise its instruments' levels. Struck at velocity 118 the guitar
  peaks at +3.3 dBFS; a peak limiter in the worklet (instant attack, about 1 s back) keeps the
  output under −0.2 dBFS and counts the samples it touched.

## Building off the audio thread

An engine is all in its instance's linear memory: the allocator's state and every static are in
it, the function table is fixed by the module, and the one mutable global, the stack pointer, is
back at its first value between calls. So a worker builds the engine in a fresh instance of
`dussek.wasm` (`build-worker.js`), copies the whole memory (`DussekModule.snapshot`) and transfers
it with the engine's pointer; the worklet instantiates the same module, grows the memory and copies
the snapshot over it, 2 MB a block (`Restore`), while the current engine plays on. The restored
instance is the worker's: Grand A, Harpsichord B and the vibraphone render bit for bit as the
instances that built them (max difference 0).

Then the new engine plays the next notes, and the one it replaces rings out: key-ups, the pedals
and the controls reach both, note-ons the new one, until the old one is silent with no voice left
(at most 8 s, faded over the last 0.3 s). The new engine starts with the sustain and soft pedals
where they stand. Without workers the worklet builds it itself, silent meanwhile, as before.

`dussek/test/offthread.mjs` holds a pedalled chord on Grand A, switches to Harpsichord B and then
retunes it, sampling the audio clock against the wall clock: over each 6 s build the clock lagged
5 ms at most and the chord never went silent; the longest block was 7 ms (the first blocks with
both engines playing). With the workers taken away, the same switch stops the audio clock for the
whole 5.9 s.

## Not done

- No visualisation of the strings as Dussek's window draws them (the engine's telemetry is in the
  plugin's `ffi`, left out here).
- No morphing between instruments, no felt editor, no Scala files, no audio input (the ABI has
  `dk_input` and the engine takes it; the worklet has no input yet).
- The engine a new tuning replaces rings out in its own tuning, where the plugin retunes the
  sounding strings (`Engine::adopt`): the two engines live in two instances' memories, and adopt
  needs both in one.

## Build and test

```sh
rustup target add wasm32-unknown-unknown
./dussek/build.sh                                     # dussek/dussek.wasm
node dussek/test/render.mjs grand_a                   # load time, real-time load, /tmp/dussek-grand_a.wav
(cd dussek/wasm && cargo run --release --example native -- ../instruments/grand_a /tmp/dussek-events.json /tmp/dussek-native.f32)
node dussek/test/compare.mjs /tmp/dussek-grand_a.f32 /tmp/dussek-native.f32   # PASS under -60 dB
CHROME=<chromium> node dussek/test/browser.mjs        # #059: keys, pedal, a song, the harpsichord, a retune
CHROME=<chromium> node dussek/test/offthread.mjs      # a build doesn't stall the audio clock or the sounding chord
CHROME=<chromium> node dussek/test/integration.mjs    # the sound on #030 and #032
CHROME=<chromium> node dussek/test/pianist-studio.mjs # #032: Grand B from the address bar, the studio's parameters and microphones
CHROME=<chromium> node dussek/test/export.mjs         # the video export's audio with Grand A
```

The browser tests take playwright-core from `/tmp/pw/node_modules` unless `PLAYWRIGHT` names it.

## Licences

The engine's code (`engine/`, and `wasm/`, which links it) is AGPL-3.0-or-later (`engine/LICENSE`):
this directory is its corresponding source. Each instrument is under the licence its `LICENSE.md`
gives, CC BY 4.0 or CC BY-SA 4.0, with the credit it asks for there; music made with them is
yours, without credit. Dussek is named after Jan Ladislav Dussek (1760-1812).
