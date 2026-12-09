import { useCallback, useState } from 'react'
import { restoreEpisode } from '../../api/authorApi.ts'
import { GENERIC_ERROR_MESSAGE } from '../../api/http.ts'

/** «Відновити» of a hidden episode: one request at a time, the server's message when it is refused. */
export function useEpisodeRestore(onRestored: () => void) {
  const [pendingId, setPendingId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const restore = useCallback(
    async (episodeId: number) => {
      setPendingId(episodeId)
      setError(null)
      try {
        await restoreEpisode(episodeId)
        onRestored()
      } catch (failure) {
        setError(failure instanceof Error && failure.message ? failure.message : GENERIC_ERROR_MESSAGE)
        onRestored()
      } finally {
        setPendingId(null)
      }
    },
    [onRestored],
  )

  return { pendingId, error, restore }
}
