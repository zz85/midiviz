# Automatic sustain pedal

`pedal/auto-pedal.js` writes a sustain pedal (CC 64) for a MIDI file that has none. Most files made in a sequencer, exported from a score (MuseScore, most of the Bach in `midis/`) or arranged for games and films come without a pedal, and a piano plays them dry and choppy. The pianist pages (#032, #045, #049, #050, #054) and #030 use the module.

```js
import { applyAutoPedal, beatsFromMidi, describeAutoPedal } from './pedal/auto-pedal.js'
const s = midiToSchedule(midi)                                   // notation3d/midi-score.js
applyAutoPedal(s, { mode: 'missing', style: 'classical', beats: beatsFromMidi(midi) })
describeAutoPedal(s.autoPedal)   // "automatic: 104 changes, pedalled 98% of the time"
```

- `mode`: `missing` (the default) writes a pedal only where the file has none; `always` replaces the file's; `file` keeps the file's; `off` takes every CC 64 away. A second call with other options starts from the file again (`schedule.fileControlChanges`) and rewrites `controlChanges` in place, so schedules built on it, such as pianist/performed.js's, follow.
- `style`: `classical` (fitted, below), `romantic`, `impressionist`, `dry`, `pop`. Any of the weights can be given directly (`blur`, `silence`, `open`, `harmony`, `change`, `beat`), and the timing (`upLag`, `downGap`, `minGap`, `tail`).
- `beats`: from `beatsFromMidi(midi)`, the bars and beats of the file's time signatures; `null` where the notes aren't on a grid (a recorded performance at the default 120 bpm). A change on a downbeat costs less.
- CC 64 goes to each piano channel that has notes (programs 0-7, or none given), never to drums or to other instruments. Values are 127, or 80-126 (a half pedal) where the blur is close to what the pedal adds; the physical piano (#056) plays the depth, a soundfont synth reads anything from 64 up as down.
- `autoPedal(notes, options)` alone returns `{ events: [{ time, value }], segments, stats }`.

- Una corda (CC 67) comes with it, judged apart: a file with a sustain pedal and no soft pedal gets an automatic una corda (`autoUnaCorda`, below). `unaCorda: false` leaves CC 67 as the file has it; `mode: 'off'` takes both away.

On the pages: **Performance -> Sustain pedal** (As written, else automatic / As written only / Automatic / None) with the readout, and **Pedal style** and **Una corda for soft passages**; in the address bar as `?pedal=` (`missing`, `file`, `always`, `off`), `?pedalstyle=` and `?unacorda=0`. #030 reads the same three keys from the address bar. Her feet play both pedals.

## What pianists do, and what was measured

- Pedagogy. The manuals (Banowetz, *The Pianist's Guide to Pedaling*, 1985) and the history of the technique (Rowland, *A History of Pianoforte Pedalling*, 1993) describe three ways of using the sustain pedal, as Ching and Yang (below) sort them too: **legato** (syncopated) pedal, changed just after a new harmony is struck so the new notes are caught while the old ones are damped, the usual technique since the later 19th century; **rhythmic** pedal, pressed with the note (staccato chords, accents); **anticipatory** pedal, down before the first note, for resonance. The pedal changes with the harmony, above all the bass; it is lifted for rests and staccato that are meant to be heard; low stepwise motion under the pedal is mud, while a treble melody or a run over a held bass harmony is pedalled through, partly or with half pedal, in Romantic music. The Classical and Baroque repertoire is pedalled less.
- Timing. Repp (1996, *Psychology of Music* 24: 199-221; 1997, *Psychological Research* 60: 164-172) measured pedal changes in Schumann's *Träumerei*: the pedal goes up shortly after each chord onset and down again within the same inter-onset interval, with times that follow tempo partly and are consistent for a pianist. In the 17 MAESTRO files in `midis/` (recorded on Disklavier, Hawthorne et al., ICLR 2019) the release comes a median 53 ms after the nearest onset (10th-90th percentile 5-275 ms) and the next press 155 ms after the release (80-1700); in the 96 piano-midi.de files (Bernd Krüger, entered by hand) 13 ms and 111 ms. The module goes up 50 ms after the onset and, for a physical model's dampers, stays up 200 ms (below).
- Measurement and detection from audio: Liang, Fazekas and Sandler built a sensor on the pedal (Piano Pedaller, NIME 2017; *JAES* 66(6), 2018) and detect the pedal from recordings (legato-pedal onsets from sympathetic resonance, EUSIPCO 2018; CNN, ICASSP 2019, frame F1 0.74; transfer learning, IJCNN 2019, F 0.89). Kong et al. transcribe pedal with the notes (*IEEE TASLP* 29, 2021), as #036 can.
- Generating it from symbols: VirtuosoNet (Jeong, Kwon, Kim and Nam, ISMIR 2019) predicts pedal values for each note from MusicXML score features, trained on its own aligned corpus; Ching and Yang (arXiv 2111.01216, 2021) add pedal tokens to a Compound Word Transformer, trained on pop covers whose pedal Kong's transcriber inferred, and note that pop pedals change with beat and chord where classical pedalling has the three techniques above; Yi and Eu (AutoSusPed, a course project) train convolutional and recurrent nets on MAESTRO's CC 64; Pianist Transformer (arXiv 2512.02652, 2025) renders pedalling with the rest of an expressive performance. The Sostenante pedal of the Tonal Interval Space project (Bernardes and colleagues) goes the other way: it holds every note and releases the ones that clash with the harmony the others form.
- Why a model of our own: the learned systems need a score (VirtuosoNet), retraining on our inputs, or run a whole generative model to get a pedal. None ships as a small browser module for an arbitrary MIDI file. The approach here takes the pedagogy's rules as a cost, and its weights are fitted on the pedalled files we already have.

## How

1. Notes within 35 ms are one onset; each onset is a place the pedal may change.
2. A dynamic programme splits the piece into segments of up to 16 onsets and 5 s, each pedalled or dry, maximising over the pedalled ones

   `harmony * H + open * length - blur * D - silence * S`, less `change * (1 - beat * strength) + offbeat` for each change, `offbeat` only where the change's onset is on a half beat or no beat (and the file has beats).

   For every pair of notes that the pedal makes sound together beyond their written overlap, both decaying with a time constant by register (3.0 s below E2, 1.6 s to B3, 0.8 s to G#5, 0.4 s above), H is that extra overlap weighted by the interval's consonance and D by its roughness (semitone 1, major seventh 0.85, whole tone 0.55, tritone 0.3, fifths and octaves near 0; a compound interval 0.55 or 0.3 of the simple one; low clashes up to 1.6 times rougher, those above E5 half). S is the time in the segment when no key is held, which the pedal would fill. A key struck again ends its old note's ring there. Each sum is a few exponentials kept per decay class, so a segment costs O(1) once its notes are in: 130 ms for an average file in Node, under 0.5 s for a Liszt rhapsody.
3. Each pedalled segment after another starts with a legato change: up 50 ms after its first onset and down 200 ms later (`clear`), while the onset's longest note is still held. Where that note is let go sooner, the pedal goes down 20 ms before it goes and up 200 ms before that, as early as 150 ms ahead of the onset (`preLift`), so the old harmony stops a moment early, as in a quick change; the dampers stay 40 ms on the strings at the least. After a dry stretch the pedal goes down 30 ms after the onset. The last chord rings 1.2 s past its end.

## How long a change takes

A physical model's dampers take time to stop the strings, as a piano's do. On Dussek's Grand B (`dussek/`, #059), with a chord held under the pedal and the pedal lifted for a moment, the chord is down 4 dB after a 50 ms lift, 12 dB after 120 ms, 25 dB after 250 ms, 31 dB after 500 ms (Grand A and Upright A within 4 dB of these); its room, sympathetic resonance and the ring of the strings as the dampers lift change these by 1-3 dB, so the engine's settings aren't what holds the sound. A soundfont synth releases its notes in its own release time, whatever the dampers would do, so a short change sounds clean there and blurred on a model.

The first timing (up 50 ms after the onset, down 120 ms later, and on fast notes up 45 ms before and down 20 ms after the onset, 65 ms in all) left the old harmony 17 dB under the new one on a slow arpeggio and 10 dB under on a fast one, on Grand B (`node pedal/test/dampers.mjs`: arpeggios of C major then D flat major, the old chord rendered alone under the auto pedal's events): Dussek sounded as if the pedal were stuck. With the 200 ms change, 25 dB and 20 dB (Upright B: 24 and 23). The agreement with the files' own pedals is the same (macro F1 52.4 against 52.5, changes 51.8 against 52.0): the files' players (piano-midi.de) change in 111 ms at the median and the MAESTRO pianists in 155, on Disklavier pianos whose dampers are real.

## Una corda

The soft pedal shifts the action so each hammer strikes fewer strings, for whole soft passages rather than single notes. In the 12 MAESTRO files in `midis/` whose pianists use it, the notes under it are a median 0.06-0.23 lower in velocity than the rest of the piece (0.31-0.51 against 0.43-0.68), and it stays down a median 2-40 s (10 s over the files). `autoUnaCorda` takes the piece's loudness as the median velocity of the onsets within 2 s each side, and puts the pedal down where that is under 0.3, or under both 0.5 and the piece's median less 0.05, for 4 s or more, bridging a louder moment under 1.5 s. It goes down 80 ms before the first soft onset and up 30 ms before the first louder one. A file whose notes all have one velocity, as most sequenced files do, gets none.

`node pedal/test/eval-una-corda.mjs` against those 12 files, in 100 ms frames: F1 50.9, macro F1 60.8, accuracy 68.4%, down 23% of the time where the pianists have it down 40%. A threshold at the piece's median scores higher (F1 61) but puts it down for half of every piece; the setting chosen keeps it to the soft passages. On the other 154 files: none in 29, a median 19% of the time; Clair de lune 65%, Jimbo's Lullaby 91%, the E minor Prelude 69%. Pianists who never use it (piano-midi.de writes no CC 67) have no say in this. The physical piano (#056) plays it 15% softer and shifts the hammer off one string; the soundfont synths ignore CC 67.

## Where the changes land

`node pedal/test/where.mjs [--auto]` places each pedal release at the onset before it and counts where those onsets are: on which beat, on a chord change (#041's `harmony/harmony.js`), at a phrase start (`pianist/rig.js`'s phrase rule), against every onset of the music. On the 114 files (beats on the 96 with a grid):

| | downbeat | other beat | off the beat | on a chord change | at a phrase start |
|---|---|---|---|---|---|
| every onset (chance) | 11% | 22% | 67% | 20% | 4% |
| the players' changes | 39% | 43% | 19% | 49% | 5% |
| the players' lifts (up over 0.5 s) | 32% | 40% | 28% | 38% | 10% |
| automatic, before | 34% | 34% | 31% | 47% | 5% |
| automatic, with `offbeat` | 36% | 39% | 26% | 48% | 5% |

The beat pulls hardest: 81% of the players' changes are on a beat. Half are on a chord change, but they change at only 34% of #041's chord changes, pedalling through passing chords. Phrases hardly count for changes (5% against 4% by chance); the longer lifts come at a phrase start 2.5 times as often as chance, before 22% of phrase starts.

The automatic pedal changed off the beat too often, so a change on a half beat or none now costs `offbeat` (0.3) more, and a change costs 0.35 in place of 0.4 so that as many are kept. Counted as `eval.mjs` counts (an onset within 60 ms of a beat or of a half beat in compound time): off the beat 29.7% -> 21.3%, the players 19.0%; macro F1 52.4 as before, change F1 51.8 -> 51.5, pedalled 77.6% -> 76.2%. The same weight helps Romantic, Impressionist and Pop (off the beat 28-29% -> 21-22%, F1 the same or up: Chopin, Liszt and Rachmaninoff with Romantic, change F1 55.0 -> 55.6). Dry keeps 0: with any off-beat cost its Mozart change F1 falls (53.0 -> 49.9 at 0.1), since its changes are cheap and the cost shuts out those on the beat too.

## How well

`node pedal/test/eval.mjs` takes every file in `midis/` with a pedal of its own (113: 96 from piano-midi.de, 17 from MAESTRO; orchestral reductions left out), removes the pedal, writes one, and compares it with the file's. Frames are 10 ms with each gap under 0.3 s closed, so they compare pedalled stretches with dry ones; macro F1 averages the F1 of the pedalled frames and of the dry ones (holding the pedal down throughout scores about 39). A change counts where a release of ours is within 0.25 s of one of the file's.

| | macro F1 | change F1 (P / R) | pedalled |
|---|---|---|---|
| automatic, classical | 52.4 | 51.5 (50.9 / 58.5) | 76% |
| a change at every new lowest note | 37.8 | 27.9 (17.4 / 95.3) | 99% |
| held throughout | 38.6 | 0 | 100% |
| none | 23.2 | 0 | 0% |
| the files' own | | | 65% |

On the 96 piano-midi.de files: macro 53.5, changes 55.6. On the 17 MAESTRO files (Bach and Schumann played by competitors): macro 46.8, changes 31.6; these pianists pedal Bach 34% of the time, often in short touches that no rule of the harmony predicts. By style: Mozart with `dry` scores macro 65.2 against 56.3 with `classical`; the 35 Chopin, Liszt and Rachmaninoff files with `romantic` score a frame F1 of 83.0 (classical 74.9) at the same macro and change F1, pedalling 91% of the time where the files pedal 72%; Debussy, Ravel and Satie score within a point with `classical` and `impressionist` (macro 54.9 and 53.9).

The weights were chosen by grid search on these same 113 files, so the numbers are a fit and not a held-out test, and the piano-midi.de files are one person's pedalling. A pedal is a matter of taste: two pianists' pedals on one piece also differ.

## Tests

- `node --test pedal/test/auto-pedal.test.mjs`: 12 tests: intervals, broken chords pedalled and changed at each new harmony, the legato change's timing, a detached chromatic bass and staccato chords left dry, event order, the modes and channels of `applyAutoPedal`, beats from a file's grid and none from a performance, a strong beat's cheaper change, a second call starting from the file; the una corda down through a 12 s soft passage and up before the loud one, none for a 2 s dip or a single velocity, and judged apart from the file's sustain pedal.
- `node pedal/test/eval.mjs [--style romantic] [--files regex] [--rows] [--opts '{"blur":8}']`: the comparison above.
- `node pedal/test/where.mjs [--auto] [--files regex]`: where the files' (and the automatic) pedal changes land, as above (2 min).
- `node pedal/test/dampers.mjs [grand_b] [--clear 0.12,0.2]`: how far a change of each length takes the old chord down on a Dussek instrument.
- `node pedal/test/eval-una-corda.mjs [--rows] [--opts '{"soft":0.45}']`: the una corda's comparison.
- `node pedal/test/pages.mjs`: #032, #045 and #054 headless (the folder served at `BASE`, playwright-core and Chromium as in `ui/test/pathtrace-url.mjs`): a file without a pedal gets one, None takes it away and Automatic brings it back while it plays, a file's own pedal is kept and gets an una corda that the checkbox takes away, and `?pedal=always&pedalstyle=romantic` is read.

## Next

- Sostenuto (CC 66) for a held bass under a dry texture.
- A pedal from the hands: change where her left hand leaves a bass note it can't hold (#032's fingering knows).
- A learned model on MAESTRO's 200 hours, in a worker, beside these rules.
