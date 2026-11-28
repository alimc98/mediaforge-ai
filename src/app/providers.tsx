'use client';

/**
 * App-wide providers: TanStack Query, next-themes, i18n, online/offline
 * detection, global keyboard shortcuts, command palette, toasts.
 */
import React, { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { I18nProvider } from '@/lib/i18n';
import { useUiStore } from '@/stores/ui-store';
import { toast } from '@/stores/toast-store';
import { Toaster } from '@/components/ui/toaster';
import { CommandPalette } from '@/components/layout/command-palette';
import { ErrorBoundary } from '@/components/layout/error-boundary';

/** Global keyboard shortcuts: Ctrl/Cmd+K opens the command palette. */
function GlobalShortcuts() {
  const toggleCommandPalette = useUiStore((s) => s.toggleCommandPalette);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        toggleCommandPalette();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleCommandPalette]);

  return null;
}

/** Online/offline watcher with user notification. */
function OnlineWatcher() {
  const setOnline = useUiStore((s) => s.setOnline);

  useEffect(() => {
    const handle = () => {
      const isOnline = navigator.onLine;
      setOnline(isOnline);
      if (!isOnline) {
        toast.warning('You are offline', 'Generation is paused. Your local data is safe.');
      }
    };
    window.addEventListener('online', handle);
    window.addEventListener('offline', handle);
    setOnline(navigator.onLine);
    return () => {
      window.removeEventListener('online', handle);
      window.removeEventListener('offline', handle);
    };
  }, [setOnline]);

  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: (failureCount, error) => {
              const status = (error as { status?: number })?.status;
              if (status && status >= 400 && status < 500) return false;
              return failureCount < 2;
            },
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange>
        <I18nProvider>
          <ErrorBoundary>
            <GlobalShortcuts />
            <OnlineWatcher />
            {children}
            <CommandPalette />
            <Toaster />
          </ErrorBoundary>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}