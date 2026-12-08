// Limits of uploaded files (ТЗ 4.5.1-01, 4.5.1-02) and the order of pages. Used by the API and the upload queue.
const MB = 1024 * 1024

export const COVER_MAX_BYTES = 5 * MB
export const PREVIEW_MAX_BYTES = 5 * MB
export const AVATAR_MAX_BYTES = 2 * MB
export const PAGE_MAX_BYTES = 10 * MB
export const ARCHIVE_MAX_BYTES = 200 * MB
export const ARCHIVE_MAX_UNPACKED_BYTES = 1024 * MB
export const MAX_EPISODE_PAGES = 200
export const MAX_IMAGE_WIDTH = 2400

export const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type ImageContentType = (typeof IMAGE_CONTENT_TYPES)[number]

/** What the file dialog and the drop zone offer. The server decides by content, never by this list. */
export const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const
export const ARCHIVE_EXTENSIONS = ['.cbz'] as const

export const MEDIA_MESSAGES = {
  imageTypeUnsupported: 'Підтримуються лише зображення JPG, PNG та WebP',
  archiveTypeUnsupported: 'Підтримуються лише архіви CBZ',
  rarUnsupported: 'Архіви CBR (RAR) поки що не підтримуються. Збережіть їх як CBZ або завантажте окремі зображення',
  coverTooLarge: 'Обкладинка завелика: не більше 5 МБ',
  previewTooLarge: 'Превʼю завелике: не більше 5 МБ',
  pageTooLarge: 'Зображення завелике: не більше 10 МБ',
  avatarTooLarge: 'Аватар завеликий: не більше 2 МБ',
  archiveTooLarge: 'Архів завеликий: не більше 200 МБ',
  imageTooWide: 'Ширина зображення не може перевищувати 2400 пікселів',
  imageCorrupt: 'Не вдалося прочитати зображення: файл пошкоджений',
  pageLimit: 'В епізоді може бути не більше 200 сторінок',
  fileRequired: 'Додайте файл',
  tooManyFiles: 'Надсилайте один файл за раз',
} as const

const chunks = (text: string): string[] => text.match(/\d+|\D+/g) ?? []

function compareDigitChunks(a: string, b: string): number {
  const left = a.replace(/^0+/, '')
  const right = b.replace(/^0+/, '')
  if (left.length !== right.length) return left.length - right.length
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Natural order of file names: page2 comes before page10 and letter case does not matter. Equal names in this
 * sense are ordered by their exact text, so the result never depends on the input order.
 */
export function naturalCompare(a: string, b: string): number {
  const left = chunks(a)
  const right = chunks(b)
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const x = left[index]!
    const y = right[index]!
    const bothNumbers = /^\d/.test(x) && /^\d/.test(y)
    const result = bothNumbers ? compareDigitChunks(x, y) : compareText(x.toLowerCase(), y.toLowerCase())
    if (result !== 0) return result
  }
  if (left.length !== right.length) return left.length - right.length
  return compareText(a, b)
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** A copy of the names in natural order. */
export const sortNaturally = (names: readonly string[]): string[] => [...names].sort(naturalCompare)
