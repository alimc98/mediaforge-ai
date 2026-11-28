'use client';

/**
 * Top-level error boundary — never shows raw stack traces to users.
 */
import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/primitives';

interface State {
  hasError: boolean;
  message?: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Safe debug log — no secrets involved.
    console.error('[MediaForge] Unhandled UI error:', error.message, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center">
          <AlertTriangle className="h-10 w-10 text-amber-500" />
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="max-w-md text-sm text-muted-foreground">
            The application hit an unexpected error. Your data is safe on disk. Reloading usually fixes this.
          </p>
          <Button onClick={() => window.location.reload()}>Reload application</Button>
        </div>
      );
    }
    return this.props.children;
  }
}