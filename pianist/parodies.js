// The pianist parodies of #060: one short snippet played again and again,
// a different "type of pianist" each time, after the "Types of pianists"
// parody videos. Each type is the pianist's own settings (posture, rocking,
// sway, how much she moves) and, on top, her head, eyelids, jaw, lean and
// gaze as functions of time and the beat. The Yes and No types use the nod
// and shake measured from such a video (pianist/research/02_gestures.md):
// a nod a beat, 12 degrees each way, lowest 30 ms before the onset; a shake
// swinging once a beat, 13 degrees each way.
//
// at(t, b) gets the song time t and the beat at it, b = { P (beat period, s),
// ph (0..1 through the beat), k (beat index), u (s since the type began),
// onsetAgo (s since the last onset) }, and returns any of
// { pitch, yaw, roll (rad, head; pitch > 0 up), lid (0..1 closed), jaw (0..1 open), lean (rad, forward), cam (1: she looks at the camera) }.
const TAU = Math.PI * 2
const sm = u => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u))
const DEG = Math.PI / 180
const hash = k => { const x = Math.sin(k * 127.1 + 0.5) * 43758.5453; return x - Math.floor(x) }
// the measured nod: down over 45 % of the beat to its lowest 30 ms before the onset, up over the rest
const nod = (b, amp) => { const dn = 0.45, p = (b.ph + 0.03 / b.P + 1 - dn) % 1; return p < dn ? -amp * (0.5 - 0.5 * Math.cos(Math.PI * p / dn)) : -amp * (0.5 + 0.5 * Math.cos(Math.PI * (p - dn) / (1 - dn))) }

export const PARODIES = {
  suffering: { label: 'Suffering', rig: { posture: -0.3, rock: 0.6, sway: 0.8, nod: 0.3, expr: 0.8 },
    at: (t, b) => ({ pitch: 0.5 * sm(b.u / 0.8) + 0.07 * Math.sin(TAU * t / 1.7), roll: 0.14 * Math.sin(1.1 * t), lid: 0.95, jaw: 0.35 + 0.2 * Math.sin(2.3 * t) ** 2, lean: -0.16 }) },
  electrocuted: { label: 'Electrocuted', rig: { posture: -0.35, rock: 0, sway: 0, nod: 0, expr: 0.2 },
    // rigid, and a jolt on each phrase start, downbeat and loud chord (the page's b.joltAgo, b.jolt):
    // the head snaps one way and back in 80 ms, the body jerks back, the eyes go wide, a buzzing
    // tremor dies away over half a second
    at: (t, b) => { const d = b.joltAgo ?? 9, s = b.jolt ?? 0, dir = hash(b.joltK ?? 0) < 0.5 ? 1 : -1
      const snap = s * Math.exp(-d / 0.08) * Math.cos(d * 60), buzz = s * Math.exp(-d / 0.35) * Math.sin(d * 2 * Math.PI * 22)
      return { pitch: 0.06 + 0.16 * snap + 0.03 * buzz, yaw: dir * (0.18 * snap + 0.025 * buzz), roll: -dir * 0.1 * snap, lid: 0, jaw: 0.02 + 0.2 * Math.max(0, snap), lean: -0.06 - 0.1 * Math.max(0, snap) } } },
  mummified: { label: 'Mummified', rig: { posture: -0.2, rock: 0, sway: 0, nod: 0, expr: 0 },
    at: () => ({ pitch: 0.3, lid: 0.62, jaw: 0, lean: -0.05 }) },
  hunched: { label: 'Hunched', rig: { posture: 1.6, rock: 1.4, sway: 0.6, nod: 0.6, expr: 1 },
    at: (t, b) => ({ pitch: -0.22, lean: 0.14 + 0.03 * Math.sin(TAU * t / (4 * b.P)), lid: 0.2 }) },
  possessed: { label: 'Possessed', rig: { posture: 0.7, rock: 4, sway: 5, nod: 2, expr: 2 },
    at: (t, b) => ({ pitch: 0.12 * Math.sin(TAU * t / (2 * b.P)), roll: 0.28 * Math.sin(Math.PI * t / b.P), yaw: 0.18 * Math.sin(TAU * t / (3 * b.P) + 1), lean: 0.16 * Math.sin(TAU * t / (2 * b.P) + 0.6), lid: 0.4, jaw: 0.12 }) },
  sleepy: { label: 'Sleepy', rig: { posture: 0.6, rock: 0.3, sway: 0.3, nod: 0, expr: 0.4 },
    // nodding off over 2.4 s, then a start back up
    at: (t, b) => { const c = (b.u % 2.6) / 2.6, d = c < 0.85 ? sm(c / 0.85) : 1 - sm((c - 0.85) / 0.06)
      return { pitch: -0.08 - 0.42 * d, roll: 0.12 * d, lid: 0.7 + 0.28 * d, lean: 0.06 * d } } },
  blind: { label: 'Blind-as-a-bat', rig: { posture: 1.6, rock: 0.5, sway: 0.4, nod: 0.4, expr: 0.6 },
    at: (t, b) => ({ pitch: -0.36, yaw: 0.05 * Math.sin(TAU * t / (2 * b.P)), lean: 0.36, lid: 0.5 }) },
  yes: { label: 'Yes', rig: { posture: 0.5, rock: 0.6, sway: 0.4, nod: 0, expr: 0.8 },
    at: (t, b) => { const p = nod(b, 12 * DEG * 2); return { pitch: p + 12 * DEG, lean: -0.25 * p * 0.3 } } },
  no: { label: 'No', rig: { posture: 0.5, rock: 0.4, sway: 0.2, nod: 0, expr: 0.8 },
    // once a beat to the other side, the far end of each swing on the beat
    at: (t, b) => ({ yaw: 13 * DEG * Math.cos(Math.PI * (b.k + b.ph)), roll: 0.25 * 13 * DEG * Math.cos(Math.PI * (b.k + b.ph)), pitch: 0.03 }) },
  jazzy: { label: 'Jazzifying', rig: { posture: 0.2, rock: 1.2, sway: 1.6, nod: 1, expr: 1.2 },
    // she looks round at you, the head rolling with a two-beat swing, a bob on the off-beat
    at: (t, b) => ({ cam: 1, roll: 0.12 * Math.sin(Math.PI * (b.k + b.ph)), pitch: -0.05 * Math.sin(Math.PI * b.ph) ** 2, lid: 0.35, jaw: 0.06, lean: -0.04 }) },
  sniffing: { label: 'Sniffing', rig: { posture: 1.6, rock: 0.4, sway: 0.8, nod: 0.3, expr: 0.6 },
    // nose down at the keys, following the hands, a quick sniff three times a second
    at: (t, b) => ({ pitch: -0.48 + 0.04 * Math.max(0, Math.sin(TAU * 3 * t)) ** 4, yaw: 0.08 * Math.sin(TAU * t / 2.2), lean: 0.42, lid: 0.3 }) },
  staring: { label: 'The stare', rig: { posture: 0.4, rock: 0.2, sway: 0.1, nod: 0, expr: 0.3 },
    // turns to you, chin down, eyes wide, and doesn't let go
    at: (t, b) => ({ cam: 1, pitch: -0.12, roll: 0.06 * sm(b.u / 2), lid: 0, jaw: 0 }) },
}
export const PARODY_ORDER = ['suffering', 'electrocuted', 'mummified', 'hunched', 'possessed', 'sleepy', 'blind', 'yes', 'no', 'jazzy', 'sniffing', 'staring']
