import { useState } from 'react'
import { useAuth } from '../../features/auth/useAuth.ts'
import { useOpenTopUp } from '../../features/finance/topUpContext.ts'
import { shouldAutoOpenPurchase } from '../../features/reader/readerState.ts'
import type { LockedEpisode, LockedPanelModel } from '../../features/reader/readerState.ts'
import { PurchaseModal } from '../finance/PurchaseModal.tsx'
import { LockedPanel } from './LockedPanel.tsx'

interface LockedEpisodeViewProps {
  episode: LockedEpisode
  panel: LockedPanelModel
  returnTo: string
  /** Loads the episode again after it was bought. */
  onPurchased: () => void
}

/**
 * A locked episode: the panel, and over it the purchase window for a reader. Give it a key per episode and user, so
 * that the window opens by itself once for every visit.
 */
export function LockedEpisodeView({ episode, panel, returnTo, onPurchased }: LockedEpisodeViewProps) {
  const auth = useAuth()
  const openTopUp = useOpenTopUp()
  const [buying, setBuying] = useState(() => shouldAutoOpenPurchase(episode))
  const { price } = episode

  return (
    <>
      <LockedPanel model={panel} comicId={String(episode.comicId)} returnTo={returnTo} onBuy={() => setBuying(true)} />
      {buying && price !== null && auth.status === 'authenticated' && (
        <PurchaseModal
          episode={{ ...episode, price }}
          balance={auth.user.balance}
          onClose={() => setBuying(false)}
          onDone={() => {
            setBuying(false)
            onPurchased()
          }}
          onTopUp={(missing) => {
            setBuying(false)
            // Back to the purchase once the top-up window is closed.
            openTopUp({ missing, onClose: () => setBuying(true) })
          }}
        />
      )}
    </>
  )
}
