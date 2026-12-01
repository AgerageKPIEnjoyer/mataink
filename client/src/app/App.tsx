import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { GuestOnly, RequireAuth } from '../components/RouteGuards.tsx'
import { AuthProvider } from '../features/auth/AuthProvider.tsx'
import { CatalogPage } from '../pages/CatalogPage.tsx'
import { LoginPage } from '../pages/LoginPage.tsx'
import { ProtectedPlaceholderPage } from '../pages/ProtectedPlaceholderPage.tsx'
import { RegisterPage } from '../pages/RegisterPage.tsx'
import { Layout } from './Layout.tsx'

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<CatalogPage />} />
            <Route element={<GuestOnly />}>
              <Route path="login" element={<LoginPage />} />
              <Route path="register" element={<RegisterPage />} />
            </Route>
            <Route element={<RequireAuth />}>
              <Route path="protected" element={<ProtectedPlaceholderPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
