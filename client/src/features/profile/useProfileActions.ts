import { useState } from 'react'
import { activateAuthor } from '../../api/authorApi.ts'
import { useAuth } from '../auth/useAuth.ts'

/** The actions of the profile page: «Стати автором» and «Вийти». */
export function useProfileActions() {
  const auth = useAuth()
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutFailed, setLogoutFailed] = useState(false)

  return {
    loggingOut,
    logoutFailed,
    /** Instant and final (ТЗ 4.1.2-11). The user stays on the page: the badge and the links change. */
    async becomeAuthor() {
      await activateAuthor()
      await auth.refreshUser()
    },
    async logout() {
      setLoggingOut(true)
      setLogoutFailed(false)
      try {
        await auth.logout()
      } catch {
        setLogoutFailed(true)
        setLoggingOut(false)
      }
    },
  }
}
