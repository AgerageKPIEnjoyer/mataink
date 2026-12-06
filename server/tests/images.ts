// Smallest pictures that carry a real header: the server reads only the header to learn the type and the width.
import { crc32 } from './zipBuilder.js'

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** A PNG header. `padTo` appends bytes after the end marker to reach a size (to test size limits). */
export function png(width = 800, height = 1200, padTo = 0): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // colour type: RGB
  const file = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
  return padTo > file.length ? Buffer.concat([file, Buffer.alloc(padTo - file.length)]) : file
}

/** A JPEG with a start-of-frame marker; `orientation` adds an EXIF block (1-8). */
export function jpeg(width = 800, height = 1200, orientation?: number): Buffer {
  // The reader skips the first segment, so a JFIF (APP0) segment goes first, as in real files.
  const jfif = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00])
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8]), jfif]
  if (orientation !== undefined) {
    const tiff = Buffer.alloc(26)
    tiff.write('MM', 0, 'ascii')
    tiff.writeUInt16BE(0x2a, 2)
    tiff.writeUInt32BE(8, 4)
    tiff.writeUInt16BE(1, 8) // one entry
    tiff.writeUInt16BE(0x0112, 10) // Orientation
    tiff.writeUInt16BE(3, 12) // SHORT
    tiff.writeUInt32BE(1, 14)
    tiff.writeUInt16BE(orientation, 18)
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff])
    const header = Buffer.alloc(4)
    header.writeUInt16BE(0xffe1, 0)
    header.writeUInt16BE(exif.length + 2, 2)
    parts.push(header, exif)
  }
  const frame = Buffer.alloc(19)
  frame.writeUInt16BE(0xffc0, 0)
  frame.writeUInt16BE(17, 2)
  frame[4] = 8
  frame.writeUInt16BE(height, 5)
  frame.writeUInt16BE(width, 7)
  frame[9] = 3
  parts.push(frame, Buffer.from([0xff, 0xd9]))
  return Buffer.concat(parts)
}

/** A lossless-extended WebP header (VP8X). */
export function webp(width = 800, height = 1200): Buffer {
  const chunk = Buffer.alloc(18)
  chunk.write('VP8X', 0, 'ascii')
  chunk.writeUInt32LE(10, 4)
  chunk.writeUIntLE(width - 1, 12, 3)
  chunk.writeUIntLE(height - 1, 15, 3)
  const riff = Buffer.alloc(12)
  riff.write('RIFF', 0, 'ascii')
  riff.writeUInt32LE(4 + chunk.length, 4)
  riff.write('WEBP', 8, 'ascii')
  return Buffer.concat([riff, chunk])
}
