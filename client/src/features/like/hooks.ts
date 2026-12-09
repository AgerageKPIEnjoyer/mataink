import { useRef, useState } from 'react'
import type { LikeResponse } from '@mataink/shared'
import { deleteLike, putLike } from '../../api/likeApi.ts'
import { messageOf } from '../messageOf.ts'

/**
 * The like of the episode on the reader page: its state and the count, and pressing the button. The page changes after
 * the server has confirmed, with the numbers the server answers. One request at a time: a second press made while one
 * is on its way is ignored.
 */
export function useLike(comicId: number, number: number, initial: LikeResponse) {
  const [like, setLike] = useState(initial)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  async function toggle() {
    if (busy.current) return
    busy.current = true
    setPending(true)
    setError(null)
    try {
      setLike(await (like.liked ? deleteLike(comicId, number) : putLike(comicId, number)))
    } catch (failure) {
      setError(messageOf(failure))
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return { like, pending, error, toggle: () => void toggle() }
}
