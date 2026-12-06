// Reads a CBZ (ZIP) archive from a file on disk (ТЗ 4.5.1-01). Nothing is ever written next to it: entries are
// inflated into memory only, one page at a time, and the file names of the archive are never used as paths or keys.
//
// Two stages:
//   1. openCbz() reads only the central directory (names, flags, declared sizes) and applies every rule that does not
//      need the content: number of entries, declared sizes, dangerous names, encryption, order of pages.
//   2. pages() inflates the pages one by one, in order. The caller drops a page before asking for the next, so no
//      more than one decoded page is alive at a time. The actual inflated bytes are counted: declared sizes can lie.
// Whether an entry is a picture (magic bytes, width) is decided by the caller with inspectImage().
import { open as openFile } from 'node:fs/promises'
import yauzl from 'yauzl'
import {
  ARCHIVE_MAX_UNPACKED_BYTES,
  MAX_EPISODE_PAGES,
  MEDIA_MESSAGES,
  naturalCompare,
  PAGE_MAX_BYTES,
} from '@mataink/shared'
import { invalidFileError, unsupportedFileError } from '../../errors.js'
import { detectKind } from './imageInspector.js'

export interface CbzLimits {
  /** Entries of every kind, folders and junk included: a cap against archives made of millions of empty entries. */
  maxEntries: number
  maxPages: number
  maxPageBytes: number
  maxUnpackedBytes: number
}

export const CBZ_LIMITS: CbzLimits = {
  maxEntries: 1000,
  maxPages: MAX_EPISODE_PAGES,
  maxPageBytes: PAGE_MAX_BYTES,
  maxUnpackedBytes: ARCHIVE_MAX_UNPACKED_BYTES,
}

export const CBZ_MESSAGES = {
  broken: 'Не вдалося прочитати архів: файл пошкоджений або має некоректну структуру',
  empty: 'В архіві немає зображень',
  tooManyEntries: 'В архіві забагато файлів',
  tooManyPages: 'В архіві більше 200 сторінок',
  unpackedTooLarge: 'Розмір архіву після розпакування перевищує 1 ГБ',
  unsafeName: 'Архів містить файли з небезпечними іменами',
  encrypted: 'Архіви із паролем не підтримуються',
  sizeMismatch: 'Архів пошкоджений: розмір даних не збігається із заявленим',
  notAZip: MEDIA_MESSAGES.archiveTypeUnsupported,
} as const

export const pageTooLargeMessage = (position: number): string => `Сторінка ${position} завелика: не більше 10 МБ`
export const forbiddenEntryMessage = (position: number): string =>
  `Файл ${position} в архіві не є зображенням JPG, PNG чи WebP. Вкладені архіви та виконувані файли заборонені`

/** Names that archivers add on their own; they are skipped, not rejected. */
const JUNK_FILE_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', 'comicinfo.xml'])

function isJunk(name: string): boolean {
  const lower = name.toLowerCase()
  const base = lower.slice(lower.lastIndexOf('/') + 1)
  return lower.startsWith('__macosx/') || JUNK_FILE_NAMES.has(base)
}

export interface CbzPage {
  /** 1-based position in the natural order of names. */
  position: number
  /** Only for the entry order; never used as a path or an object key. */
  name: string
  declaredSize: number
}

export interface CbzArchive {
  pages: CbzPage[]
  /** A new pass over the pages. Each page is inflated only when the caller asks for it. */
  readPages(): AsyncGenerator<{ page: CbzPage; bytes: Buffer }>
  close(): void
}

const fail = (message: string): never => {
  throw invalidFileError(message)
}

/** Reads the first bytes of the file: a RAR is told apart from a broken ZIP for a clear message. */
async function checkSignature(path: string): Promise<void> {
  const handle = await openFile(path, 'r')
  try {
    const head = Buffer.alloc(8)
    const { bytesRead } = await handle.read(head, 0, head.length, 0)
    const kind = detectKind(head.subarray(0, bytesRead))
    if (kind === 'rar') {
      throw unsupportedFileError(MEDIA_MESSAGES.rarUnsupported)
    }
    if (kind !== 'zip') {
      throw unsupportedFileError(CBZ_MESSAGES.notAZip)
    }
  } finally {
    await handle.close()
  }
}

function openZip(path: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    // lazyEntries: entries are read one by one. autoClose false: the file stays open for the second stage.
    // decodeStrings (the default) makes yauzl reject names with "..", absolute paths and backslashes.
    yauzl.open(path, { lazyEntries: true, autoClose: false }, (error, zip) => {
      if (error || !zip) {
        reject(invalidFileError(CBZ_MESSAGES.broken))
      } else {
        resolve(zip)
      }
    })
  })
}

