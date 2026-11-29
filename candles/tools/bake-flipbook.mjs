// Bakes candles/flame-flipbook.js's flipbook to a PNG, to look at or to ship:
//   node candles/tools/bake-flipbook.mjs [out.png]
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { drawFlipbook } from '../flame-flipbook.js'

const t0 = Date.now()
const book = drawFlipbook()
const W = book.cols * book.width, H = book.rows * book.height
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (type, body) => {
  const t = Buffer.from(type), len = Buffer.alloc(4), sum = Buffer.alloc(4)
  len.writeUInt32BE(body.length); sum.writeUInt32BE(crc(Buffer.concat([t, body])))
  return Buffer.concat([len, t, body, sum])
}
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6
const raw = Buffer.alloc((W * 4 + 1) * H)
for (let y = 0; y < H; y++) { raw[y * (W * 4 + 1)] = 0; Buffer.from(book.data.buffer, y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1) }
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
const out = process.argv[2] || '/tmp/flame-flipbook.png'
writeFileSync(out, png)
console.log(`${out}: ${book.frames} frames of ${book.width}x${book.height}, ${W}x${H}, drawn in ${Date.now() - t0} ms`)
