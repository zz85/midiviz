// FIR tools for the measured soundboard: an FFT, a minimum-phase impulse response
// from a magnitude curve, and a uniformly partitioned convolver for a worklet's
// 128-frame blocks. Pure JavaScript, used in the worklet and in Node.

/** In-place radix-2 complex FFT (re, im of a power-of-two length); inverse with `inv`. */
export function fft(re, im, inv = false) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inv ? 2 : -2) * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0
      for (let j = 0; j < half; j++) {
        const a = i + j, b = a + half
        const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr
        re[b] = re[a] - vr; im[b] = im[a] - vi
        re[a] += vr; im[a] += vi
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t
      }
    }
  }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n }
}

/** Interpolate a curve given at log-spaced `freqs` (Hz) with values `db`, at frequency f (flat outside). */
export function curveAt(freqs, db, f) {
  if (f <= freqs[0]) return db[0]
  const last = freqs.length - 1
  if (f >= freqs[last]) return db[last]
  let lo = 0, hi = last
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (freqs[mid] <= f) lo = mid; else hi = mid }
  const t = Math.log(f / freqs[lo]) / Math.log(freqs[hi] / freqs[lo])
  return db[lo] + (db[hi] - db[lo]) * t
}

/**
 * Minimum-phase FIR of `taps` samples at `sr` whose magnitude follows the curve
 * (`freqs` in Hz, `db` in dB), by the real cepstrum: log|H| on a grid of 4*taps,
 * folded to its causal part, exponentiated. The response below `freqs[0]` and
 * above `fmax` rolls off (12 dB/octave) so the impulse is short.
 */
export function minimumPhaseFir(freqs, db, taps, sr, fmax = 16000) {
  const N = taps * 4, re = new Float64Array(N), im = new Float64Array(N)
  for (let i = 0; i <= N / 2; i++) {
    const f = (i * sr) / N
    let d = curveAt(freqs, db, Math.max(f, 1))
    if (f < freqs[0]) d -= 12 * Math.log2(Math.max(freqs[0], 1) / Math.max(f, 1))
    if (f > fmax) d -= 12 * Math.log2(f / fmax)
    const logMag = Math.max(-18, (d / 20) * Math.LN10)   // floor at -156 dB
    re[i] = logMag; if (i > 0 && i < N / 2) re[N - i] = logMag
  }
  fft(re, im, true)                       // real cepstrum
  for (let i = 1; i < N / 2; i++) re[i] *= 2  // fold: causal part
  for (let i = N / 2 + 1; i < N; i++) re[i] = 0
  im.fill(0)
  fft(re, im)                             // log of the minimum-phase spectrum
  for (let i = 0; i < N; i++) { const m = Math.exp(re[i]); const ph = im[i]; re[i] = m * Math.cos(ph); im[i] = m * Math.sin(ph) }
  fft(re, im, true)
  const h = new Float32Array(taps)
  for (let i = 0; i < taps; i++) {
    const w = i < taps * 0.75 ? 1 : 0.5 + 0.5 * Math.cos((Math.PI * (i - taps * 0.75)) / (taps * 0.25))   // fade the tail
    h[i] = re[i] * w
  }
  return h
}

/** Uniformly partitioned FFT convolution: `block` input frames a call, an impulse of any length. */
export class PartitionedConvolver {
  constructor(ir, block = 128) {
    this.B = block
    const N = this.N = 2 * block, P = this.P = Math.ceil(ir.length / block)
    this.hRe = [], this.hIm = []
    for (let p = 0; p < P; p++) {
      const re = new Float64Array(N), im = new Float64Array(N)
      for (let i = 0; i < block; i++) re[i] = ir[p * block + i] || 0
      fft(re, im)
      this.hRe.push(re); this.hIm.push(im)
    }
    this.xRe = []; this.xIm = []                 // the last P input spectra, a ring
    for (let p = 0; p < P; p++) { this.xRe.push(new Float64Array(N)); this.xIm.push(new Float64Array(N)) }
    this.head = 0
    this.prev = new Float64Array(block)          // the input block before
    this.accRe = new Float64Array(N); this.accIm = new Float64Array(N)
  }

  reset() { for (let p = 0; p < this.P; p++) { this.xRe[p].fill(0); this.xIm[p].fill(0) } this.prev.fill(0) }

  /** Convolve one block (`n` <= B frames; shorter blocks are zero-padded) into `out`. */
  process(input, out, n) {
    const { B, N, P } = this
    const re = this.xRe[this.head], im = this.xIm[this.head]
    for (let i = 0; i < B; i++) { re[i] = this.prev[i]; re[B + i] = i < n ? input[i] : 0; im[i] = 0; im[B + i] = 0 }
    for (let i = 0; i < B; i++) this.prev[i] = i < n ? input[i] : 0
    fft(re, im)
    const aRe = this.accRe, aIm = this.accIm
    aRe.fill(0); aIm.fill(0)
    for (let p = 0; p < P; p++) {
      const idx = (this.head - p + P) % P, xr = this.xRe[idx], xi = this.xIm[idx], hr = this.hRe[p], hi = this.hIm[p]
      for (let k = 0; k < N; k++) { aRe[k] += xr[k] * hr[k] - xi[k] * hi[k]; aIm[k] += xr[k] * hi[k] + xi[k] * hr[k] }
    }
    fft(aRe, aIm, true)
    for (let i = 0; i < n; i++) out[i] = aRe[B + i]   // the second half: the valid part of the overlap-save
    this.head = (this.head + 1) % P
  }
}
