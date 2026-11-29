// A candle flame drawn frame by frame, offline, and kept as a looping flipbook.
//
// The same flame as candles/flames.js's shader (a teardrop with the bands of a
// real one: the blue base, the dark zone over the wick, the white-hot core, yellow,
// an orange tip), drawn with what a shader can't afford for 300 flames each frame:
// five octaves of rising turbulence, a tip that licks and now and then breaks off,
// the core breathing with the flame's length. It loops: each frame's time is a
// point on a circle in the noise, so the last frame runs on into the first.
//
//   const book = drawFlipbook({ frames: 64, width: 48, height: 96 })
//   // { frames, width, height, cols, rows, data: Uint8ClampedArray, RGBA: frame k at column k % cols,
//   //   row floor(k / cols), the tip at the top of its cell, the wick at the bottom middle }
//
// No DOM: the page draws it on first use (some 150 ms), and candles/tools/bake-flipbook.mjs
// writes it as a PNG. A filmed flame in the same layout takes its place (?flipbook=).

// value noise in 3D, smooth (quintic), hashed
const hash = (x, y, z) => {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}
const fade = t => t * t * t * (t * (t * 6 - 15) + 10)
function noise3(x, y, z) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), u = fade(x - X), v = fade(y - Y), w = fade(z - Z)
  const l = (a, b, t) => a + (b - a) * t
  return l(l(l(hash(X, Y, Z), hash(X + 1, Y, Z), u), l(hash(X, Y + 1, Z), hash(X + 1, Y + 1, Z), u), v),
    l(l(hash(X, Y, Z + 1), hash(X + 1, Y, Z + 1), u), l(hash(X, Y + 1, Z + 1), hash(X + 1, Y + 1, Z + 1), u), v), w) * 2 - 1
}
const fbm = (x, y, z, octaves) => { let s = 0, a = 0.5, f = 1; for (let o = 0; o < octaves; o++) { s += a * noise3(x * f, y * f, z * f); a *= 0.5; f *= 2.03 } return s }

// the colour bands along the flame, by height in it (0 wick, 1 tip) and by how far in from its edge
export function flameColor(yn, edge, out) {
  // luminous soot: white in the core, yellow, then orange as it cools to the tip
  const hot = Math.min(1, Math.max(0, 1.35 - yn * 1.25)) * Math.min(1, 0.25 + 1.1 * edge)
  out[0] = 1; out[1] = 0.45 + 0.52 * hot; out[2] = 0.10 + 0.72 * hot * hot
  return out
}

export function drawFlipbook({ frames = 64, width = 48, height = 96, cols = 8, seed = 3, octaves = 5 } = {}) {
  const W = width, H = height, rows = Math.ceil(frames / cols), AW = cols * W
  const data = new Uint8ClampedArray(AW * rows * H * 4)
  const sz = seed * 17.3, rgb = [0, 0, 0]
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
  for (let f = 0; f < frames; f++) {
    const ang = f / frames * Math.PI * 2, R = 1.6       // (time on a circle: the loop closes)
    const tc = Math.cos(ang) * R, ts = Math.sin(ang) * R
    // the whole flame's motion this frame: lean, length, a lick of the tip
    const lean = 0.10 * noise3(tc + sz, ts, 1.5) + 0.05 * noise3(2 * tc, 2 * ts + sz, 4.1)
    const len = 0.82 + 0.09 * noise3(tc * 1.3, ts * 1.3 + sz, 7.7)
    const lick = Math.max(0, noise3(tc * 2.2 + sz, ts * 2.2, 11.2)) * 1.4   // how far the tip is pulled off
    const ox = (f % cols) * W, oy = Math.floor(f / cols) * H
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
      const x = (px + 0.5) / W * 2 - 1, y = 1 - (py + 0.5) / H   // x -1..1, y 0 (bottom) .. 1 (top)
      const yw = Math.max(0, (y - 0.06) / 0.94)                    // above the wick
      const yn = yw / len
      // turbulence rising through it, stronger towards the tip
      const rise = yn * 3.2 - ang * 1.0
      const warp = fbm(x * 1.7 + sz, rise, tc * 0.7 + ts * 0.7, octaves) * 0.16 * Math.pow(yn, 1.4)
      const xs = x - lean * yn * yn - warp
      // the teardrop: round at the base, longest above it, a fine tip
      const r = 0.4 * Math.pow(Math.min(1, yn / 0.3), 0.5) * Math.pow(Math.max(0, 1 - yn), 0.62) * (1.05 - 0.25 * yn)
      if (yn >= 1.15 || r <= 0) continue
      const d = Math.abs(xs) / Math.max(1e-4, r)
      // the tip pulled thin in a lick: it fades from lower down
      const cut = 0.9 - 0.14 * lick, gap = 1 - 0.75 * smooth(cut - 0.04, cut + 0.1, yn) * Math.min(1, Math.max(0, lick - 0.3) * 2)
      const body = smooth(1.0, 0.62, d) * gap
      const lum = 1.35 * body * smooth(0.1, 0.3, yn) * (1 - 0.65 * smooth(0.72, 1.02, yn))
      // fine grain in the soot glow, so it isn't a gradient
      const grain = 0.95 + 0.05 * noise3(px * 0.55, rise * 6, ts + sz)
      flameColor(yn, 1 - d, rgb)
      let cr = rgb[0] * lum * grain, cg = rgb[1] * lum * grain, cb = rgb[2] * lum * grain
      // the blue base: a thin bright shell round the bottom of the flame, gone by a third of the way up
      const shell = smooth(1.25, 0.95, d) * smooth(0.45, 0.85, d) * (1 - smooth(0.04, 0.22, yn)) * smooth(-0.02, 0.04, yn)
      cr += 0.05 * shell; cg += 0.09 * shell; cb += 0.42 * shell
      // the dark zone over the wick: the gas inside, not yet burning, dims the glow behind it
      const dark = (1 - smooth(0.0, 0.45, d)) * smooth(0.0, 0.06, yn) * (1 - smooth(0.1, 0.24, yn))
      cr *= 1 - 0.7 * dark; cg *= 1 - 0.75 * dark; cb *= 1 - 0.4 * dark
      const o = ((oy + py) * AW + ox + px) * 4
      data[o] = 255 * Math.min(1, cr); data[o + 1] = 255 * Math.min(1, cg); data[o + 2] = 255 * Math.min(1, cb); data[o + 3] = 255
    }
    // (the cell's unlit pixels stay black: the atlas is drawn additively)
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) data[((oy + py) * AW + ox + px) * 4 + 3] = 255
  }
  return { frames, width: W, height: H, cols, rows, data }
}
