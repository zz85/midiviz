// A minimal Standard MIDI File reader: notes and pedals, in seconds, for the offline tools.
export function parseMidi(buf) {
  const b = new Uint8Array(buf.buffer ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf)
  const dv = new DataView(b.buffer)
  let p = 0
  const str = n => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(b[p++]); return s }
  const u32 = () => { const v = dv.getUint32(p); p += 4; return v }, u16 = () => { const v = dv.getUint16(p); p += 2; return v }
  if (str(4) !== 'MThd') throw new Error('not a MIDI file')
  u32(); u16(); const ntr = u16(), div = u16()
  const tempos = [{ tick: 0, us: 500000 }], raw = []
  for (let t = 0; t < ntr; t++) {
    if (str(4) !== 'MTrk') throw new Error('bad track'); const len = u32(), end = p + len
    let tick = 0, st = 0
    const vlq = () => { let v = 0, c; do { c = b[p++]; v = (v << 7) | (c & 127) } while (c & 128); return v }
    while (p < end) {
      tick += vlq()
      let c = b[p]
      if (c === 0xff) { p++; const type = b[p++], l = vlq(); if (type === 0x51) tempos.push({ tick, us: (b[p] << 16) | (b[p + 1] << 8) | b[p + 2] }); p += l; continue }
      if (c === 0xf0 || c === 0xf7) { p++; p += vlq(); continue }
      if (c & 0x80) { st = c; p++ } else c = st
      const type = st & 0xf0, ch = st & 15
      const a = b[p++], d = type === 0xc0 || type === 0xd0 ? 0 : b[p++]
      if (type === 0x90) raw.push({ tick, type: d ? 'on' : 'off', key: a, vel: d, ch })
      else if (type === 0x80) raw.push({ tick, type: 'off', key: a, ch })
      else if (type === 0xb0 && [7, 11, 64, 66, 67].includes(a)) raw.push({ tick, type: 'cc', cc: a, value: d, ch })
      else if (type === 0xe0) raw.push({ tick, type: 'bend', value: a | (d << 7), ch })
    }
    p = end
  }
  tempos.sort((a, b) => a.tick - b.tick)
  const toSec = tick => { let s = 0, lastTick = 0, us = tempos[0].us; for (const t of tempos) { if (t.tick > tick) break; s += (t.tick - lastTick) * us / div / 1e6; lastTick = t.tick; us = t.us } return s + (tick - lastTick) * us / div / 1e6 }
  return raw.map(e => ({ ...e, t: toSec(e.tick) })).sort((a, b) => a.t - b.t || (a.type === 'off' ? -1 : 1))
}
