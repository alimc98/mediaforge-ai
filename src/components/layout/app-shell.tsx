'use client';

/**
 * Application shell: desktop sidebar, top bar (theme, palette, queue badge,
 * online status), and mobile bottom navigation.
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTheme } from 'next-themes';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  LayoutDashboard,
  Sparkles,
  Images,
  History,
  Star,
  ListOrdered,
  Boxes,
  Library,
  Settings,
  Sun,
  Moon,
  Command,
  WifiOff,
  PanelLeftClose,
  PanelLeft,
  BarChart3,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/lib/client/api';
import { Tooltip } from '@/components/ui/primitives';

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { t } = useI18n();
  const { setTheme } = useTheme();
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const online = useUiStore((s) => s.online);

  // Hydration safety: persisted state (zustand) and theme resolution differ
  // between server and first client render. Render theme-dependent and
  // persisted-state-dependent UI only after mount; server and client first
  // render are then byte-identical.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const { data: jobsData } = useQuery({
    queryKey: ['jobs'],
    queryFn: () => api.getJobs(),
    refetchInterval: (query) => {
      const active = query.state.data?.jobs.some((j) => j.status === 'queued' || j.status === 'processing');
      return active ? 5000 : false;
    },
  });
  const activeJobs = jobsData?.jobs.filter((j) => j.status === 'queued' || j.status === 'processing').length ?? 0;

  const navItems = [
    { href: '/', label: t.nav.dashboard, icon: LayoutDashboard },
    { href: '/create', label: t.nav.create, icon: Sparkles },
    { href: '/gallery', label: t.nav.gallery, icon: Images },
    { href: '/history', label: t.nav.history, icon: History },
    { href: '/favorites', label: t.nav.favorites, icon: Star },
    { href: '/queue', label: t.nav.queue, icon: ListOrdered, badge: activeJobs },
    { href: '/models', label: t.nav.models, icon: Boxes },
    { href: '/prompts', label: t.nav.prompts, icon: Library },
    { href: '/usage', label: t.nav.usage, icon: BarChart3 },
    { href: '/settings', label: t.nav.settings, icon: Settings },
  ];

  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

  return (
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          'sticky top-0 hidden h-screen shrink-0 flex-col border-r bg-card/50 md:flex',
          collapsed ? 'w-16' : 'w-60',
        )}
      >
        <div className="flex h-14 items-center gap-2 border-b px-4">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Sparkles className="h-4 w-4" />
          </div>
          {!collapsed && <span className="truncate text-sm font-semibold">{t.appName}</span>}
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto p-2 scrollbar-thin" aria-label="Main navigation">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive(item.href) ? 'page' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors',
                collapsed && 'justify-center px-2',
                isActive(item.href)
                  ? 'bg-accent text-accent-foreground font-medium'
                  : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
              )}
            >
              <item.icon className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
              {!collapsed && mounted && !!item.badge && item.badge > 0 && (
                <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">
                  {item.badge}
                </span>
              )}
            </Link>
          ))}
        </nav>
        <div className="border-t p-2">
          <button
            onClick={toggleSidebar}
            aria-label="Toggle sidebar"
            className="flex w-full items-center justify-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent/50 hover:text-foreground"
          >
            {collapsed ? <PanelLeft className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            {!collapsed && <span>Collapse</span>}
          </button>
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur">
          <div className="flex items-center gap-2 md:hidden">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Sparkles className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold">{t.appName}</span>
          </div>
          <div className="flex-1" />
          {!online && (
            <span className="flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-500">
              <WifiOff className="h-3.5 w-3.5" />
              Offline
            </span>
          )}
          <Tooltip label="Ctrl+K">
            <button
              onClick={() => setCommandPaletteOpen(true)}
              aria-label="Open command palette"
              className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Command className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Ctrl+K</span>
            </button>
          </Tooltip>
          <button
            onClick={() => {
              // Resolved at click time from the live class — deterministic.
              const isDark = document.documentElement.classList.contains('dark');
              setTheme(isDark ? 'light' : 'dark');
            }}
            aria-label="Toggle theme"
            className="rounded-md p-2 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            {/* Deterministic across SSR/hydration: CSS drives visibility from
                the html.dark class that next-themes sets pre-hydration. Both
                icons render identically on server and client. */}
            <Sun className="h-4 w-4 dark:hidden" />
            <Moon className="hidden h-4 w-4 dark:block" />
          </button>
        </header>

        <main className="flex-1 p-4 pb-24 md:p-6 md:pb-6">{children}</main>
      </div>

      {/* Mobile bottom navigation */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-around border-t bg-card/95 backdrop-blur md:hidden rtl:flex-row-reverse"
        aria-label="Mobile navigation"
      >
        {navItems.slice(0, 5).map((item) => (
          <Link
            key={item.href}
            href={item.href}
            aria-current={isActive(item.href) ? 'page' : undefined}
            className={cn(
              'flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[10px]',
              isActive(item.href) ? 'text-primary' : 'text-muted-foreground',
            )}
          >
            <item.icon className="h-5 w-5" />
            <span className="max-w-full truncate px-1">{item.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}