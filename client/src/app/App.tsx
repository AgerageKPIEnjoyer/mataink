import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { TopUpProvider } from '../components/finance/TopUpProvider.tsx'
import { NotificationsProvider } from '../components/notifications/NotificationsProvider.tsx'
import { GuestOnly, ModeratorBoundary, ReaderOnly, RequireAuth, RequireAuthor, RequireModerator } from '../components/RouteGuards.tsx'
import { AuthProvider } from '../features/auth/AuthProvider.tsx'
import { AuthorCabinetPage } from '../pages/AuthorCabinetPage.tsx'
import { CatalogPage } from '../pages/CatalogPage.tsx'
import { ComicPage } from '../pages/ComicPage.tsx'
import { EpisodeFormPage } from '../pages/EpisodeFormPage.tsx'
import { LibraryPage } from '../pages/LibraryPage.tsx'
import { LoginPage } from '../pages/LoginPage.tsx'
import { ModerationEpisodePage } from '../pages/ModerationEpisodePage.tsx'
import { ModerationQueuePage } from '../pages/ModerationQueuePage.tsx'
import { NotificationsPage } from '../pages/NotificationsPage.tsx'
import { ProfilePage } from '../pages/ProfilePage.tsx'
import { ProfileSettingsPage } from '../pages/ProfileSettingsPage.tsx'
import { ProjectFormPage } from '../pages/ProjectFormPage.tsx'
import { ProtectedPlaceholderPage } from '../pages/ProtectedPlaceholderPage.tsx'
import { ReaderPage } from '../pages/ReaderPage.tsx'
import { RegisterPage } from '../pages/RegisterPage.tsx'
import { SearchPage } from '../pages/SearchPage.tsx'
import { TransactionsPage } from '../pages/TransactionsPage.tsx'
import { Layout } from './Layout.tsx'

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <NotificationsProvider>
          <TopUpProvider>
            <Routes>
              {/* A moderator is kept in the moderation section: any other page is replaced by the queue. */}
              <Route element={<ModeratorBoundary />}>
                {/* The reading mode has its own bar instead of the header. */}
                <Route path="comics/:comicId/episodes/:number" element={<ReaderPage />} />
                <Route element={<Layout />}>
                  <Route index element={<CatalogPage />} />
                  <Route path="search" element={<SearchPage />} />
                  <Route path="comics/:comicId" element={<ComicPage />} />
                  <Route element={<GuestOnly />}>
                    <Route path="login" element={<LoginPage />} />
                    <Route path="register" element={<RegisterPage />} />
                  </Route>
                  <Route element={<RequireAuth />}>
                    <Route path="protected" element={<ProtectedPlaceholderPage />} />
                    <Route path="profile" element={<ProfilePage />} />
                    <Route path="profile/settings" element={<ProfileSettingsPage />} />
                    <Route path="notifications" element={<NotificationsPage />} />
                    <Route element={<ReaderOnly />}>
                      <Route path="library" element={<LibraryPage />} />
                      <Route path="transactions" element={<TransactionsPage />} />
                    </Route>
                    <Route element={<RequireAuthor />}>
                      <Route path="author" element={<AuthorCabinetPage />} />
                      <Route path="author/comics/new" element={<ProjectFormPage />} />
                      <Route path="author/comics/:comicId/edit" element={<ProjectFormPage />} />
                      <Route path="author/comics/:comicId/episodes/new" element={<EpisodeFormPage />} />
                      <Route path="author/episodes/:episodeId/edit" element={<EpisodeFormPage />} />
                    </Route>
                    <Route element={<RequireModerator />}>
                      <Route path="moderation" element={<ModerationQueuePage />} />
                      <Route path="moderation/episodes/:episodeId" element={<ModerationEpisodePage />} />
                    </Route>
                  </Route>
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Route>
            </Routes>
          </TopUpProvider>
        </NotificationsProvider>
      </BrowserRouter>
    </AuthProvider>
  )
}
