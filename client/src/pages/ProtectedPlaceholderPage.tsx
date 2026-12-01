import { useAuth } from '../features/auth/useAuth.ts'

/** Placeholder that shows the route guard at work; real protected pages come in later slices. */
export function ProtectedPlaceholderPage() {
  const auth = useAuth()

  return (
    <main className="placeholder">
      <h1>Захищена сторінка</h1>
      {auth.status === 'authenticated' && <p>Ви увійшли як {auth.user.nickname}.</p>}
    </main>
  )
}
