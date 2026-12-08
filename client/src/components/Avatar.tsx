import { useState } from 'react'
import { useAuth } from '../features/auth/useAuth.ts'
import { createLinkRefreshGate } from '../features/linkRefresh.ts'

// One gate for all places that show the avatar: an expired link is renewed once, not once per picture.
const shouldRefresh = createLinkRefreshGate()

interface AvatarProps {
  url: string | null
  nickname: string
  /** Size and colours; the same for the picture and for the letter. */
  className?: string
}

/** The signed-in user's picture, or the first letter of the nickname. Its link lives 15 minutes at most. */
export function Avatar({ url, nickname, className }: AvatarProps) {
  const { refreshUser } = useAuth()
  const [failed, setFailed] = useState<string | null>(null)

  if (url && failed !== url) {
    return (
      <img
        className={className}
        src={url}
        alt=""
        onError={() => {
          setFailed(url)
          if (shouldRefresh(url)) refreshUser().catch(() => undefined)
        }}
      />
    )
  }
  return (
    <span className={className} aria-hidden="true">
      {[...nickname][0]?.toUpperCase()}
    </span>
  )
}
