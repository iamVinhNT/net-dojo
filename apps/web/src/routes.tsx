import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell.js';
import { RouteErrorBoundary } from '@/components/layout/RouteErrorBoundary.js';
import { Skeleton } from '@/components/ui/skeleton.js';
import { LabsPage } from '@/pages/Labs/index.js';
import { PathPage } from '@/pages/Path/index.js';

const EnvironmentPage = React.lazy(() =>
  import('@/pages/Environment/index.js').then((m) => ({ default: m.EnvironmentPage }))
);

const LabDetailPage = React.lazy(() =>
  import('@/pages/LabDetail/index.js').then((m) => ({ default: m.LabDetailPage }))
);

const ExamPage = React.lazy(() =>
  import('@/pages/Exam/index.js').then((m) => ({ default: m.ExamPage }))
);

const ResultPage = React.lazy(() =>
  import('@/pages/Result/index.js').then((m) => ({ default: m.ResultPage }))
);

const RouteFallback: React.FC<{ label: string }> = ({ label }) => (
  <div className="space-y-4 p-4 sm:py-6" role="status" aria-busy="true" aria-label={label}>
    <span className="sr-only">{label}</span>
    <Skeleton className="h-8 w-40 motion-reduce:animate-none" />
    <Skeleton className="h-48 w-full motion-reduce:animate-none" />
  </div>
);

export interface RouteMeta {
  path: string;
  label: string;
  element: React.ReactNode;
}

export const routesConfig: RouteMeta[] = [
  {
    path: '/environment',
    label: 'Environment',
    element: (
      <RouteErrorBoundary key="/environment">
        <React.Suspense fallback={<RouteFallback label="Loading environment" />}>
          <EnvironmentPage />
        </React.Suspense>
      </RouteErrorBoundary>
    ),
  },
  {
    path: '/labs',
    label: 'Labs',
    element: (
      <RouteErrorBoundary key="/labs">
        <LabsPage />
      </RouteErrorBoundary>
    ),
  },
  {
    path: '/labs/:id',
    label: 'Lab Detail',
    element: (
      <RouteErrorBoundary key="/labs/:id">
        <React.Suspense fallback={<RouteFallback label="Loading lab" />}>
          <LabDetailPage />
        </React.Suspense>
      </RouteErrorBoundary>
    ),
  },
  {
    path: '/path',
    label: 'Path',
    element: (
      <RouteErrorBoundary key="/path">
        <PathPage />
      </RouteErrorBoundary>
    ),
  },
  {
    path: '/exam',
    label: 'Exam',
    element: (
      <RouteErrorBoundary key="/exam">
        <React.Suspense fallback={<RouteFallback label="Loading exam" />}>
          <ExamPage />
        </React.Suspense>
      </RouteErrorBoundary>
    ),
  },
  {
    path: '/exam/results/:n',
    label: 'Exam Result',
    element: (
      <RouteErrorBoundary key="/exam/results/:n">
        <React.Suspense fallback={<RouteFallback label="Loading exam result" />}>
          <ResultPage />
        </React.Suspense>
      </RouteErrorBoundary>
    ),
  },
];

export const AppRoutes: React.FC = () => (
  <AppShell>
    <Routes>
      <Route path="/" element={<Navigate to="/path" replace />} />
      {routesConfig.map((route) => (
        <Route key={route.path} path={route.path} element={route.element} />
      ))}
      <Route path="*" element={<Navigate to="/path" replace />} />
    </Routes>
  </AppShell>
);
