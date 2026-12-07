// Sends one file of the upload queue and reports what happens to the queue. Apart from React, so that it can be
// tested together with the queue and the real requests.
import { uploadArchive, uploadPage } from '../../api/authorApi.ts'
import { UploadCancelled } from '../../api/upload.ts'
import { messageOf } from '../messageOf.ts'
import type { QueueAction, UploadItem } from './uploadQueue.ts'

export interface UploadJob {
  episodeId: number
  item: Pick<UploadItem, 'id' | 'kind'>
  file: File
  signal: AbortSignal
}

/** Never rejects: a failure becomes the state of the file in the queue. */
export async function runUpload(
  { episodeId, item, file, signal }: UploadJob,
  dispatch: (action: QueueAction) => void,
): Promise<void> {
  dispatch({ type: 'start', id: item.id })
  const send = item.kind === 'archive' ? uploadArchive : uploadPage
  try {
    // An expired access token is refreshed inside the request, which then sends the same file again.
    await send(episodeId, file, {
      signal,
      onProgress: (fraction) => dispatch({ type: 'progress', id: item.id, fraction }),
    })
    dispatch({ type: 'succeeded', id: item.id })
  } catch (error) {
    // A file that the author cancelled is already marked as cancelled.
    if (!(error instanceof UploadCancelled)) dispatch({ type: 'failed', id: item.id, message: messageOf(error) })
  }
}
