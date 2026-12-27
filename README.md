Midi Visualization Experiments

Browser experiments with MIDI, piano and violin rendering, synthesis and audio analysis. How each one works, with numbers, sources and tests, is in the [changelog](CHANGELOG.md).

[MidiViz Piano](midiviz_piano.html) - Main player with sepia theme UI

## Audio analysis

- [#042 AugmentedNet](042_augmentednet.html) - a trained Roman numeral network (ISMIR 2021) on onnxruntime-web, alongside #041 ([details](CHANGELOG.md#20-oct-2026))
- [#041 Harmony](041_harmony.html) - chords, Roman numerals, cadences and keys of a MIDI file, live ([details](CHANGELOG.md#20-oct-2026))
- [#040 Rhythm](040_rhythm.html) - beats, tempo, meter and swing from the microphone ([details](CHANGELOG.md#20-oct-2026))
- [#039 Tuner](039_tuner.html) - fast, accurate chromatic and string tuner; installable, works offline ([details](CHANGELOG.md#20-oct-2026))
- [#036 Transcription on ONNX](036_onnx_transcription.html) - audio → MIDI with Basic Pitch and Transkun on onnxruntime-web ([details](CHANGELOG.md#17-oct-2026))
- [#035 Basic Pitch](035_basic_pitch.html) - audio → MIDI with Spotify's Basic Pitch on TensorFlow.js, live from the mic ([details](CHANGELOG.md#17-oct-2026))

## Pianist and piano

- [#060 Types of Pianists](060_parody.html) - a parody: the pianist plays the same two bars again and again, a different type each time (suffering, electrocuted, mummified, hunched, possessed, sleepy, blind as a bat, yes, no, jazzifying, sniffing, the stare), captioned like the videos, in 9:16 for a Short; Yes and No measured frame by frame from one ([notes](pianist/research/02_gestures.md#060-types-of-pianists), [details](CHANGELOG.md#2-dec-2026))
- [#059 Dussek](059_dussek.html) - [Dussek](https://ccoors.github.io/dussek/)'s physically modelled pianos, harpsichords, harps and percussion: its Rust engine compiled to WebAssembly in an AudioWorklet, all 41 instruments, live parameters, temperaments and microphones; against the native build -119 dB, 12% of a core; a sound on #032, #045, #030, their video export and #022 ([notes](dussek/README.md), [details](CHANGELOG.md#2-dec-2026))
- [#058 Gestures](058_gestures.html) - the pianist's expressive gestures one at a time: her hand floating up after a soft chord, the flick after a loud one, the intake before a phrase, the head thrown back, beat nods, Alice Sara Ott's head shakes, the tremble and the sink, each with a looped drill, its rate and shape on sliders, a timeline of where a piece calls for them and a reference video in sync; on #032 too, as Performance -> Gestures and Gesture timeline ([notes](pianist/research/02_gestures.md), [details](CHANGELOG.md#1-dec-2026))
- [#057 Modal Steinway](057_modal_steinway.html) - a piano as measurement, #056's counterpart: per-note partial sets (frequencies, attack levels, two-stage decays, unison beating) fitted from dry headless renders of a reference engine's NY Steinway D, played as banks of complex rotators plus a fitted 5-band hammer thump in one AudioWorklet, interpolated across 18 notes × 4 velocity layers ([notes](modal-piano/README.md), [details](CHANGELOG.md#28-nov-2026))
- [#056 Physical Piano](056_physical_piano.html) - a piano as physics and no samples: felt hammers on stiff strings, a modal soundboard, three pedals with half pedal, sympathetic resonance, in one AudioWorklet, its soundboard measured from the Full Grand samples; a sound for the pianist and every stage with a hall (#030, #032, #038, #045, #049, #050, #054: Sound -> Physical model) and a synth in #022 ([notes](physical-piano/README.md), [details](CHANGELOG.md#28-nov-2026))
- [#054 Afterglow Lake](054_afterglow_lake.html) - #045's pianist on the lake of Afterglow at dusk: its sky, mountains and water, which mirrors her and rings from the piano's legs with each note; also a stage set in [#032](032_pianist.html?stage=lake), [#045](045_pathtracer.html?scene=lake) and [#038, the duo](038_duo.html?stage=lake) ([notes](lake/README.md), [details](CHANGELOG.md#25-nov-2026))
- [Afterglow's concert grand](032_pianist.html?piano=afterglow) - Afterglow's procedural 2.74 m concert grand (MIT) as a third instrument for the pianist on #032 and #045, beside the concert grand and the upright: Instrument -> Afterglow concert grand ([details](CHANGELOG.md#27-nov-2026))
- [#052 Grand Action](052_grand_action.html) - the concert grand's double-escapement action, key to hammer and damper, timed to the note; slow motion, x-ray and a trace of one key ([details](CHANGELOG.md#13-nov-2026))
- [#050 Engraved Score](050_sheet_engraved.html) - #045's pianist with the score engraved by nwc-viewer over her: systems scroll in, the cursor goes from note to note and note heads light as they sound; in videos too ([notes](sheet/README.md), [details](CHANGELOG.md#1-nov-2026))
- [#049 Score Scan](049_sheet_scan.html) - #045's pianist with the printed page (Bach-Gesellschaft, 1853) sliced into systems over her, bars and barlines found in the scan; in videos too ([notes](sheet/README.md), [details](CHANGELOG.md#1-nov-2026))
- [#047 Wardrobe](047_wardrobe.html) - try hair, dresses, fabrics, shoes and colours on the pianist in one click each; realistic, stylized or cel-shaded, path-traced stills ([notes](wardrobe/README.md), [details](CHANGELOG.md#22-oct-2026))
- [#045 Path-traced Pianist](045_pathtracer.html) - #032 path traced: three-gpu-pathtracer and MuTracer, stills and video, against the page's own picture ([notes](pathtrace/README.md), [details](CHANGELOG.md#21-oct-2026))
- [#032 Pianist](032_pianist.html) - a pianist at a concert grand playing any MIDI file, filmed by an automatic director; Lesson mode adds first-person or top-down study, finger numbers, lit keys, chord stepping and optional pause at every chord; [character notes](pianist/README.md), [liner notes](liner/README.md) ([details](CHANGELOG.md#19-oct-2026), [the piano playing what her hands play](CHANGELOG.md#23-nov-2026), [in the park](032_pianist.html?stage=park), [playing Debussy's Arabesque there](032_pianist.html?stage=park&song=midis/deb_arabesque_1.mid) ([details](CHANGELOG.md#26-nov-2026))) and [YouTube Shorts](pianist/README.md#youtube-shorts) ([details](CHANGELOG.md#20-oct-2026))
- [#031 RoboPianist vs #029](031_robopianist.html) - MuJoCo Shadow Hands: their RL policy against our fingering ([details](CHANGELOG.md#15-oct-2026))
- [#030 Concert Stage](030_concert_stage.html) - the grand on a spotlit stage, pianist hands, lesson mode, hall reverb, MP4 export ([details](CHANGELOG.md#15-oct-2026))
- [#029 Piano Fingering](029_piano_fingering.html) - automatic fingering from MIDI, shown as hands ([details](CHANGELOG.md#15-oct-2026), [checked on her hands, and a baseline to test changes against](CHANGELOG.md#13-nov-2026))
- [#028 Grand Piano](028_grand_piano.html) - a physically based concert grand built in code ([details](CHANGELOG.md#14-oct-2026))
- [#027 JabTunes Reimagined](027_jabtunes_reimagined.html) - the 2009 JabTunes piano in three.js ([details](CHANGELOG.md#13-oct-2026))
- [#026 JabTunes (recovered)](026_jabtunes_recovered.html) - an HTML5 port of jabtunes.com as archived in 2010 ([details](CHANGELOG.md#13-oct-2026))
- [#055 Rolling Reveal](055_notation_reveal.html) - #025's score drawn only as it plays, or blown away once played, notes coming and going as dandelion seeds or curl dust ([details](CHANGELOG.md#28-nov-2026))
- [#025 Notation 3D](025_notation_3d.html) - 3D sheet music with bouncing balls ([details](CHANGELOG.md#1-oct-2026))

## Violin and strings

- [#053 OMR against the MIDI](053_omr_eval.html) - ScoreShift reads the 17 pages of the Sibelius 2 viola part; every note head is checked against the symphony's MIDI, page by page, and the OMR fixed where the errors clustered: 86.8% → 95.2% of notes at the right pitch ([notes](omr-eval/README.md), [details](CHANGELOG.md#16-nov-2026))
- [#051 Duo in the Park](038_duo.html?stage=park) - #038's duo on the lawn under the tree of Sorairo's hillside: sky, grass, wind, birds and painterly post, at any hour ([details](CHANGELOG.md#2-nov-2026); [the pianist alone in it](032_pianist.html?stage=park) ([details](CHANGELOG.md#23-nov-2026)))
- [#048 Bowed Violin](048_bowed_violin.html) - play a physical bowed-string model as violin, viola, cello or double bass, with pressure, bow position, vibrato, body responses, room sound and Web MIDI ([notes](physical-violin/README.md))
- [#046 Score Fingering](046_score_fingering.html) - photograph or open a PDF of printed music, auto-detect violin/viola, choose among ranked fingerings, edit the reading, read it as a score with playback, metronome, page turns and pen ink, and export annotated pages ([notes](score-fingering/README.md), [details](CHANGELOG.md#21-oct-2026))
- [#038 Duo](038_duo.html) - the violinist and the pianist on one stage, from the score, with expression modelled on recordings; or from any MIDI file you open ([details](CHANGELOG.md#18-oct-2026), [score and expression](CHANGELOG.md#21-oct-2026), [your MIDI files](CHANGELOG.md#1-nov-2026), [Brahms Op. 78 from the first edition](midis/tools/transcribe/README.md))
- [#037 Violinist](037_violinist.html) - an anime-style violinist playing the solo part of a violin piece, from its score ([details](CHANGELOG.md#18-oct-2026), [score input](CHANGELOG.md#21-oct-2026))
- [#034 Violin Sound Lab](034_violin_sound.html) - six violin engines to compare by ear, from physical models to samples; the physical models also play viola, cello and double bass ([details](CHANGELOG.md#17-oct-2026), [the bass and bow-hair compliance](CHANGELOG.md#17-nov-2026))
- [#033 Violin & Viola Fingering](033_violin_fingering.html) - automatic fingering for violin, viola, cello and double bass ([details](CHANGELOG.md#16-oct-2026))
- Research: [violin sound in the browser](strings/research/03_violin_sound.md), [commercial modelled violins](strings/research/05_commercial_violins.md), [audio → MIDI](transcription/research/01_audio_to_midi.md)

## Line Rider

- [#044 Bosh](044_bosh.html) - generate verified Line Rider tracks from MIDI, with synchronized take-offs and landings, forced inline loops, wild-track controls and `.track.json` export ([notes](bosh/README.md))

## Synthesia-style players and synths

- [#024 Minimal UI](024_minimal_ui.html) - the MidiViz player with a minimal interface
- [#023 Background Playback](023_synthesia_background.html) - AudioWorklet MIDI clock, keeps playing in background tabs ([details](CHANGELOG.md#5-jan-2026))
- [#022 Multi-Synth](022_synthesia_multi_synth.html) - switch between OxiSynth, SpessaSynth, FluidWeb and the physical piano while playing ([details](CHANGELOG.md#3-jan-2026))
- [#021 OxiSynth SF3](021_synthesia_oxisynth_sf3.html), [#020 SpessaSynth](020_synthesia_spessasynth.html), [#019 OxiSynth Worker](019_synthesia_oxisynth_worker.html), [#018 OxiSynth](018_synthesia_oxisynth.html) - WASM soundfont synths ([details](CHANGELOG.md#3-jan-2026))
- [#017 FluidWeb](017_synthesia_fluidweb.html) - RustySynth WASM with SF2 soundfonts ([details](CHANGELOG.md#2-jan-2025))
- [#016 Three.js](016_synthesia_threejs.html), [#015 WebGL](015_synthesia_webgl.html), [#014 Synthesia](014_synthesia.html) - falling notes over an 88-key piano ([details](CHANGELOG.md#27-dec-2024))
- [#013 Physical Model](013_physical_model.html) - MIDI playback with our own piano synthesis ([details](CHANGELOG.md#27-dec-2024))

## Early visualizations

- [#012 Merry Spiral](012_merry_spiral.html), [#011 Sucking star](011_sucking_star.html), [#010 Fountain rain](010_fountain_rain.html), [#009 Lighted piano roll](009_piano_lights.html) ([details](CHANGELOG.md#26-jan-2021))
- [#008 Spiral path](008_spiral_path.html) ([details](CHANGELOG.md#4-feb-2018)), [#007 Spiral](007_spiral.html) ([details](CHANGELOG.md#23-jan-2018)), [#006 Hammers](006_hammers.html), [#005 Keyboard](005_keyboard.html), [#004 SoundFont](004_soundfont.html) ([details](CHANGELOG.md#21-jan-2018))
- [#003 Balls with controls](003_ballsy.html), [#002 Balls](002_balls.html), [#001 Piano Roll](001_basic_piano_roll.html) ([details](CHANGELOG.md#20-jan-2018))

## Scores

- [Scores](scores/index.html) - sheet music to read, print and play: Happy Birthday for oboe, viola, double bass and piano, with parts, the MuseScore file and an audio preview

## Tools and tests

- [ui/settings.js](ui/settings.js) - the settings store behind the controls of #032, #045 (#049, #050, #054) and #038: one schema per page, bound to its markup, kept in the address bar ([details](CHANGELOG.md#26-nov-2026)); [ui/studio.js](ui/studio.js) - the studio panel over every setting (`?studio=1` or the ` key), with the hands' baked tracks as graphs, while the menus keep the audience's short list ([details](CHANGELOG.md#27-nov-2026))
- [pedal/auto-pedal.js](pedal/README.md) - an automatic sustain pedal for MIDI files without one, from the harmony, the register and the articulation, with legato pedal changes timed as pianists play them, and una corda for long soft passages; on #032, #045 (#049, #050, #054) and #030 as Performance -> Sustain pedal ([details](CHANGELOG.md#28-nov-2026))
- [sampler/](sampler/README.md) - a sampled piano: the Upright Piano KW (FreePats, CC0) as the older upright's own sound on #032 and #045, pitched between its recorded keys, with dampers, half pedal and una corda ([details](CHANGELOG.md#2-dec-2026))
- [WebMscore](webmscore.html) - MuseScore's renderer (libmscore in WebAssembly): load scores, export SVG / PDF / MIDI ([details](CHANGELOG.md#15-mar-2026))
- [SF3 to SF2 Converter](test_sf3_to_sf2.html), [FluidWeb Piano Test](fluidweb/fluidweb_piano_test.html), [FluidWeb Piano (ScriptProcessor)](fluidweb/fluidweb_piano_scriptprocessor.html), [FluidWeb Test](fluidweb/fluidweb_test.html), [Audio Test](audio_test.html), [Piano Test](piano_test.html)

More ideas
- using lines
- fountain rain
- tonejs
- note/color buckets
