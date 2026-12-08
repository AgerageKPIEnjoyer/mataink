import { useState } from 'react'
import type { LibraryState } from '@mataink/shared'
import { getComic } from '../../api/catalogApi.ts'
import { addToLibrary, getLibrary, getPurchases, removeFromLibrary } from '../../api/libraryApi.ts'
import { useSessionKey } from '../auth/useSessionKey.ts'
import { messageOf } from '../messageOf.ts'
import { useResource } from '../useResource.ts'
import { libraryButtonKind } from './library.ts'

/** The library button of a comic page. It changes in place, after the server has confirmed. */
export function useLibraryButton(comicId: number, initial: LibraryState) {
  const { role } = useSessionKey()
  const [state, setState] = useState(initial)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const kind = libraryButtonKind(state, role)

  async function toggle() {
    setPending(true)
    setError(null)
    try {
      if (kind === 'add') {
        await addToLibrary(comicId)
        setState('added')
      } else if (kind === 'remove') {
        await removeFromLibrary(comicId)
        // Only the server knows whether it can be added again: a hidden comic cannot.
        const comic = await getComic(comicId).catch(() => null)
        setState(comic?.libraryState ?? 'not_added')
      }
    } catch (failure) {
      setError(messageOf(failure))
    } finally {
      setPending(false)
    }
  }

  return { kind, pending, error, toggle: () => void toggle() }
}

/** One page of the bought episodes. */
export function usePurchases(page: number) {
  const session = useSessionKey()
  return useResource(() => getPurchases(page), `purchases:${page}:${session.key}`, session.ready)
}

/** One page of the library, and removing from it. */
export function useLibrary(page: number) {
  const session = useSessionKey()
  const resource = useResource(() => getLibrary(page), `library:${page}:${session.key}`, session.ready)
  const [removingId, setRemovingId] = useState<number | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  async function remove(comicId: number) {
    setRemovingId(comicId)
    setActionError(null)
    try {
      await removeFromLibrary(comicId)
      if (resource.status === 'success') resource.reload()
    } catch (failure) {
      setActionError(messageOf(failure))
    } finally {
      setRemovingId(null)
    }
  }

  return { resource, removingId, actionError, remove: (comicId: number) => void remove(comicId) }
}
