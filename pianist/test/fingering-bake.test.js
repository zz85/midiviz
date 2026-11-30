// bun test pianist/test/fingering-bake.test.js
import { test, expect } from 'bun:test'
import { normalizeFingeringSource, loadBakedFingering, bakedFingeringAssets, resetBakedFingeringCache } from '../fingering-bake.js'

const response = (body, ok = true) => ({ ok, json: async () => body })

test('normalizes bundled paths but leaves uploads without an identity', () => {
  expect(normalizeFingeringSource('./midis/a.mid?x=1')).toBe('midis/a.mid')
  expect(normalizeFingeringSource('midis\\a.mid')).toBe('midis/a.mid')
  expect(normalizeFingeringSource(null)).toBeNull()
})

test('loads matching baked rows and lists their offline assets', async () => {
  const old = globalThis.fetch, calls = []
  const bytes = new TextEncoder().encode('midi bytes')
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('')
  globalThis.fetch = async url => {
    calls.push(String(url))
    return String(url).endsWith('manifest.json')
      ? response({ version: 1, files: { 'midis/a.mid': hash, 'midis/b.mid': 'def' } })
      : response({ version: 1, notes: 2, rows: [['R', 1], ['L', 5]] })
  }
  resetBakedFingeringCache()
  try {
    expect(await loadBakedFingering('midis/a.mid', 2, { bytes })).toEqual([['R', 1], ['L', 5]])
    const assets = await bakedFingeringAssets(['midis/a.mid', 'midis/a.mid', 'missing.mid'])
    expect(assets.some(x => x.endsWith('/manifest.json'))).toBe(true)
    expect(assets.filter(x => x.endsWith(`/${hash}.json`)).length).toBe(1)
    expect(calls.some(x => x.endsWith(`/${hash}.json`))).toBe(true)
  } finally { globalThis.fetch = old; resetBakedFingeringCache() }
})

test('uploads and non-default fingering use runtime fallback without fetching', async () => {
  const old = globalThis.fetch; let calls = 0
  globalThis.fetch = async () => { calls++; return response(null, false) }
  resetBakedFingeringCache()
  try {
    expect(await loadBakedFingering(null, 2)).toBeNull()
    expect(await loadBakedFingering('midis/a.mid', 2, { fingering: 'chopin' })).toBeNull()
    expect(await loadBakedFingering('midis/a.mid', 2, { handSize: 0.9 })).toBeNull()
    expect(await loadBakedFingering('midis/a.mid', 2, { replan: true })).toBeNull()
    expect(calls).toBe(0)
  } finally { globalThis.fetch = old; resetBakedFingeringCache() }
})
