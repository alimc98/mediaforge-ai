'use client';

/**
 * Command palette (Ctrl/Cmd+K): navigation + actions + theme toggle.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import {
  Search,
  Image as ImageIcon,
  Video,
  Images,
  History,
  Settings,
  Library,
  SunMoon,
  LayoutDashboard,
  Star,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { useUiStore } from '@/stores/ui-store';

interface Command {
  id: string;
  label: string;
  icon: React.ReactNode;
  run: () => void;
  keywords?: string;
}

export function CommandPalette() {
  const open = useUiStore((s) => s.commandPaletteOpen);
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const { t } = useI18n();
  const router = useRouter();
  const { setTheme, resolvedTheme } = useTheme();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const commands = useMemo<Command[]>(
    () => [
      {
        id: 'generate-image',
        label: t.commandPalette.generateImage,
        icon: <ImageIcon className="h-4 w-4" />,
        run: () => router.push('/create?type=text-to-image'),
      },
      {
        id: 'generate-video',
        label: t.commandPalette.generateVideo,
        icon: <Video className="h-4 w-4" />,
        run: () => router.push('/create?type=text-to-video'),
      },
      {
        id: 'open-gallery',
        label: t.commandPalette.openGallery,
        icon: <Images className="h-4 w-4" />,
        run: () => router.push('/gallery'),
      },
      {
        id: 'open-history',
        label: t.commandPalette.openHistory,
        icon: <History className="h-4 w-4" />,
        run: () => router.push('/history'),
      },
      {
        id: 'open-favorites',
        label: t.nav.favorites,
        icon: <Star className="h-4 w-4" />,
        run: () => router.push('/favorites'),
      },
      {
        id: 'open-settings',
        label: t.commandPalette.openSettings,
        icon: <Settings className="h-4 w-4" />,
        run: () => router.push('/settings'),
      },
      {
        id: 'open-prompts',
        label: t.commandPalette.openPromptLibrary,
        icon: <Library className="h-4 w-4" />,
        run: () => router.push('/prompts'),
      },
      {
        id: 'open-dashboard',
        label: t.nav.dashboard,
        icon: <LayoutDashboard className="h-4 w-4" />,
        run: () => router.push('/'),
      },
      {
        id: 'toggle-theme',
        label: t.commandPalette.toggleTheme,
        icon: <SunMoon className="h-4 w-4" />,
        run: () => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark'),
      },
    ],
    [t, router, setTheme, resolvedTheme],
  );

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    if (!q) return commands;
    return commands.filter(
      (c) => c.label.toLowerCase().includes(q) || (c.keywords ?? '').includes(q) || c.id.includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => Math.min(i + 1, filtered.length - 1));
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => Math.max(i - 1, 0));
      }
      if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        filtered[activeIndex].run();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, filtered, activeIndex, setOpen]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center pt-[15vh]">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setOpen(false)} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="relative z-10 w-full max-w-md overflow-hidden rounded-lg border bg-popover shadow-2xl animate-fade-in"
      >
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder={t.commandPalette.placeholder}
            aria-label={t.commandPalette.placeholder}
            className="h-11 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <ul className="max-h-72 overflow-auto p-1 scrollbar-thin" role="listbox">
          {filtered.length === 0 && (
            <li className="px-3 py-6 text-center text-xs text-muted-foreground">{t.commandPalette.noResults}</li>
          )}
          {filtered.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === activeIndex}>
              <button
                onClick={() => {
                  c.run();
                  setOpen(false);
                }}
                onMouseEnter={() => setActiveIndex(i)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm',
                  i === activeIndex ? 'bg-accent text-accent-foreground' : 'text-foreground',
                )}
              >
                {c.icon}
                {c.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}