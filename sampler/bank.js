// Load a sample bank for sampler/sampler-core.js: its manifest.json and each sample it lists,
// decoded at the recording's own rate, cut to MAX_S seconds (the last FADE_S faded out) and kept
// as 16-bit integers, so the Upright Piano KW's 66 notes take 80 MB in place of 200 (decoded in 0.5 s).
//
//   const bank = await loadBank('pianist/piano/', { decode: buf => ctx.decodeAudioData(buf) })
//   // bank: { manifest, index: Map(file -> i), samples: [{ L, R, length, rate }] }
//
// `decode` takes an ArrayBuffer and answers an AudioBuffer; left out, an OfflineAudioContext at
// 44.1 kHz decodes it (a page's main thread). `onProgress(done, total)` as each sample is in.

export const MAX_S = 12, FADE_S = 1

const banks = new Map()   // url -> Promise<bank>, once a page

export function samplerPath(v) {
  const m = /^sampler:(.+)$/.exec(String(v || ''))
  return m ? m[1].replace(/\/?$/, '/') : null
}

function toInt16(ch, n, fadeFrom) {
  const out = new Int16Array(n)
  for (let i = 0; i < n; i++) {
    const g = i < fadeFrom ? 1 : 1 - (i - fadeFrom) / (n - fadeFrom)
    out[i] = Math.max(-32767, Math.min(32767, Math.round(ch[i] * g * 32767)))
  }
  return out
}

export function loadBank(dir, { decode = null, onProgress = null } = {}) {
  const base = new URL(dir.replace(/\/?$/, '/'), globalThis.location?.href || import.meta.url).href
  if (banks.has(base)) return banks.get(base)
  const p = (async () => {
    const r = await fetch(base + 'manifest.json')
    if (!r.ok) throw new Error(`${base}manifest.json: HTTP ${r.status}`)
    const manifest = await r.json()
    const files = [...new Set(manifest.layers.flatMap(L => L.samples.map(s => s.file)))]
    const ctx = decode ? null : new OfflineAudioContext(2, 1, 44100)
    const dec = decode || (buf => ctx.decodeAudioData(buf))
    let done = 0
    const samples = await Promise.all(files.map(async f => {
      const res = await fetch(base + f)
      if (!res.ok) throw new Error(`${base}${f}: HTTP ${res.status}`)
      const ab = await dec(await res.arrayBuffer())
      const rate = ab.sampleRate, n = Math.min(ab.length, Math.round(MAX_S * rate)), fadeFrom = ab.length > n ? n - Math.round(FADE_S * rate) : n
      const l = ab.getChannelData(0), rr = ab.numberOfChannels > 1 ? ab.getChannelData(1) : l
      onProgress?.(++done, files.length)
      return { L: toInt16(l, n, fadeFrom), R: toInt16(rr, n, fadeFrom), length: n, rate }
    }))
    return { manifest, index: new Map(files.map((f, i) => [f, i])), samples }
  })()
  p.catch(() => banks.delete(base))
  banks.set(base, p)
  return p
}
