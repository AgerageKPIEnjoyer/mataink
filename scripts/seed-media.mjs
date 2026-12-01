// Uploads the images that db/init/99_dev_seed.sql refers to into the S3-compatible storage. For local development.
//   npm run seed:media            uploads what is missing
//   npm run seed:media -- --force uploads everything again
//
// The keys come from the database, so the script uploads exactly what the data needs. Pictures are taken from
// dev-assets/ when it exists (covers/<slug>.*, pages/*.*, previews/*.*); otherwise placeholder PNGs are drawn here
// with Node built-ins only, one colour per object, with a large number so that pages can be told apart.
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import process from 'node:process'
import { deflateSync, crc32 } from 'node:zlib'
import {
  CreateBucketCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import pg from 'pg'

const force = process.argv.includes('--force')
const ASSETS_DIR = 'dev-assets'
const IMAGE_FILE = /\.(jpe?g|png|webp)$/i

function required(name) {
  const value = process.env[name]?.trim()
  if (!value) {
    console.error(`${name} is required (copy .env.example to .env)`)
    process.exit(1)
  }
  return value
}

// --- Placeholder pictures --------------------------------------------------------------------------------------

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
function placeholderPng(width, height, name, label) {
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

// --- Pictures from dev-assets/ ---------------------------------------------------------------------------------

/** The type comes from the first bytes, not from the file name. */
function sniffContentType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp'
  return null
}

function assetFiles(folder) {
  const dir = join(ASSETS_DIR, folder)
  return existsSync(dir)
    ? readdirSync(dir).filter((file) => IMAGE_FILE.test(file)).sort().map((file) => join(dir, file))
    : []
}

function assetFor(kind, parts) {
  if (kind === 'cover') {
    return assetFiles('covers').find((file) => basename(file).replace(/\.[^.]+$/, '') === parts.slug)
  }
  const files = assetFiles(kind === 'page' ? 'pages' : 'previews')
  return files.length > 0 ? files[(parts.index - 1) % files.length] : undefined
}

/** Works out what to upload for a key: { body, contentType }, or null when the key is not one of ours. */
function pictureFor(key, covers) {
  const cover = /^covers\/([a-z0-9-]+)$/.exec(key)
  const preview = /^previews\/([a-z0-9-]+)\/(\d+)$/.exec(key)
  const page = /^pages\/([a-z0-9-]+)\/(\d+)$/.exec(key)
  let kind, parts, placeholder
  if (cover) {
    kind = 'cover'
    parts = { slug: cover[1] }
    placeholder = () => placeholderPng(600, 900, key, covers.indexOf(key) + 1)
  } else if (preview) {
    kind = 'preview'
    parts = { slug: preview[1], index: Number(preview[2]) }
    placeholder = () => placeholderPng(160, 160, key, parts.index)
  } else if (page) {
    kind = 'page'
    parts = { slug: page[1], index: Number(page[2]) }
    placeholder = () => placeholderPng(800, 1200, `${page[1]}/${page[2]}`, parts.index)
  } else {
    return null
  }

  const file = assetFor(kind, parts)
  if (file) {
    const body = readFileSync(file)
    const contentType = sniffContentType(body)
    if (contentType) return { body, contentType }
    console.warn(`  ${file} is not a JPEG, PNG or WebP image; a placeholder is used instead`)
  }
  return { body: placeholder(), contentType: 'image/png' }
}

// --- Main ------------------------------------------------------------------------------------------------------

const bucket = required('S3_BUCKET')
const s3 = new S3Client({
  endpoint: required('S3_ENDPOINT'),
  region: required('S3_REGION'),
  forcePathStyle: required('S3_FORCE_PATH_STYLE') === 'true',
  credentials: { accessKeyId: required('S3_ACCESS_KEY'), secretAccessKey: required('S3_SECRET_KEY') },
  // The same settings as the API client (server/src/integrations/storage/storageClient.ts).
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
})

const notFound = (error) => error?.name === 'NotFound' || error?.$metadata?.httpStatusCode === 404

async function ensureBucket() {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }))
  } catch (error) {
    if (!notFound(error)) throw error
    await s3.send(new CreateBucketCommand({ Bucket: bucket }))
    console.log(`Created bucket "${bucket}"`)
  }
}

async function exists(key) {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
    return true
  } catch (error) {
    if (notFound(error)) return false
    throw error
  }
}

const db = new pg.Client({ connectionString: required('DATABASE_URL') })
try {
  await db.connect()
  const { rows } = await db.query(
    `SELECT cover_url AS key FROM comic WHERE cover_url IS NOT NULL
     UNION SELECT preview_url FROM episode WHERE preview_url IS NOT NULL
     UNION SELECT storage_key FROM episode_page
     ORDER BY key`,
  )
  const keys = rows.map((row) => row.key).filter((key) => !/^https?:\/\//i.test(key))
  const covers = keys.filter((key) => key.startsWith('covers/'))
  console.log(`${keys.length} objects are referenced by the database`)

  await ensureBucket()
  let uploaded = 0
  let skipped = 0
  for (const key of keys) {
    if (!force && (await exists(key))) {
      skipped += 1
      continue
    }
    const picture = pictureFor(key, covers)
    if (!picture) {
      console.warn(`  skipped ${key}: not a key of the dev seed`)
      continue
    }
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: picture.body, ContentType: picture.contentType }))
    uploaded += 1
  }
  console.log(`Uploaded ${uploaded}, already there ${skipped}`)
} catch (error) {
  console.error(`seed:media failed: ${error.name}: ${error.message}`)
  process.exitCode = 1
} finally {
  await db.end().catch(() => {})
  s3.destroy()
}
