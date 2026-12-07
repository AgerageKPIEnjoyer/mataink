// Writes dev-assets/sample-episode.cbz: a CBZ of 8 numbered pages (800x1200) to try the episode upload with.
//   npm run sample:cbz            writes dev-assets/sample-episode.cbz
//   npm run sample:cbz -- 12      writes a different number of pages (1-200)
// A CBZ is a ZIP file of pictures. Nothing but Node built-ins is used; the pages are drawn by placeholderPng.mjs.
import { mkdirSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { crc32, deflateRawSync } from 'node:zlib'
import { placeholderPng } from './placeholderPng.mjs'

const OUTPUT = 'dev-assets/sample-episode.cbz'
const pages = Number(process.argv[2] ?? 8)
if (!Number.isInteger(pages) || pages < 1 || pages > 200) {
  console.error('The number of pages must be a whole number from 1 to 200')
  process.exit(1)
}

/** A ZIP file with deflated entries; names are UTF-8 (flag 0x800). */
function zip(entries) {
  const parts = []
  const directory = []
  let offset = 0
  for (const { name, data } of entries) {
    const fileName = Buffer.from(name, 'utf8')
    const body = deflateRawSync(data, { level: 9 })
    const crc = crc32(data)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(fileName.length, 26)
    parts.push(local, fileName, body)

    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt16LE(0x800, 8)
    entry.writeUInt16LE(8, 10)
    entry.writeUInt32LE(crc, 16)
    entry.writeUInt32LE(body.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(fileName.length, 28)
    entry.writeUInt32LE(offset, 42)
    directory.push(entry, fileName)

    offset += local.length + fileName.length + body.length
  }
  const central = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, central, end])
}

const width = String(pages).length
const entries = Array.from({ length: pages }, (_, index) => {
  const number = index + 1
  return {
    name: `page_${String(number).padStart(width, '0')}.png`,
    data: placeholderPng(800, 1200, `sample-episode-${number}`, number),
  }
})

mkdirSync('dev-assets', { recursive: true })
const archive = zip(entries)
writeFileSync(OUTPUT, archive)
console.log(`${OUTPUT}: ${pages} pages, ${(archive.length / 1024).toFixed(0)} KB`)
