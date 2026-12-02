import type { EpisodeListItem } from '@mataink/shared'

export interface EpisodeBadge {
  kind: 'free' | 'paid' | 'purchased'
  label: string
}

/** What the badge in the episode list says: free, the price, or that the user already bought it. */
export function episodeBadge(episode: Pick<EpisodeListItem, 'access' | 'price' | 'purchased'>): EpisodeBadge {
  if (episode.access === 'free') {
    return { kind: 'free', label: 'Безкоштовно' }
  }
  if (episode.purchased) {
    return { kind: 'purchased', label: 'Придбано' }
  }
  return { kind: 'paid', label: `${episode.price ?? 0} C` }
}
