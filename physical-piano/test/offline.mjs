// Offline rendering and measurements for the physical piano (tests and tuning).
import { PianoModel } from '../model.js'

export const SR = 48000

/**
 * Render a list of timed MIDI events: { t, type: 'on'|'off'|'cc'|'bend', key, vel, cc, value, ch }.
 * Returns { L, R, mono } Float32Arrays of `seconds` at SR.
 */
export function render(events, seconds, params = {}, sr = SR) {
  const model = new PianoModel(sr, params)
  const n = Math.round(seconds * sr)
  const L = new Float32Array(n), R = new Float32Array(n)
  const ev = events.slice().sort((a, b) => a.t - b.t)
  let next = 0, frame = 0
  const block = new Float32Array(128), blockR = new Float32Array(128)
  while (frame < n) {
    while (next < ev.length && ev[next].t * sr <= frame) {
      const e = ev[next++]
      if (e.type === 'on') model.noteOn(e.ch || 0, e.key, e.vel ?? 80)
      else if (e.type === 'off') model.noteOff(e.ch || 0, e.key)
      else if (e.type === 'cc') model.controlChange(e.ch || 0, e.cc, e.value)
      else if (e.type === 'bend') model.pitchBend(e.ch || 0, e.value)
    }
    const m = Math.min(128, n - frame)
    model.process(block, blockR, m)
    L.set(block.subarray(0, m), frame); R.set(blockR.subarray(0, m), frame)
    frame += m
  }
  const mono = new Float32Array(n)
  for (let i = 0; i < n; i++) mono[i] = 0.5 * (L[i] + R[i])
  return { L, R, mono, model }
}

/** One note, held for `hold` seconds, rendered for `seconds`. */
export function renderNote(key, vel = 80, hold = 2, seconds = 3, params = {}, extra = []) {
  return render([{ t: 0.01, type: 'on', key, vel }, { t: 0.01 + hold, type: 'off', key }, ...extra], seconds, params)
}

export const rms = (x, from = 0, to = x.length) => {
  let s = 0; for (let i = from; i < to; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, to - from))
}
export const peak = x => { let m = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > m) m = a } return m }
export const dB = v => 20 * Math.log10(Math.max(v, 1e-12))
export const finite = x => { for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i])) return false; return true }

/** Magnitude spectrum (real DFT via radix-2 FFT) of a Hann-windowed slice. */
export function spectrum(x, from, size) {
  const re = new Float64Array(size), im = new Float64Array(size)
  for (let i = 0; i < size; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size)
    re[i] = (x[from + i] || 0) * w
  }
  fft(re, im)
  const mag = new Float64Array(size / 2)
  for (let i = 0; i < size / 2; i++) mag[i] = Math.hypot(re[i], im[i])
  return mag
}

function fft(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j], ui = im[i + j]
        const vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci
        const vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr
        re[i + j] = ur + vr; im[i + j] = ui + vi
        re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t
      }
    }
  }
}

/** Frequency of the strongest spectral peak near `around` Hz (within +-tol fraction), with parabolic interpolation. */
export function peakNear(mag, around, tol = 0.06, size = 2 * mag.length, sr = SR) {
  const lo = Math.max(1, Math.floor((around * (1 - tol) * size) / sr)), hi = Math.min(mag.length - 2, Math.ceil((around * (1 + tol) * size) / sr))
  let best = lo
  for (let i = lo; i <= hi; i++) if (mag[i] > mag[best]) best = i
  const a = Math.log(mag[best - 1] + 1e-30), b = Math.log(mag[best] + 1e-30), c = Math.log(mag[best + 1] + 1e-30)
  let p = (0.5 * (a - c)) / (a - 2 * b + c || 1e-30)
  if (!Number.isFinite(p) || Math.abs(p) > 0.5) p = 0   // (not a peak: the edge of the range)
  return { freq: ((best + p) * sr) / size, mag: mag[best] }
}

/** The frequency of partial k of a string whose first partial is tuned to f0, with inharmonicity B. */
export const partialFreq = (f0, B, k) => k * f0 * Math.sqrt((1 + B * k * k) / (1 + B))

/** Frequencies of the first `count` partials of a note from a spectrum, each sought near its stiff-string prediction. */
export function partials(mag, f0, B, count, size, sr = SR) {
  const out = []
  for (let k = 1; k <= count; k++) {
    const fk = partialFreq(f0, B, k)
    out.push(peakNear(mag, fk, 0.5 / k, size, sr))
  }
  return out
}

/** RMS level in dB over successive windows of `win` seconds. */
export function envelope(x, win = 0.1, sr = SR) {
  const n = Math.round(win * sr), out = []
  for (let i = 0; i + n <= x.length; i += n) out.push(dB(rms(x, i, i + n)))
  return out
}

/** Spectral centroid (Hz) of a slice. */
export function centroid(x, from, size, sr = SR) {
  const mag = spectrum(x, from, size)
  let num = 0, den = 0
  for (let i = 1; i < mag.length; i++) { num += mag[i] * mag[i] * ((i * sr) / size); den += mag[i] * mag[i] }
  return num / (den || 1)
}

export const cents = (f, ref) => 1200 * Math.log2(f / ref)

/** Write a 16-bit stereo WAV. */
export function writeWav(path, L, R, sr = SR) {
  const n = L.length, buf = Buffer.alloc(44 + n * 4)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 4, 40)
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767))), 44 + i * 4)
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767))), 46 + i * 4)
  }
  return import('node:fs').then(fs => fs.writeFileSync(path, buf))
}
