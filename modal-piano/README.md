# Modal Steinway: a piano fitted from renders

> [Experiment #057](../057_modal_steinway.html) (28 Nov 2026). This directory
> carries the runtime (`piano-core.js`, `worklet.js`, `main.js`,
> `data/steinway-d.json`); the fitting pipeline, the A/B renders (54 MB) and the
> engine analysis referenced below live in the source tree, not here. The port
> adds an 88-key pointer keyboard, MIDI-file song playback through the worklet's
> sample-accurate schedule, and auto-start on first input.

A JS/Web Audio piano whose parameters are **fitted from, and verified against, dry
headless renders of a reference engine** — a commercial physically-modelled piano,
its "NY Steinway Model D" preset with reverb and effects off, a single centered
mic, mono.

Run: serve the repo and open `057_modal_steinway.html`. Keys play chromatically
from MIDI 48 (oct± buttons), Space = sustain pedal, pointer keyboard, songs and
MIDI input supported.

## Which model path, and why

Analysis of the reference engine (in the source tree) recovered its string as a
**waveguide loop with 5 scattering junctions**, whose coefficients are built at
note-on from interpolated per-note **pole sets**. The pole→junction mapping is
still open. Until that lands, this implementation takes the honest data-driven
path, which matches the engine's own data shape: **per-note pole sets,
synthesized directly as a modal resonator bank**. Each voice = one complex
rotator per partial (2 mul + 2 add per sample, unit radius, amplitude enveloped
separately) + a fitted 4-band attack-noise burst.

Per partial, fitted from the renders [F]:
- exact frequency (stored as deviation from the `k·f0·√(1+Bk²)` inharmonicity curve — the
  engine's dispersion is *not* a pure B curve, especially in the bass),
- attack amplitude, **two decay rates with a breakpoint** (double decay),
- **unison beating**: dominant 0.15–8 Hz envelope modulation (rate + depth); a beating partial
  becomes two rotators at f ± rate/2 with amplitude ratio from the depth, power-normalized so the
  fitted (beat-averaged) decay is not double-counted. The engine runs 1–3 coupled unison string
  loops per note with geometric coupling weights, so bass partials really beat
  (up to ~12 dB peak-to-peak at 0.3–1 Hz).
- per note: f0 (stretch tuning), B, damper release rate (none above MIDI ~94, matching the real
  damper range), 5-band thump gains (150 Hz band added for the bass knock).

Simplified/calibrated [C]: single mono output, thump as enveloped filtered noise (22 ms decay).
Onset phases and rise times are measured per partial (twang round below); a restruck key's old
voice is softened by its decay progress rather than cut (velocity round below).

## Data

`data/steinway-d.json` (~150 kB): 18 notes × 4 velocity layers (32/64/96/127), up to 110
partials each (bass strings ring far past k=60; the earlier 60-partial cap cost 6–18 dB of
sustained 2.5–5 kHz content in the bottom octaves), analysed from 8 s dry renders.
The engine's trial build mutes keys 85/90/92; the fit grid avoids them. Interpolation at play time:

- partial frequencies interpolate by partial index (string identity),
- amplitude/decay envelopes interpolate **in frequency** (hammer+soundboard shape lives in Hz —
  interpolating by index smeared the spectral envelope by >10 dB mid-range),
- velocity layers interpolate linearly in dB (slight extrapolation above 127).

## Verification (A/B against the reference engine)

The A/B metric (source tree) probes both WAVs on the reference's fitted partial grid (±0.8%
tolerant probe; frequency deviation reported separately). Audibility-weighted: partials within
45 dB of the note's strongest.

| Set | attack amps | partial freq | late decay | 5-band envelope |
|---|---|---|---|---|
| Training (18 notes, vel 96) | **2.8 dB** | 4.9 c | 1.8 dB/s | 2.8 dB |
| Held-out notes, vel 48 (17 unfitted notes) | **6.2 dB** | 6.9 c | 1.7 dB/s | 2.8 dB |
| Held-out notes, vel 112 (unfitted velocity too) | **8.3 dB** | 8.4 c | 2.8 dB/s | 2.8 dB |

(The amp numbers are ~1 dB higher than the pre-beating build: a split partial pair legitimately
moves energy off the probe's center frequency. Per-partial modulation now matches the
reference — e.g. C1 partials 5–7: ours 10.6–12.2 dBpp vs real 9.3–11.6 dBpp at
sub-Hz rates — where the single-rotator build had none.)

### Attack phases and rise times (twang round)

Zero-phase partials with one global 2 ms ramp made attacks impulse-train-like ("twang").
Now measured per partial at v96: onset phase (windowed DFT at the partial, extrapolated to t0)
and rise time (fine envelope, time to −3 dB of attack peak; bass partials rise over 8–16 ms,
treble near-instant). Each partial starts at its measured phase with its own one-pole rise
(deterministic hashed phase + k-scaled rise as fallback; beating pairs share the phase;
`riseScale` param). The thump got a 2 ms rise (a knock, not a click), calibration synced.

The attack metric (first-30 ms crest + 1 ms-envelope vs the reference): crest ratio
**1.29 → 1.00**, attack-env **5.9 → 4.8 dB** on training; held-out crest 0.91–0.96. Spectral
metrics unchanged (envelope 2.6–2.8 dB). The held-out v112 attack-amp probe reads ~2 dB higher
with non-zero phases (neighbor-partial interference in the probe window — measurement artifact;
confirmed by a riseScale-0 ablation, and the envelope/crest metrics improved).

### Dense velocity law (velocity round)

14-velocity ladders (v8..125 step 9) rendered at C1/A2/C4/A5/C7 and fitted with a joint rank-2 law
`a0[partial, v] = A + G(v) + u(v)·B(f, note)` with shared gain curve G and brightness coordinate
u (ALS; **0.92 dB residual over 2140 observations**) — the shape of the engine's hammer-anchor
interpolation. Findings: G spans 25 dB over v8–125; u compresses near the top; **B depends on the
note, not just frequency** (at 2 kHz, C1 partials swing ~60 dB/unit-u, C4 ~42, the C7 fundamental
only ~5), so B is stored per ladder note and interpolated across midi.

Held-out comparison (17 unfitted notes), attack-amp / envelope rms dB:

| v | 4-layer tables | pure law | **hybrid (shipped)** |
|---|---|---|---|
| 16 (below all layers) | 8.9 / 5.1 | 10.5 / 5.0 | **6.5 / 3.6** |
| 48 | 6.4 / 2.8 | 8.6 / 3.6 | **6.9 / 2.8** |
| 112 | 8.1 / 2.8 | 8.2 / 2.6 | **8.0 / 2.8** |

The pure law did **not** beat the 18-note × 4-layer tables inside the measured range, so the
tables stay primary; the law extrapolates below v32 (where the tables clamp flat), relative to
the v32 anchor (`useVelLaw: 'lowext'`, `'full'` and `false` selectable). Restrike softening:
a restruck key's old voice is kept and attenuated by `10^(−90·p/20)` with p its decay progress
(as the engine does), instead of a hard cut.

### Bass-timbre fixes (listening feedback round)

Diagnosed against the reference bass renders with beat metrics + band-spectrum diffs:
1. **Partial cap**: analyzer stopped at k=60; real bass notes ring past k=100. Raised to 110 —
   restored the sustained 2.5–5 kHz "ring" (was −6…−18 dB in the bottom octave).
2. **No unison beating**: single rotators can't beat; real bass partials modulate up to ~12 dBpp.
   Added fitted two-rotator beating (above).
3. **Thump too thin in bass**: added a 150 Hz band to the attack-noise fit (the low "knock").
4. (Checked, not real: a +36 dB 10–19 kHz "excess" was our 16-bit dither floor — metric renders
   are float32 now; a 5–10 kHz "deficit" was the reference's own noise floor, inaudible.)

Level match of the listening renders: within 0.1–2.2 dB per note class.

## Verification checklist

1. Double decay: mid-range notes show the fast-then-slow envelope (fitted breakpoints ~0.2–3 s).
2. Stretch tuning: measured f0s (bass ≈ −35 c, treble sharp) reproduced via interpolated offsets.
3. Inharmonicity: B rises 6.8e-5 (C1) → 2.7e-3 (C7); held-out partial frequencies within ~8 cents.
4. Damper: staccato notes choke at the fitted 40–110 dB/s; top octave rings free (no damper).
5. Sustain pedal defers releases (Space / CC64).
6. Polyphony: ~70 partials/voice bass; `node modal-piano/test/browser.mjs` plays a chord,
   the pointer keyboard and a song with no console errors.

## Known gaps

- **Hammer model**: velocity → spectrum is interpolated between 4 fitted layers; the real
  nonlinearity would let us drop layers. Velocity extrapolation above 127 is a guess.
- **Pole→junction mapping**: would turn the resonator bank into the real 5-junction
  waveguide, giving correct attack phases and two-stage coupling instead of fitted d1/d2.
- **Sympathetic resonance / duplex**: not implemented — held notes don't excite others.
- **Soundboard/mic model**: baked into the fitted partial amps (dry single mic).
- Una corda, half-pedal, repedaling bounce: not implemented (see #056, which has all three).

## Treble attack (2 Dec 2026)

Against the Steinway B (VCSL) samples at v96, the treble twanged from three causes, each now a
parameter [C]:

- `riseFloor` (4): every treble partial started at full strength (fitted rises down to 0.3 ms),
  so a note's first 2 ms stood 2–5 dB over the next 28. A floor on each partial's rise, 0 at C3
  to 4 ms from C5 up, puts them 2–6 dB under (the samples: mostly 4–12 dB under).
- `thud` (1), `thudDb` (0): G4–C6 held nothing under 500 Hz after 3 ms (30–60 dB under the
  samples). A low noise burst (100–300 Hz band-passes under two 600 Hz low-passes, 35 ms) at the
  fundamental's attack level brings the first 30 ms there to −14…+6 dB; it fades out at D6.
- `topKnock` (1): the fitted knock of C7 up was 16–33 dB too strong at 4–16 kHz; its high bands
  are cut 36 dB, its low ones 12.

Still off: from E7 up the data has 2–3 partials a note, 8–16 kHz 10–14 dB strong and the notes
18 dB quiet.
