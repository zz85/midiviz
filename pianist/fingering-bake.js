// Precomputed fingering for the pianist's bundled MIDI files.
//
// `fingering/tools/bake-bundled.mjs` writes one compact sidecar per MIDI content
// hash and a small path -> hash manifest. The sidecar is used only for the exact
// default fingering setup it was generated for. Uploaded MIDI and changed hand,
// fingering, hand-size or replanning settings keep using the worker.
const FORMAT = 1
let manifestPromise = null

export function normalizeFingeringSource(source) {
  if (!source) return null
  return String(source).split(/[?#]/, 1)[0].replace(/^\.\//, '').replace(/\\/g, '/')
}

async function manifest() {
  if (!manifestPromise) {
    const url = new URL('../fingering/baked/manifest.json', import.meta.url)
    manifestPromise = fetch(url).then(r => r.ok ? r.json() : null).catch(() => null)
  }
  return manifestPromise
}

/**
 * Return [[hand, finger, release?, shared?], ...] for a bundled MIDI file, or
 * null so the caller computes it normally. `source` is null for an upload.
 */
export async function loadBakedFingering(source, noteCount, {
  handMode = 'crossings', fingering = 'standard', handSize = 1, replan = false, bytes = null,
} = {}) {
  const key = normalizeFingeringSource(source)
  if (!key || !bytes || handMode !== 'crossings' || fingering !== 'standard' || replan || Math.abs(+handSize - 1) > 1e-6) return null
  const m = await manifest()
  const hash = m?.version === FORMAT && m.files?.[key]
  if (!hash || !globalThis.crypto?.subtle) return null
  const raw = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', raw))].map(x => x.toString(16).padStart(2, '0')).join('')
  if (digest !== hash) return null
  try {
    const r = await fetch(new URL(`../fingering/baked/${hash}.json`, import.meta.url))
    if (!r.ok) return null
    const data = await r.json()
    if (data.version !== FORMAT || data.notes !== noteCount || !Array.isArray(data.rows) || data.rows.length !== noteCount) return null
    return data.rows
  } catch {
    return null
  }
}

/** Tests and diagnostics can clear the cached manifest between fetch setups. */
export function resetBakedFingeringCache() { manifestPromise = null }

/** URLs needed to keep the listed bundled songs' baked fingering offline. */
export async function bakedFingeringAssets(sources = []) {
  const m = await manifest()
  if (m?.version !== FORMAT) return []
  const hashes = new Set(sources.map(normalizeFingeringSource).map(k => m.files?.[k]).filter(Boolean))
  return [new URL('../fingering/baked/manifest.json', import.meta.url).href,
    ...[...hashes].map(hash => new URL(`../fingering/baked/${hash}.json`, import.meta.url).href)]
}
