import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { MotionConfig } from 'motion/react';
import { ToastProvider } from '@/components/ui/Toast';
import { Spinner } from '@/components/ui/Spinner';
import { AuthProvider } from '@/hooks/useAuth';
import { isConfigured } from '@/lib/env';
import { ErrorBoundary } from '@/pages/ErrorBoundary';
import HomePage from '@/pages/HomePage';
import NotFound from '@/pages/NotFound';
import SetupRequired from '@/pages/SetupRequired';

// División de código: los celulares solo descargan la interfaz de votación.
const VotePage = lazy(() => import('@/pages/vote/VotePage'));
const ScreenPage = lazy(() => import('@/pages/screen/ScreenPage'));
const AdminLogin = lazy(() => import('@/pages/admin/AdminLogin'));
const AdminLayout = lazy(() => import('@/pages/admin/AdminLayout'));
const AdminHome = lazy(() => import('@/pages/admin/AdminHome'));
const EventPage = lazy(() => import('@/pages/admin/EventPage'));
const SummaryTab = lazy(() => import('@/pages/admin/tabs/SummaryTab'));
const ControlTab = lazy(() => import('@/pages/admin/tabs/ControlTab'));
const ParticipantsTab = lazy(() => import('@/pages/admin/tabs/ParticipantsTab'));
const PhotosTab = lazy(() => import('@/pages/admin/tabs/PhotosTab'));
const CodesTab = lazy(() => import('@/pages/admin/tabs/CodesTab'));
const SettingsTab = lazy(() => import('@/pages/admin/tabs/SettingsTab'));
const ResultsTab = lazy(() => import('@/pages/admin/tabs/ResultsTab'));

const fallback = (
  <div className="flex min-h-dvh items-center justify-center">
    <Spinner />
  </div>
);
const wrap = (el: React.ReactNode) => <Suspense fallback={fallback}>{el}</Suspense>;

const router = createBrowserRouter([
  { path: '/', element: <HomePage />, errorElement: <ErrorBoundary /> },
  { path: '/vote/:eventCode', element: wrap(<VotePage />), errorElement: <ErrorBoundary /> },
  { path: '/screen/:eventCode', element: wrap(<ScreenPage />), errorElement: <ErrorBoundary /> },
  { path: '/admin/login', element: wrap(<AdminLogin />), errorElement: <ErrorBoundary /> },
  {
    path: '/admin',
    element: wrap(<AdminLayout />),
    errorElement: <ErrorBoundary />,
    children: [
      { index: true, element: wrap(<AdminHome />) },
      {
        path: 'events/:eventId',
        element: wrap(<EventPage />),
        children: [
          { index: true, element: wrap(<SummaryTab />) },
          { path: 'control', element: wrap(<ControlTab />) },
          { path: 'participants', element: wrap(<ParticipantsTab />) },
          { path: 'photos', element: wrap(<PhotosTab />) },
          { path: 'codes', element: wrap(<CodesTab />) },
          { path: 'settings', element: wrap(<SettingsTab />) },
          { path: 'results', element: wrap(<ResultsTab />) },
        ],
      },
    ],
  },
  { path: '*', element: <NotFound /> },
]);

export default function App() {
  if (!isConfigured) return <SetupRequired />;
  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </ToastProvider>
    </MotionConfig>
  );
}
