# Expressive gestures: what the prototype guesses, and what to measure

`pianist/behaviours.js` plans single, timed gestures from the score (see *The architecture* at the end); `rig.js` adds
the head's to the neck and head bones (through springs, so they have weight),
and `hand-driver.js` adds the hands' to each wrist stroke (`withGestures`).
Performance → Gestures picks a style (`?gest=still|natural|lyrical|romantic|rhythmic|ott`)
and Gesture size scales it (`?gestamt=`); Gesture timeline (`?gtl=1`) shows where they fall.
[#058](../../058_gestures.html) plays each one in a looped drill (`?drill=float`, `pianist/gesture-drills.js`)
with its shape on sliders (`GESTURE_SHAPE`), beside a reference video. Every number below is a first guess
from memory of concert videos. Each should be replaced by one measured from
video (pose and hand tracking at 30-60 fps).

| Gesture | Trigger now | Shape now | Measure |
|---|---|---|---|
| float | the hand free ≥ 0.9 s after a soft or sustained chord, a phrase end, or the last chord | 7-18 cm up over 45 % of 1.3-2.4 s, wrist up to 0.45 rad ahead, palm turned 0.3-0.55 rad, fingers uncurled, down before the next note | height, time to the top, how long it hangs, wrist lead, palm turn, finger opening |
| flick | a loud chord shorter than 0.35 s with ≥ 0.35 s free after | 5-11 cm in 0.16 s, down over the rest | rise time, height against loudness |
| intake | phrase starts; loud chords after a breath | chin up 5-10° from 0.45 s before, highest 60 ms before, 0.4 of it down onto the note | lead time, angle |
| throw | a loud 3+ note chord at high energy with ≥ 0.7 s after; the last chord | head back 11-18° over 0.5 s, eyes 85 % closed, torso back a little | angle, hold, eyes |
| beatNod | each beat (downbeats only in the lighter styles) at high energy with a note on it | 2-3° down, 50 ms in, 160 ms out | phase against the beat, angle, which beats |
| shake | phrases ≥ 2.2 s with mean energy ≥ 0.55 | 3-5 half swings, one per beat (0.3-0.75 s), 9-16° (Ott style), each 12 % smaller, head rolls 0.3 of the yaw, eyes stay on the keys | angle, swings per burst, lock to the beat, eye counter-turn |
| tremble | a right-hand top note ≥ 1.2 s, not loud | roll 1.7° at 2-2.8 Hz | frequency, angle |
| sink | 1.5 s or more of energy under 0.32 | head down up to 6° over 0.8 s, eyes a quarter closed | angle |

Rates on Bach's Prelude in C, Liszt's 2nd Rhapsody and Debussy's 1st Arabesque
(per minute, romantic style): floats 3-4, intakes 5-7, shakes 0.5 (Ott style 2).

Checks: `bun test pianist/test/gestures.test.js` (deterministic; no hand
gesture while a key of that hand is down; shakes go both ways under 25°), and
`pianist/test/rest.mjs` still passes with the final float.

To measure from a video in #058: open the clip under Reference video, pause her
and the clip on the same moment (a chord's onset), press Sync here, then step
both at ¼ or 0.1× and move a gesture's shape sliders until she matches; Copy
shapes gives the numbers for `GESTURE_SHAPE`.

![float in #058](img/058-float.png)
![head shake in #058](img/058-shake.png)

## Measured: the Yes and No pianists of a parody video

"Types of Pianists, Which One Are You" (a YouTube Short, 1080x1920 at 30 fps),
its Yes section 34.6-38.5 s and No section 38.75-42.3 s, frame by frame:
MediaPipe's pose landmarker (nose, eyes, ears) on every frame, and its face
landmarker on a crop round the head where it finds the face (he is nearly in
profile, so it loses him at the far end of each turn). The music's onsets
from the soundtrack (spectral flux). Exaggerated, as a parody, but the timing
holds.

![Yes and No, measured](img/parody-yes-no.png)

| | Yes (nod) | No (shake) |
|---|---|---|
| Size | 24° peak to peak (16-28°), from the ear-to-nose line | 26° peak to peak (15-31°): from about 35° to 62° off facing the camera |
| Rate | one nod a beat: 0.57 s (0.53-0.63), the beat 0.59 s | a full side-to-side every 0.85 s, one swing a beat (the beat about 0.41 s) |
| Timing | lowest 30 ms before the onset (median of 7; -110 to +50 ms) | the far ends of the swings fall near onsets |
| Shape | down 250 ms, up 300 ms: smooth, a brief hold at each end | smooth, nearly sinusoidal; the last two swings smaller (28°, 20°, 15°) |
| Other | shoulders move a quarter as far as the nose; no turn (yaw steady, 58 ± 3°) | the head tilts a little with it; no nod (pitch within ±5°) |

The body tracker's yaw (from where the nose stands out between the ears) was
scaled to the face tracker's on the 54 frames it found the face (median
difference 3.2°). From these: `GESTURE_SHAPE.beatNod` takes the whole beat,
down over 45 % of it to its lowest 30 ms early (`down`, `early`), and
`shake` swings 13° each way. The concert sizes stay smaller than the parody's
(a beat nod of 2.5°).

## #060 Types of Pianists

[#060](../../060_parody.html) plays a short snippet (2 bars of a piece by
default) again and again, a different type each time, captioned as the
videos are: Suffering, Electrocuted, Mummified, Hunched, Possessed, Sleepy,
Blind-as-a-bat, Yes, No, Jazzifying, Sniffing, The stare
(`pianist/parodies.js`). Yes and No use the measurements above, locked to the
snippet's beat; the others are made up. Two of the video's types, named after
mental illnesses, are left out. Her jaw opens for Suffering (the `jaw`
bone, about its -x axis), and she looks into the camera for Jazzifying and
The stare.

![the types](img/060-types.png)

## The architecture: music, behaviours, channels, characters

Every expressive motion she makes goes through four parts:

1. **Music features** (`pianist/music-features.js`): one analysis of the piece:
   the energy curve, accents, phrases, the free time for the eyes, the chords
   with their loudness (against the piece and absolutely), each hand's chords,
   and the beat grid (the MIDI file's, or found from the onsets). The rig,
   every behaviour and the pages read this one analysis.
2. **Behaviours** (`pianist/behaviours.js`, `BEHAVIOURS`): one entry per
   motion, an *event* planned from the features (float, flick, intake, throw
   back, beat nod, head shake, tremble, sink, jolt, glance, phrase blink,
   weight move) or *continuous* (rocking, sway, accent nod, breath and
   shoulders, a held pose, writhe, nodding off, beat swing, sniff, looking at
   the camera). Each says what triggers it, which traits set its rate and
   shape, and which channels it moves.
3. **Channels and the mixer** (`createMixer`): the behaviours add into one set
   of channels. *Smooth* ones go through springs for weight (torso lean, side,
   turn, the accent nod, roll, shoulders; the head's gesture pitch, turn and
   tilt and the torso's lean back with it); *direct* ones are added after the
   springs, for what is quick or locked to the beat (a jolt, a steady nod or
   shake, a held pose); the eyelids and jaw take the largest; how far she looks
   into the camera. The hands' events go onto each wrist stroke. A head shake
   keeps the eyes on the keys; a hand carried over the other keeps its
   crossing lift with no gesture on top. A change of character fades from one
   plan's channels into the next's (`blend`).
4. **Characters** (`pianist/characters.js`): `TRAITS` is one schema of every
   slider (each behaviour's rate and shape, the body's settings the rig keeps
   in its state, a held pose); `CHARACTERS` are named sets of them: Still,
   Natural, Lyrical, Romantic, Rhythmic, Head shakes (Ott), and the twelve
   parodies of #060. `rig.setCharacter(name or traits, { keepBody, blend })`,
   `rig.setTrait(key, value)`, `rig.character`.

The mechanics of playing stay apart from this: the wrist strokes, reaching,
crossing the hands, the hands to her lap (`stroke.js`, `hand-driver.js`,
`rig.js`). #058 draws a slider for every trait and picks any character;
#032's Character menu (`?gest=`) picks one and sets its Body and Head
sliders; #060 plays the parodies one after another. The timeline shows every
event behaviour, the glances she takes as the gaze stands.

**Saved characters.** In #058, Save as… keeps the sliders as a character of
your own (`saveCharacter` in `characters.js`, in this browser's localStorage,
under the key `my:<name>`). It joins the Character menus of #058 and #032 and
#060's cycle of types, and opens with `?char=my:<name>`. Delete removes it;
Export saved and Import… move them as a JSON file to another browser.

**Continuous behaviours on the timeline.** Below the event rows, each
continuous behaviour the character uses (`plan.continuous`) has a row: how far
it moves her, against its own largest in the piece, as an area, and its main
angle as a line (`plan.continuousAt(kind, t)`); a thin shaded band for each over
the whole piece.

`node pianist/test/rigtrace.mjs record|diff` records her motion frame by frame
on three pieces (no rendering, a few seconds) to check a change against.
Moving the motion onto this architecture left Natural within 0.003 rad of
head and torso angle and 0.4 cm at the wrists (a frame's lag in two feedback
terms). `bun test pianist/test/behaviours.test.js`.
