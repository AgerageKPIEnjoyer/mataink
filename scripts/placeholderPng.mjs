// Placeholder pictures drawn with Node built-ins only: a gradient with a frame and a big number, one colour per name.
// Used by seed-media.mjs (covers, pages of the dev seed) and make-sample-cbz.mjs (a sample episode to upload).
import { deflateSync, crc32 } from 'node:zlib'

const DIGITS = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
}

function hash(text) {
  let h = 2166136261
  for (const char of text) {
    h = Math.imul(h ^ char.charCodeAt(0), 16777619)
  }
  return h >>> 0
}

function hsl(h, s, l) {
  const a = s * Math.min(l, 1 - l)
  const channel = (n) => {
    const k = (n + h / 30) % 12
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [channel(0), channel(8), channel(4)]
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  const chunk = Buffer.alloc(body.length + 8)
  chunk.writeUInt32BE(data.length, 0)
  body.copy(chunk, 4)
  chunk.writeUInt32BE(crc32(body), body.length + 4)
  return chunk
}

/** A vertical gradient with diagonal bands, a frame and a big number in the middle. */
export function placeholderPng(width, height, name, label) {
  const hue = hash(name) % 360
  const top = hsl(hue, 0.55, 0.4)
  const bottom = hsl((hue + 40) % 360, 0.6, 0.18)
  const digitColor = [245, 245, 245]
  const text = String(label)
  const scale = Math.floor(Math.min(width / (text.length * 6 + 1), height / 12))
  const textWidth = (text.length * 6 - 1) * scale
  const left = Math.floor((width - textWidth) / 2)
  const topEdge = Math.floor((height - 7 * scale) / 2)
  const frame = Math.max(4, Math.floor(width / 60))

  const raw = Buffer.alloc(height * (width * 3 + 1))
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 3 + 1)
    const t = y / (height - 1)
    for (let x = 0; x < width; x += 1) {
      let color = top.map((value, i) => Math.round(value + (bottom[i] - value) * t))
      if (((x + y) >> 6) % 2 === 0) color = color.map((value) => Math.min(255, value + 8))
      if (x < frame || y < frame || x >= width - frame || y >= height - frame) color = [235, 235, 235]
      const column = Math.floor((x - left) / scale)
      const row = Math.floor((y - topEdge) / scale)
      if (row >= 0 && row < 7 && x >= left && column % 6 < 5) {
        const glyph = DIGITS[text[Math.floor(column / 6)]]
        if (glyph?.[row][column % 6] === '1') color = digitColor
      }
      raw.set(color, rowStart + 1 + x * 3)
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8) // 8-bit RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}
