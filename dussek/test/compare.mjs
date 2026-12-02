// The wasm render (test/render.mjs) against the same passage through the native build
// (wasm/examples/native.rs): the difference's level re the signal, in dB. The native build uses
// AVX2 and fused multiply-adds where the CPU has them, the wasm build neither, so the two agree
// to rounding, not to the bit.
import { readFileSync } from 'node:fs'
const [a, b] = process.argv.slice(2).map(p => new Float32Array(readFileSync(p).buffer.slice(0)))
if (a.length !== b.length) throw new Error(`lengths ${a.length} and ${b.length}`)
let s = 0, d = 0, md = 0
for (let i = 0; i < a.length; i++) { s += a[i] * a[i]; d += (a[i] - b[i]) ** 2; md = Math.max(md, Math.abs(a[i] - b[i])) }
const db = 10 * Math.log10(d / s)
console.log(JSON.stringify({ samples: a.length, difference_db: +db.toFixed(1), max_abs_difference: md }))
if (!(db < -60)) { console.error('FAIL: the wasm render differs from the native one by more than -60 dB'); process.exit(1) }
console.log('PASS')
