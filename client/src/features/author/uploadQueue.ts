// The upload queue of the episode form: a pure state machine (tested), driven by a hook that does the requests.
//
// Rules:
//  - files go one at a time, in the order they were added;
//  - when a file fails the queue PAUSES. The author decides: retry it, skip it, or cancel the rest;
//  - a cancelled or skipped file is never uploaded, a finished one is never uploaded again.
import {
  ARCHIVE_EXTENSIONS,
  ARCHIVE_MAX_BYTES,
  IMAGE_EXTENSIONS,
  MEDIA_MESSAGES,
  PAGE_MAX_BYTES,
  naturalCompare,
} from '@mataink/shared'

export type UploadKind = 'archive' | 'image'
export type UploadStatus = 'waiting' | 'uploading' | 'done' | 'failed' | 'skipped' | 'cancelled'

export interface UploadItem {
  id: number
  name: string
  size: number
  kind: UploadKind
  status: UploadStatus
  /** 0..1 */
  progress: number
  error: string | null
}

export interface QueueState {
  items: UploadItem[]
}

export const emptyQueue: QueueState = { items: [] }

export interface CheckedFile {
  name: string
  size: number
  kind: UploadKind
}

/** The caller gives the ids (a counter of its own), so two drops before a re-render can never share one. */
export type NewUpload = CheckedFile & { id: number }

export interface RejectedFile {
  name: string
  reason: string
}

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot).toLowerCase()
}

const MB = 1024 * 1024
export const formatSize = (bytes: number): string =>
  bytes >= MB ? `${(bytes / MB).toFixed(1).replace('.', ',')} МБ` : `${Math.max(1, Math.round(bytes / 1024))} КБ`

/**
 * Checks what the author dropped before anything is sent (the server checks again, by content).
 * An archive replaces ALL pages, so it is accepted only alone: mixing it with pictures would make the result depend on
 * the order. Pictures are put in natural order of their names (page2 before page10).
 */
export function planAdd<Source extends { name: string; size: number }>(
  files: readonly Source[],
  context: { hasPendingArchive: boolean },
): { accepted: (CheckedFile & { source: Source })[]; rejected: RejectedFile[] } {
  // The source is kept as it is: a File must not be spread, its name and size are not own properties.
  type Checked = CheckedFile & { source: Source }
  const accepted: Checked[] = []
  const rejected: RejectedFile[] = []

  for (const file of files) {
    const extension = extensionOf(file.name)
    if (extension === '.cbr' || extension === '.rar') {
      rejected.push({ name: file.name, reason: MEDIA_MESSAGES.rarUnsupported })
    } else if ((ARCHIVE_EXTENSIONS as readonly string[]).includes(extension)) {
      if (file.size > ARCHIVE_MAX_BYTES) rejected.push({ name: file.name, reason: MEDIA_MESSAGES.archiveTooLarge })
      else if (file.size === 0) rejected.push({ name: file.name, reason: MEDIA_MESSAGES.fileRequired })
      else accepted.push({ name: file.name, size: file.size, kind: 'archive', source: file })
    } else if ((IMAGE_EXTENSIONS as readonly string[]).includes(extension)) {
      if (file.size > PAGE_MAX_BYTES) rejected.push({ name: file.name, reason: MEDIA_MESSAGES.pageTooLarge })
      else if (file.size === 0) rejected.push({ name: file.name, reason: MEDIA_MESSAGES.fileRequired })
      else accepted.push({ name: file.name, size: file.size, kind: 'image', source: file })
    } else {
      rejected.push({ name: file.name, reason: 'Підтримуються архіви CBZ та зображення JPG, PNG, WebP' })
    }
  }

  const archives = accepted.filter((file) => file.kind === 'archive')
  const images = accepted.filter((file) => file.kind === 'image')
  const mixing = (archives.length > 0 && images.length > 0) || archives.length > 1 || (archives.length > 0 && context.hasPendingArchive)
  if (mixing) {
    const reason =
      'Архів замінює всі сторінки епізоду, тому додавайте або один архів, або окремі зображення — не разом'
    return { accepted: [], rejected: [...rejected, ...accepted.map((file) => ({ name: file.name, reason }))] }
  }
  images.sort((a, b) => naturalCompare(a.name, b.name))
  return { accepted: archives.length > 0 ? archives : images, rejected }
}

export type QueueAction =
  | { type: 'add'; files: NewUpload[] }
  | { type: 'start'; id: number }
  | { type: 'progress'; id: number; fraction: number }
  | { type: 'succeeded'; id: number }
  | { type: 'failed'; id: number; message: string }
  | { type: 'retry'; id: number }
  | { type: 'skip'; id: number }
  | { type: 'cancel'; id: number }
  | { type: 'cancelRest' }
  | { type: 'clearFinished' }

const isOpen = (item: UploadItem): boolean =>
  item.status === 'waiting' || item.status === 'uploading' || item.status === 'failed'

function update(state: QueueState, id: number, change: (item: UploadItem) => UploadItem): QueueState {
  return { ...state, items: state.items.map((item) => (item.id === id ? change(item) : item)) }
}

export function queueReducer(state: QueueState, action: QueueAction): QueueState {
  switch (action.type) {
    case 'add': {
      const items = action.files.map<UploadItem>((file) => ({
        id: file.id,
        name: file.name,
        size: file.size,
        kind: file.kind,
        status: 'waiting',
        progress: 0,
        error: null,
      }))
      return { items: [...state.items, ...items] }
    }
    case 'start':
      return update(state, action.id, (item) => (item.status === 'waiting' ? { ...item, status: 'uploading', progress: 0 } : item))
    case 'progress':
      return update(state, action.id, (item) =>
        item.status === 'uploading' ? { ...item, progress: Math.min(1, Math.max(item.progress, action.fraction)) } : item,
      )
    case 'succeeded':
      return update(state, action.id, (item) => (item.status === 'uploading' ? { ...item, status: 'done', progress: 1, error: null } : item))
    case 'failed':
      return update(state, action.id, (item) =>
        item.status === 'uploading' ? { ...item, status: 'failed', error: action.message } : item,
      )
    case 'retry':
      return update(state, action.id, (item) => (item.status === 'failed' ? { ...item, status: 'waiting', progress: 0, error: null } : item))
    case 'skip':
      return update(state, action.id, (item) => (item.status === 'failed' ? { ...item, status: 'skipped' } : item))
    case 'cancel':
      // A file that is being sent is stopped by the hook; here it only leaves the queue.
      return update(state, action.id, (item) => (isOpen(item) ? { ...item, status: 'cancelled', error: null } : item))
    case 'cancelRest':
      return { ...state, items: state.items.map((item) => (isOpen(item) ? { ...item, status: 'cancelled', error: null } : item)) }
    case 'clearFinished':
      return { ...state, items: state.items.filter(isOpen) }
  }
}

/** The file to send now: nothing while another one is on its way or failed (the queue is paused). */
export function nextToStart(state: QueueState): UploadItem | null {
  if (state.items.some((item) => item.status === 'uploading' || item.status === 'failed')) {
    return null
  }
  return state.items.find((item) => item.status === 'waiting') ?? null
}

export const isPaused = (state: QueueState): boolean => state.items.some((item) => item.status === 'failed')
export const isBusy = (state: QueueState): boolean =>
  state.items.some((item) => item.status === 'uploading' || item.status === 'waiting' || item.status === 'failed')
export const hasPendingArchive = (state: QueueState): boolean =>
  state.items.some((item) => item.kind === 'archive' && isOpen(item))
