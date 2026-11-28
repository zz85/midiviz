// Decodes an SF3 preset file to SF2 for OxiSynth in Node (the browser backends decode SF3 themselves).
//   node physical-piano/tools/sf3-to-sf2.mjs ../pawchestra/public/sf/0/0.3a1f621d38.sf3 soundfonts/Steinway_B_VCSL.sf2
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const [src, out] = process.argv.slice(2)
const { SoundBankLoader, BasicSoundBank } = await import(pathToFileURL(process.cwd() + '/vendor/spessasynth/spessasynth_core.bundle.js'))
const data = readFileSync(src)
const bank = SoundBankLoader.fromArrayBuffer(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
await BasicSoundBank.isSF3DecoderReady
const sf2 = await bank.writeSF2({ decompress: true })
writeFileSync(out, Buffer.from(sf2))
console.log(out, sf2.byteLength, 'bytes; presets', bank.presets.map(p => p.presetName || p.name).join(', '))
