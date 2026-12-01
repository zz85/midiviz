// node --test test/webmscore-loader.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ensureWebMscore,
  exportMuseScoreMusicXML,
  isMuseScoreFile,
} from '../notation3d/webmscore-loader.js'

test('MuseScore filenames include mscz/mscx, case and URL suffixes', () => {
  assert.equal(isMuseScoreFile('score.mscz'), true)
  assert.equal(isMuseScoreFile('SCORE.MSCX'), true)
  assert.equal(isMuseScoreFile('score.mscz?raw=1'), true)
  assert.equal(isMuseScoreFile('score.musicxml'), false)
  assert.equal(isMuseScoreFile('score.mscz.exe'), false)
})

test('WebMscore exports MusicXML and always destroys the score', async () => {
  const seen = {}
  const score = {
    saveXml: async () => '<?xml version="1.0"?><score-partwise version="4.0"/>',
    destroy: () => { seen.destroyed = true },
  }
  const api = {
    load: async (format, bytes) => {
      seen.format = format
      seen.bytes = [...bytes]
      return score
    },
  }
  const xmlBuffer = await exportMuseScoreMusicXML(new Uint8Array([1, 2, 3]), 'piece.MSCZ', { api })
  assert.equal(seen.format, 'mscz')
  assert.deepEqual(seen.bytes, [1, 2, 3])
  assert.equal(new TextDecoder().decode(xmlBuffer), '<?xml version="1.0"?><score-partwise version="4.0"/>')
  assert.equal(seen.destroyed, true)
})

test('WebMscore conversion reports load/export errors and cleans up', async () => {
  await assert.rejects(
    exportMuseScoreMusicXML(new Uint8Array([1]), 'broken.mscx', {
      api: { load: async () => { throw new Error('bad score') } },
    }),
    /WebMscore could not open broken\.mscx: bad score/
  )

  let destroyed = false
  await assert.rejects(
    exportMuseScoreMusicXML(new Uint8Array([1]), 'empty.mscx', {
      api: { load: async () => ({ saveXml: async () => '  ', destroy: () => { destroyed = true } }) },
    }),
    /empty MusicXML/
  )
  assert.equal(destroyed, true)
})

test('MuseScore conversion rejects invalid and oversized input before WASM', async () => {
  const api = { load: async () => { throw new Error('must not load') } }
  await assert.rejects(exportMuseScoreMusicXML(new Uint8Array(), 'empty.mscx', { api }), /file is empty/)
  await assert.rejects(exportMuseScoreMusicXML(new Uint8Array([1, 2]), 'huge.mscz', { api, maxBytes: 1 }), /file is too large/)
  await assert.rejects(exportMuseScoreMusicXML(new Uint8Array([1]), 'wrong.xml', { api }), /Unsupported MuseScore file type/)
})

test('WebMscore runtime load times out, resets, then retries successfully', async () => {
  const oldWindow = globalThis.window
  const oldDocument = globalThis.document
  const removed = []
  const appended = []
  const head = {
    appendChild(el) {
      appended.push(el)
      el.parentNode = head
      if (appended.length === 2) {
        window.WebMscore = { ready: Promise.resolve(), load() {} }
        queueMicrotask(() => el.onload())
      }
    },
    removeChild(el) { removed.push(el); el.parentNode = null },
  }
  globalThis.window = {}
  globalThis.document = { head, createElement: () => ({}) }
  try {
    await assert.rejects(ensureWebMscore('/runtime/webmscore.js', { timeoutMs: 5 }), /timed out/)
    assert.equal(removed.length, 1)
    const api = await ensureWebMscore('/runtime/webmscore.js', { timeoutMs: 100 })
    assert.equal(typeof api.load, 'function')
    assert.equal(appended[1].src, '/runtime/webmscore.js')
    assert.equal(appended[1].async, true)
  } finally {
    globalThis.window = oldWindow
    globalThis.document = oldDocument
  }
})

test('WebMscore exports MIDI and MusicXML from one load, and destroys the score', async () => {
  const { exportMuseScoreMidiAndXml } = await import('../notation3d/webmscore-loader.js')
  const seen = { loads: 0 }
  const score = {
    saveMidi: async () => new Uint8Array([0x4d, 0x54, 0x68, 0x64]),
    saveXml: async () => '<score-partwise/>',
    destroy: () => { seen.destroyed = true },
  }
  const api = { load: async () => { seen.loads++; return score } }
  const { midi, xml } = await exportMuseScoreMidiAndXml(new Uint8Array([1]), 'p.mscz', { api })
  assert.deepEqual([...new Uint8Array(midi)], [0x4d, 0x54, 0x68, 0x64])
  assert.equal(new TextDecoder().decode(xml), '<score-partwise/>')
  assert.equal(seen.loads, 1)
  assert.equal(seen.destroyed, true)
  await assert.rejects(exportMuseScoreMidiAndXml(new Uint8Array([1]), 'p.mscz', { api: { load: async () => ({ saveMidi: async () => new Uint8Array(), saveXml: async () => 'x', destroy() {} }) } }), /no MIDI/)
})
