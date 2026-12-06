// What an uploaded file really is. The type comes from the first bytes, never from the file name or from the
// Content-Type header of the request (ТЗ 4.2.1-02). The size of a picture is read from its header only: nothing is
// decoded, so a damaged picture that has a valid header is not noticed here.
import { imageSize } from 'image-size'
import { MAX_IMAGE_WIDTH, MEDIA_MESSAGES } from '@mataink/shared'
import type { ImageContentType } from '@mataink/shared'
import { invalidFileError, unsupportedFileError } from '../../errors.js'

export type DetectedKind = ImageContentType | 'zip' | 'rar' | 'unknown'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0): boolean =>
  bytes.length >= offset + signature.length && signature.every((value, index) => bytes[offset + index] === value)

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0))

/** The kind of a file by its first bytes. Archives are told apart from pictures here; their content is not read. */
export function detectKind(bytes: Uint8Array): DetectedKind {
  if (startsWith(bytes, PNG_SIGNATURE)) return 'image/png'
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp'
  // PK 03 04 (a file), PK 05 06 (an empty archive) and PK 07 08 (a split archive).
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06]) || startsWith(bytes, [0x50, 0x4b, 0x07, 0x08])) {
    return 'zip'
  }
  // "Rar!" 1A 07 00 (RAR 4) and 1A 07 01 00 (RAR 5).
  if (startsWith(bytes, [...ascii('Rar!'), 0x1a, 0x07])) return 'rar'
  return 'unknown'
}

export interface InspectedImage {
  contentType: ImageContentType
  /** Width as a viewer shows it (a photo turned by its EXIF mark is measured after the turn). */
  width: number
  height: number
}

/**
 * Accepts a JPEG, PNG or WebP of at most `maxWidth` pixels. Throws a 415 for any other type (an archive, a script, a
 * renamed executable) and a 400 for a picture that is too wide or whose header cannot be read.
 */
export function inspectImage(bytes: Uint8Array, maxWidth: number = MAX_IMAGE_WIDTH): InspectedImage {
  const kind = detectKind(bytes)
  if (kind !== 'image/jpeg' && kind !== 'image/png' && kind !== 'image/webp') {
    throw unsupportedFileError(MEDIA_MESSAGES.imageTypeUnsupported)
  }

  let width: number
  let height: number
  try {
    const size = imageSize(bytes)
    // A header of another type than the first bytes say is not trusted.
    const expected = kind === 'image/jpeg' ? 'jpg' : kind === 'image/png' ? 'png' : 'webp'
    if (size.type !== expected || !size.width || !size.height) {
      throw new Error('size does not match')
    }
    // EXIF orientation 5-8 means that the picture is shown turned by a quarter.
    const turned = size.orientation !== undefined && size.orientation >= 5 && size.orientation <= 8
    width = turned ? size.height : size.width
    height = turned ? size.width : size.height
  } catch {
    throw invalidFileError(MEDIA_MESSAGES.imageCorrupt)
  }

  if (width > maxWidth) {
    throw invalidFileError(MEDIA_MESSAGES.imageTooWide)
  }
  return { contentType: kind, width, height }
}
