# Sampled piano

A recorded piano played from its samples: `sampler-core.js` (pure JS, the voices, the pitch between the recorded keys, the dampers and pedals), `bank.js` (a bank's `manifest.json` and its samples, decoded and kept as 16-bit), `worklet.js` (the AudioWorklet), and the backend `soundfont-engine/src/backends/sampler.js` (`loadSoundFont('sampler:<folder>')`). The video export plays the same core offline (`notation3d/video-export.js`).

The one bank is the **Upright Piano KW** in [pianist/piano/](../pianist/piano/README.txt): a Kawai upright in a living room, recorded in 2017 by Gonzalo and Roberto for FreePats, CC0; 66 mp3 samples (3.1 MB), two velocity layers, every third key or so. It is the older upright's own sound on #032 and #045 (#049, #050, #054): with Instrument -> Older upright (`?piano=upright`) the Sound menu starts on it, and it is in the menu for any piano as Upright Piano KW.

- Each key plays the nearest recorded key of its layer, pitched by resampling (linear), within 25 cents at the keys tested.
- Loudness by velocity on one curve across the layers (amplitude as velocity squared: pp at 20 to ff at 120 is 31 dB), each layer's recorded level measured and taken out, so the step between the layers doesn't show.
- Dampers as Dussek's (`damperEngage`): a key up with the pedal up decays 60 dB in the bank's `release` (0.6 s); CC 64 continuous, the dampers leaving the strings from 38 to 89 (half pedal between); no dampers from F#6 up. A 200 ms pedal change takes the old sound down 20 dB, as on Dussek's grands.
- Una corda (CC 67) 3 dB softer for the notes struck under it; CC 7, 11, 120, 121, 123. A key struck again fades its old sound in 60 ms. 128 voices; a soft limiter above -6 dBFS.
- Memory: the samples are cut to 12 s (the last second faded) and kept as 16-bit stereo at 44.1 kHz, 80 MB, decoded in 0.5 s.

Tests: `node --test sampler/test/sampler.test.mjs` (the bank decoded with ffmpeg: pitch at six keys, velocity, dampers, half pedal, a 200 ms change, the treble without dampers, una corda, a restruck key); `node sampler/test/pages.mjs` (#032 and #045 headless: the upright starts on it and plays it, the grand keeps its own, the link leaves the sound out).
