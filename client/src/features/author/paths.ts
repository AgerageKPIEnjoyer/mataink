export const AUTHOR_HOME = '/author'
export const newComicPath = '/author/comics/new'
export const editComicPath = (comicId: number | string): string => `/author/comics/${comicId}/edit`
export const newEpisodePath = (comicId: number | string): string => `/author/comics/${comicId}/episodes/new`
export const editEpisodePath = (episodeId: number | string): string => `/author/episodes/${episodeId}/edit`
