import { useRef, useState } from 'react'
import type { RatingResponse } from '@mataink/shared'
import { deleteRating, putRating } from '../../api/ratingApi.ts'
import { messageOf } from '../messageOf.ts'

/**
 * The numbers of a comic page that change when the reader rates, and setting or removing the rating. The page
 * changes after the server has confirmed, with the numbers the server answers. One request at a time: a second
 * choice made while one is on its way is ignored.
 */
export function useRating(comicId: number, initial: RatingResponse) {
  const [rating, setRating] = useState(initial)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  async function run(action: () => Promise<RatingResponse>) {
    if (busy.current) return
    busy.current = true
    setPending(true)
    setError(null)
    try {
      setRating(await action())
    } catch (failure) {
      setError(messageOf(failure))
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return {
    rating,
    pending,
    error,
    rate: (value: number) => void run(() => putRating(comicId, value)),
    clear: () => void run(() => deleteRating(comicId)),
  }
}
