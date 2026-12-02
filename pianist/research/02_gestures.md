# Expressive gestures: what the prototype guesses, and what to measure

`pianist/gestures.js` plans single, timed gestures from the score; `rig.js` adds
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