function readDirectory(zip: yauzl.ZipFile, limits: CbzLimits): Promise<yauzl.Entry[]> {
  return new Promise((resolve, reject) => {
    if (zip.entryCount > limits.maxEntries) {
      reject(invalidFileError(CBZ_MESSAGES.tooManyEntries))
      return
    }
    const entries: yauzl.Entry[] = []
    zip.on('entry', (entry: yauzl.Entry) => {
      entries.push(entry)
      zip.readEntry()
    })
    zip.on('end', () => resolve(entries))
    // An unsafe file name is reported by yauzl as an error of the whole archive.
    zip.on('error', (error: Error) =>
      reject(invalidFileError(/path|characters|fileName/i.test(error.message) ? CBZ_MESSAGES.unsafeName : CBZ_MESSAGES.broken)),
    )
    zip.readEntry()
  })
}

/** Inflates one entry into memory, never more than `expected` bytes (the size the archive declared). */
function inflateEntry(zip: yauzl.ZipFile, entry: yauzl.Entry, expected: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        reject(invalidFileError(CBZ_MESSAGES.broken))
        return
      }
      const chunks: Buffer[] = []
      let total = 0
      stream.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > expected) {
          // More than declared: the declared size was a lie. Stop inflating at once.
          stream.destroy()
          reject(invalidFileError(CBZ_MESSAGES.sizeMismatch))
          return
        }
        chunks.push(chunk)
      })
      stream.on('error', () => reject(invalidFileError(CBZ_MESSAGES.sizeMismatch)))
      stream.on('end', () => {
        if (total !== expected) {
          reject(invalidFileError(CBZ_MESSAGES.sizeMismatch))
        } else {
          resolve(Buffer.concat(chunks, total))
        }
      })
    })
  })
}

/**
 * Opens the archive and checks everything that the central directory can tell. The caller must call close().
 * Throws a 415 for a RAR or any other non-ZIP file and a 400 for a ZIP that breaks a rule.
 */
export async function openCbz(path: string, limits: CbzLimits = CBZ_LIMITS): Promise<CbzArchive> {
  await checkSignature(path)
  const zip = await openZip(path)
  try {
    const entries = await readDirectory(zip, limits)
    const content: { entry: yauzl.Entry; name: string }[] = []
    let declaredTotal = 0

    for (const entry of entries) {
      const name = entry.fileName
      if (name.includes('\0') || name.length === 0) {
        fail(CBZ_MESSAGES.unsafeName)
      }
      if (name.endsWith('/')) {
        continue // a folder
      }
      declaredTotal += entry.uncompressedSize
      if (declaredTotal > limits.maxUnpackedBytes) {
        fail(CBZ_MESSAGES.unpackedTooLarge)
      }
      if (isJunk(name)) {
        continue
      }
      if (entry.isEncrypted()) {
        fail(CBZ_MESSAGES.encrypted)
      }
      content.push({ entry, name })
    }

    if (content.length === 0) {
      fail(CBZ_MESSAGES.empty)
    }
    if (content.length > limits.maxPages) {
      fail(CBZ_MESSAGES.tooManyPages)
    }
    content.sort((a, b) => naturalCompare(a.name, b.name))
    content.forEach(({ entry }, index) => {
      if (entry.uncompressedSize > limits.maxPageBytes) {
        fail(pageTooLargeMessage(index + 1))
      }
    })

    const pages: CbzPage[] = content.map(({ entry, name }, index) => ({
      position: index + 1,
      name,
      declaredSize: entry.uncompressedSize,
    }))
    const entryOf = new Map(content.map(({ entry }, index) => [index + 1, entry]))
    let closed = false

    return {
      pages,
      async *readPages() {
        // The actual bytes of this pass. The declared sizes were checked above, but the actual ones are what counts.
        let inflated = 0
        for (const page of pages) {
          const bytes = await inflateEntry(zip, entryOf.get(page.position)!, page.declaredSize)
          inflated += bytes.length
          if (inflated > limits.maxUnpackedBytes) {
            fail(CBZ_MESSAGES.unpackedTooLarge)
          }
          yield { page, bytes }
        }
      },
      close() {
        if (!closed) {
          closed = true
          zip.close()
        }
      },
    }
  } catch (error) {
    zip.close()
    throw error
  }
}
