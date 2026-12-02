# Physical piano

A piano as physics and no samples, in one AudioWorklet: felt hammers on stiff
strings, a modal soundboard, dampers, three pedals and the strings' sympathy with
each other. It plays in [#056](../056_physical_piano.html) on its own, as the sound
"Physical model" of the pianist ([#032](../032_pianist.html), and in her videos), and
as the synth "Physical Piano" of [#022](../022_synthesia_multi_synth.html). The same
file runs in Node for the tests and the tuning tools.

## Files

- `model.js` - the instrument: `new PianoModel(sampleRate, params, seed)`, then
  `noteOn(channel, key, velocity 1..127)`, `noteOff`, `controlChange`, `pitchBend(channel, value14)`,
  `allNotesOff`, `allSoundOff`, `setParams`, `stats()`, and `process(L, R, n)` or `render(n)`
  (interleaved stereo, the shape of OxiSynthRaw's, so video export plays it as it plays OxiSynth).
- `worklet.js` - the AudioWorkletProcessor `physical-piano`; messages `on`, `off`, `cc`, `bend`,
  `notesOff`, `soundOff`, `params`, `stats`; `processorOptions.events` scripts an offline render.
- `../soundfont-engine/src/backends/physical-piano.js` - the soundfont-engine backend
  `'physical-piano'`: `loadSoundFont` takes any path and ignores it, `setParams`, `stats`, `node`.
- `../physical_piano.js` - the class #022's SynthManager loads.
- `hammer-table.js`, `key-level.js`, `body-table.js` - calibrated tables, written by the tools below.
- `fir.js` - FFT, minimum-phase FIR design from a magnitude curve, partitioned convolver.
- `test/model.test.mjs` - `node --test physical-piano/test/model.test.mjs` (13 tests, ~25 s).
- `tools/fit_body.mjs` - the soundboard, level by key and tilt by key fitted to a soundfont's samples
  (`node physical-piano/tools/fit_body.mjs ['soundfonts/Full Grand Piano.sf2'] [--quick]`, 8 s);
  `tools/compare-notes.mjs` - the model against a soundfont note by note at one velocity;
  `tools/fit_inharmonicity.mjs` - B per key from a soundfont's partials;
  `tools/decay.mjs` - how the sound moves in time against a soundfont: per-partial decay rates,
  centroid over time, the first 30 ms of the attack;
- `tools/calibrate.mjs` - the felt stiffness of each key from its contact time;
  `tools/levels.mjs` - the level evening across the compass; `tools/compare.mjs` - the model
  against a soundfont through OxiSynth (octave bands of a passage, single notes by velocity);
  `tools/render-midi.mjs` and `tools/render-reference.mjs` - a MIDI file to WAV through each;
  `tools/board-response.mjs` - the soundboard's response.

## The model

After Bank, Zambon and Fontana, "A modal-based real-time piano synthesizer" (IEEE TASLP 2010),
and Chaigne and Askenfelt, "Numerical simulations of piano strings" (JASA 1994).

**Strings.** Each key's strings are banks of second-order resonators, one per partial, at the
frequencies of a stiff string, f_k = k f_1 sqrt((1 + B k^2) / (1 + B)) with the first partial on the
pitch as a tuner sets it. B rises 0.034 decades a semitone from 10^-3.46 at C4 on the plain
wire (Fletcher 1964) and rises again going down the wrapped bass (Conklin 1996). Partials run
to 18 kHz, at most 96 in the bass and 48 in the treble. Each partial's decay is the fundamental's
rate (T60 14 s at A0, 4.5 s at C4, 0.45 s at C8) plus 0.03 of it for each partial above the first
(`partialLoss`), fitted to the Steinway B's partial decays up to k=35 (`tools/decay.mjs`); the Full
Grand's 0.15 killed the bass's 2-5 kHz in 300 ms, which twanged. The first version used Valette's f^2 term, which killed a C6's
upper partials in 50 ms and made the model pluck like a guitar; the fix is in the tests. The three unison strings of a
treble key are detuned about a cent and damped at three rates, so the prompt sound (the first
half second) decays faster than the aftersound, as Weinreich's coupled strings do; a wrapped bass
string has its vertical and horizontal polarizations, 0.15 Hz apart. Tuning follows a Railsback
stretch, -22 cents at A0 and +40 at C8.

**Release.** The damper's hiss at release is 30 dB under the string as it sounds then (a fixed
level was as loud as a pp note, and scratched); the hammer's knock is a short burst through two low-pass stages, rising over 1.5 ms, never lifted by
the key's level.

**Line broadening.** A recorded partial isn't a line: the Full Grand's are 3-6 Hz wide, and between
partials the samples hold a floor 57-90 dB under the strongest, the whole note long, scaling with
velocity. Pure resonators had that floor at 105-150 dB down, and the tone rang like struck metal,
whichever soundboard played. Each string's pitch and level now wander slowly at random (+-0.5 cent,
+-1 dB, a random walk pulled to zero, stepped once a block and ramped across it: `wander`), which
widens the lines into a floor at 80-100 dB down with the pitch still within 0.3 cents. (A gain stepped
at the block was a 375 Hz zipper on every note, heard as a scratch.) B is measured from the samples too
(`tools/fit_inharmonicity.mjs`, `inharmonicity-table.js`): the bass wound strings sit at 4-7e-5, half
of Fletcher's plain-wire rule, which had rung like bells; and a single wound string's two polarizations
now beat 0.6-1.0 Hz apart (at most 6 cents) as the samples' bass partials do.

**Hammer.** A mass on a felt spring F = K (compression)^p, p from 2.5 in the bass to 3.0 in the
treble (Chaigne and Askenfelt measured 2.2-3.5), integrated at 4 sub-steps a sample against the
string's displacement at the striking point (1/8 of the length in the bass to 1/12 in the treble)
until the felt lets go. The modes above the partial cap are not simulated, but the hammer feels
their static compliance, so a treble string is not too soft under it. `tools/calibrate.mjs` sets
K for each key so a 2 m/s blow stays on the string 6.0 ms at A0, 2.7 ms at C4, 1.08 ms at C6 and
0.44 ms at C8: Askenfelt and Jansson (1990) measured 1-4 ms on their grand, and the Full Grand's
samples asked for a voicing about 1.4x softer (at onset its partials 2-6 sit 10-40 dB under the
fundamental). MIDI velocity maps to 0.35-4.0 m/s, and the felt softens for a light blow
((velocity/127)^0.4 on the stiffness, `softness`: a worn felt's compressed outer layer is the hard
part); a harder blow is shorter and so brighter, continuously, with no layers. Onset centroids by
key against the sample's: C3 268 / 225 Hz, C4 376 / 325, C5 541 / 520, C6 1098 / 1042; the ff at
C4 is at 600 Hz where the Full Grand's layers stop at 355.

**Soundboard.** Two boards to choose from (`soundboard`, in #056's Soundboard menu, `?board=modal`
in #032). *Measured*, the default: the board fitted to the Full Grand samples, below. *Modal*: two
synthetic boards (left and right, 100 resonances each from 48 Hz to 4.2 kHz, Q falling from ~40,
radiation rising to 500 Hz) beside a direct path for the dense modes above them; on white noise
the whole is level within 3 dB from 63 Hz to 8 kHz (`tools/board-response.mjs`). The strings pan
from left in the bass to right in the treble as on the instrument.

**The measured soundboard** (`tools/fit_body.mjs`, `body-table.js`, `fir.js`), fitted as the violin
bodies were fitted to the Iowa recordings (`strings/test/fit_body.js`). The Full Grand soundfont plays
every key through OxiSynth at velocities 56, 80 and 104; the model plays the same notes, and its
bridge force (before any board) is measured the same way, a 250 ms window from 30 ms after the
blow. For each partial of each note, found near the model's stiff-string frequency in both spectra,
the level difference sample over bridge is the body's response at that frequency, plus a level per
note and a spectral tilt per key: r(n, k) = g(n) + s(key) log2 k + B(f_k), solved by alternating
robust estimates (g by medians; s a least-squares slope over partial number from the velocity-80
notes, smoothed over keys; B by kernel regression on a 1/48-octave grid, sigma 1/24 octave; residuals
beyond 2.5 MAD trimmed, partials in a notch of either spectrum or in its floor dropped): 5,000
partial differences, left and right fitted apart from the soundfont's own stereo samples. Validated
by 2-fold cross-validation over keys: the held-out partials lie 6.7 / 7.6 dB (L / R) from the fit,
8.3 / 9.1 dB from the modal board. The curve is realized as a 4096-tap minimum-phase FIR (real
cepstrum) run by uniformly partitioned FFT convolution, 0.03 ms a block; it follows the curve within
0.1 dB. A minimum-phase FIR puts all its energy in the first sample, where the samples' attacks build
over 8-15 ms, so a short feedback delay network (four lines of 2.3-6.1 ms, -60 dB in 25 ms) spreads
the onset before it, as a board's modes ring up (`ringUp`). The level by key is closed in a loop:
each key is rendered through the finished chain and its first 250 ms compared with the sample's, the
difference folded into the per-key gain (within -30 and +12 dB), twice; the model then sits within
2 dB of the sample by key, 7 dB louder overall. Beside the curve the model takes, from the same fit, the sample's level by key (smoothed
over keys, within -30 and +12 dB), its spectral tilt per key (fitted from the onset window, 5-45 ms,
where the ear reads brightness) and a boost of the fundamental alone per key (`keyFundamental`,
10-16 dB at C3-C5: the sample's fundamental stands 7-12 dB over its partials there, which no curve
over frequency can give since C4's fundamental and C3's second partial share a frequency), each
applied at the bridge; the tilt and the fundamental are closed in a loop through the finished
chain, as the level is.

What the measurement says of the Full Grand: a bass bump, +15 dB at 30-60 Hz over 250-500 Hz
(its bass fundamentals are strong, which a soundboard's radiation doesn't do), a dip at 250-500,
a rise to 4 kHz, a left-heavy bass and right-heavy treble, mid keys 8 dB louder than the bass and
the top octave 13-30 dB quieter, and a dark pp: its velocity filter takes 20-40 dB off above 1 kHz
at velocities under 60, which no string does, so a soft passage through the model is far brighter
than through the soundfont whichever board plays (`tools/compare.mjs`). Against the Motif the modal
board's passage balance is the flatter (within 7 dB to 4 kHz; the measured board +9 at 63 Hz and
+11 to +21 at 2-4 kHz): the measured board carries the Full Grand's character.

**Dampers and pedals.** The damper is a second decay rate per partial, mixed in by the sustain
pedal's position (CC 64): 0-20 fully damped, 95-127 free, half pedal in between on a curve, so a
released note dies in a quarter second in the middle, half a second in the bass. Sostenuto (CC 66)
latches the dampers of the keys down when it is pressed; una corda (CC 67) shifts the hammer off one
unison string and strikes 15% softer. Keys above F#6 have no dampers. Repedalling catches a ringing
string. CC 7 and 11 scale a channel, pitch bend is +-2 semitones.

**Sympathetic resonance.** The bridge force of every other string goes back into the first
partials of each undamped string, as the bridge's motion projected on the mode's slope; with the
pedal down the other 87 strings answer a struck C4 19 dB below it in all, the loudest (C3, F2, C2)
24 dB down, and the whole stays stable with every key struck fortissimo (the test). A coupling
three times stronger is unstable.

**Levels.** `tools/levels.mjs` evens the loudness of the first 150 ms at velocity 80 across the
compass (+3 dB by A0, -2 dB by C8, at most +10 dB). pp (20) to ff (127) spans 36 dB; a passage plays
2-3 dB over the Motif soundfont through OxiSynth, a C4 at velocity 80 peaks at -10 dBFS, and a soft
limiter above -10 dBFS keeps a stacked fortissimo under full scale (no sample of Appassionata or the
Arabesque reaches it). The hammer's knock and the
damper's hiss are short filtered noise bursts.

## The reference

The soundboard, the inharmonicity, the level and tilt by key and the hammer's voicing are fitted
to the Steinway B of pawchestra's soundfont (`../pawchestra/public/sf/0/0.*.sf3`: the VCSL
recording, CC0, program 0, mono, two velocity layers, no pedal), decoded to
`soundfonts/Steinway_B_VCSL.sf2` by `tools/sf3-to-sf2.mjs` (git-ignored; rebuild it before the fitting
tools). The first fits used the Full Grand soundfont, a dull set whose partials sit 10-20 dB under
the Steinway's and fall faster: the model voiced to it sounded muted, as if a practice pedal were
down. Where the text below cites the Full Grand, it describes that history.

## Against the Motif soundfont

`node physical-piano/tools/compare.mjs midis/deb_clai.mid 'soundfonts/Motif_ES6_Concert_Piano.sf2'`
renders the opening of Clair de lune through both:

| octave band | 63 | 125 | 250 | 500 | 1k | 2k | 4k | 8k Hz |
|---|---|---|---|---|---|---|---|---|
| model minus Motif, dB | -8 | -1 | 0 | 0 | +2 | +2 | +2 | +14 |

Single notes at velocities 30-120 are within 1-3 dB of the Motif's at C2, C4 and C6. The model
has more above 8 kHz (its knock and partials; a sample set rolls off) and less in the lowest band.

What it has that the soundfont doesn't: continuous velocity, half pedal and repedalling,
sostenuto, una corda, string resonance, release noise, no 12 MB download. What the soundfont
has: a recorded Yamaha's body. The model's treble above C6 is the weakest register, as in every
model of this kind: a lumped hammer on a short string gives too smooth a pulse, so partials 2-4
are lifted at the bridge up to 14 dB (`trebleVoicing`).

## Cost and the load governor

Pure JavaScript. A block of 128 frames at 48 kHz has 2.67 ms: idle 0.1 ms; 20 struck keys 0.4 ms;
with the pedal down and the resonance bank (all 88 keys' first partials ringing, ~1,700
resonators) 1.0 ms, on a 2026 desktop in Node. `resonanceBank: false` keeps only the struck
strings resonating (the pianist sets it on phones). Resonators below audibility are culled.
The worklet warms up over its first 88 blocks (one key a block, 235 ms, silent) so a first blow on
a cold key doesn't cost 5 ms in one block; in Node `warmUp()` runs it at once. A load governor in
the worklet watches each block's share of its budget: past 70% it turns the resonance bank off,
then caps the struck voices at 24; each step comes back after 2 s under 35%. #056's status line
shows the load and what is shed. (A worklet that keeps missing its deadline is stopped by the
browser, heard as a few seconds of music and then nothing; the bank at 3 kHz and 12 partials ran
2,100 resonators under the pedal and did that on a laptop.)
