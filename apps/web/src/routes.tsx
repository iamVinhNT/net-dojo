import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell.js';
import { RouteErrorBoundary } from '@/components/layout/RouteErrorBoundary.js';
import { EnvironmentPage } from '@/pages/Environment/index.js';
import { PathPage } from '@/pages/Path/index.js';
import { LabDetailPlaceholderPage, LabsPlaceholderPage } from '@/pages/PlaceholderPage.js';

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
        <EnvironmentPage />
      </RouteErrorBoundary>
    ),
  },
  {
    path: '/labs',
    label: 'Labs',
    element: (
      <RouteErrorBoundary key="/labs">
        <LabsPlaceholderPage />
      </RouteErrorBoundary>
    ),
  },
  {
    path: '/labs/:id',
    label: 'Lab Detail',
    element: (
      <RouteErrorBoundary key="/labs/:id">
        <LabDetailPlaceholderPage />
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
