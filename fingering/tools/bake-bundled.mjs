#!/usr/bin/env node
// Bake the default pianist fingering for every MIDI in PlaybackControls.defaultMidiFiles.
// Usage: node fingering/tools/bake-bundled.mjs [optional MIDI paths ...]
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { fingerPiece } from '../fingering.js'
import { assignHands, DEFAULT_HAND_MODE } from '../hands.js'
import { midiToSchedule } from '../../notation3d/midi-score.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const out = resolve(here, '../baked')
const require = createRequire(import.meta.url)
const { Midi } = require(resolve(root, 'tonejs-midi.js'))
const LOW = 21, HIGH = 108, FORMAT = 1

function catalog() {
  const file = resolve(root, 'playback_controls.js')
  const source = readFileSync(file, 'utf8') + '\n;globalThis.__midiFiles = PlaybackControls.defaultMidiFiles;'
  const box = { console }
  vm.runInNewContext(source, box, { filename: file })
  return box.__midiFiles.filter(x => x.value && !x.disabled).map(x => x.value)
}

const norm = p => relative(root, resolve(root, p)).replaceAll('\\', '/')
const paths = [...new Set((process.argv.length > 2 ? process.argv.slice(2) : catalog()).map(norm))].sort()
mkdirSync(out, { recursive: true })
const files = {}, made = new Set()
let totalNotes = 0, missing = 0

for (let k = 0; k < paths.length; k++) {
  const source = paths[k], path = resolve(root, source)
  if (!existsSync(path) || !statSync(path).isFile()) { console.warn(`missing ${source}`); missing++; continue }
  const bytes = readFileSync(path), hash = createHash('sha256').update(bytes).digest('hex')
  const midi = new Midi(bytes), schedule = midiToSchedule(midi)
  schedule.notes = schedule.notes.filter(n => n.channel !== 9 && n.midi >= LOW && n.midi <= HIGH)
  assignHands(schedule.notes, schedule.trackNames, DEFAULT_HAND_MODE)
  const input = schedule.notes.map(n => ({
    pitch: n.midi, on: n.time, off: n.time + n.duration, velocity: n.velocity,
    ...(n.hand ? { hand: n.hand } : {}),
  }))
  const result = fingerPiece(input)
  const rows = result.notes.map(n => {
    const row = [n.hand, n.finger || 0]
    if (n.release != null || n.shared) row.push(n.release ?? null)
    if (n.shared) row.push(1)
    return row
  })
  const target = resolve(out, `${hash}.json`)
  const body = JSON.stringify({ version: FORMAT, notes: rows.length, rows }) + '\n'
  if (!existsSync(target) || readFileSync(target, 'utf8') !== body) writeFileSync(target, body)
  files[source] = hash; made.add(hash); totalNotes += rows.length
  console.log(`${String(k + 1).padStart(3)}/${paths.length} ${String(rows.length).padStart(6)} notes  ${source}`)
}

const ordered = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)))
writeFileSync(resolve(out, 'manifest.json'), JSON.stringify({ version: FORMAT, generatedBy: 'fingering/tools/bake-bundled.mjs', files: ordered }, null, 2) + '\n')
console.log(`baked ${Object.keys(files).length} MIDI files, ${totalNotes} notes, ${made.size} sidecars${missing ? `, ${missing} missing` : ''}`)
if (missing) process.exitCode = 1
