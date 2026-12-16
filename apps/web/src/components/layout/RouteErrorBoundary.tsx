import React, { Component, type ReactNode } from 'react';
import { Button } from '@/components/ui/button.js';

export interface RouteErrorBoundaryProps {
  children: ReactNode;
}

interface RouteErrorBoundaryState {
  hasError: boolean;
}

/**
 * Route-level error boundary for lazily loaded route chunks.
 * Keeps AppShell (nav and header) mounted while displaying a fallback alert.
 */
export class RouteErrorBoundary extends Component<RouteErrorBoundaryProps, RouteErrorBoundaryState> {
  override state: RouteErrorBoundaryState = {
    hasError: false,
  };

  static getDerivedStateFromError(): RouteErrorBoundaryState {
    return { hasError: true };
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="p-4 sm:py-6" role="alert">
          <div className="flex flex-col items-start gap-4 rounded-lg border border-border bg-card p-6 text-card-foreground">
            <div className="space-y-1">
              <p className="text-base font-semibold">This page could not load.</p>
              <p className="text-sm text-muted-foreground">Reload the page to try again.</p>
            </div>
            <Button type="button" onClick={this.handleReload}>
              Reload
            </Button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
