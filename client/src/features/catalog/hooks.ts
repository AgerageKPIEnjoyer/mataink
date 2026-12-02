import { getComic, getComics, getEpisodes, getGenres } from '../../api/catalogApi.ts'
import type { ComicListParams } from '../../api/catalogApi.ts'
import { useSessionKey } from '../auth/useSessionKey.ts'
import { useResource } from '../useResource.ts'

export const useGenres = () => useResource(getGenres, 'genres')

export const useComicList = (params: ComicListParams) =>
  useResource(() => getComics(params), `comics:${JSON.stringify(params)}`)

/** The comic page and its episode list depend on who is looking (hidden comics, purchases). */
export function useComic(comicId: string) {
  const session = useSessionKey()
  return useResource(() => getComic(comicId), `comic:${comicId}:${session.key}`, session.ready)
}

export function useEpisodeList(comicId: string, page: number) {
  const session = useSessionKey()
  return useResource(() => getEpisodes(comicId, page), `episodes:${comicId}:${page}:${session.key}`, session.ready)
}
