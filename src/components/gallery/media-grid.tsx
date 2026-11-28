'use client';

/**
 * Media grid with lazy-loaded thumbnails, favorite toggle, and viewer open.
 */
import { useState } from 'react';
import { Star, Film } from 'lucide-react';
import { cn, formatRelative } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import { useUiStore } from '@/stores/ui-store';
import { toast } from '@/stores/toast-store';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { MediaAsset } from '@/lib/types';

export function MediaGrid({
  items,
  view = 'grid',
  emptyState,
}: {
  items: MediaAsset[];
  view?: 'grid' | 'list';
  emptyState?: React.ReactNode;
}) {
  const { t } = useI18n();
  const openViewer = useUiStore((s) => s.openViewer);
  const queryClient = useQueryClient();
  const [loadedIds, setLoadedIds] = useState<Set<string>>(new Set());

  const favoriteMutation = useMutation({
    mutationFn: ({ id, favorite }: { id: string; favorite: boolean }) => api.patchMedia(id, { favorite }),
    onSuccess: (data) => {
      toast.success(data.media.favorite ? t.toasts.favorited : t.toasts.unfavorited);
      void queryClient.invalidateQueries({ queryKey: ['media'] });
    },
  });

  if (items.length === 0 && emptyState) return <>{emptyState}</>;

  if (view === 'list') {
    return (
      <ul className="divide-y rounded-lg border">
        {items.map((m) => (
          <li key={m.id}>
            <button
              onClick={() => openViewer(m)}
              className="flex w-full items-center gap-3 p-3 text-left hover:bg-accent/40"
            >
              <div className="h-12 w-12 shrink-0 overflow-hidden rounded bg-muted">
                {m.kind === 'image' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={m.url} alt="" loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                    <Film className="h-5 w-5" />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{m.prompt}</p>
                <p className="text-xs text-muted-foreground">
                  {m.model} · {formatRelative(m.createdAt)}
                </p>
              </div>
              <FavoriteButton asset={m} onToggle={(fav) => favoriteMutation.mutate({ id: m.id, favorite: fav })} />
            </button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {items.map((m) => (
        <div key={m.id} className="group relative overflow-hidden rounded-lg border bg-card">
          <button
            onClick={() => openViewer(m)}
            className="block aspect-square w-full"
            aria-label={`Open ${m.kind}: ${m.prompt.slice(0, 40)}`}
          >
            {m.kind === 'image' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={m.url}
                alt={m.prompt.slice(0, 60)}
                loading="lazy"
                decoding="async"
                onLoad={() => setLoadedIds((s) => new Set(s).add(m.id))}
                className={cn(
                  'h-full w-full object-cover transition-opacity',
                  loadedIds.has(m.id) ? 'opacity-100' : 'opacity-0',
                )}
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-muted text-muted-foreground">
                <Film className="h-8 w-8" />
                <span className="text-[11px]">{m.duration ? `${m.duration}s` : ''}</span>
              </div>
            )}
          </button>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-2 opacity-0 transition-opacity group-hover:opacity-100">
            <p className="truncate text-[11px] text-white">{m.prompt}</p>
            <p className="text-[10px] text-white/70">{formatRelative(m.createdAt)}</p>
          </div>
          <div className="absolute right-1.5 top-1.5 opacity-0 transition-opacity group-hover:opacity-100">
            <FavoriteButton asset={m} onToggle={(fav) => favoriteMutation.mutate({ id: m.id, favorite: fav })} />
          </div>
        </div>
      ))}
    </div>
  );
}

function FavoriteButton({ asset, onToggle }: { asset: MediaAsset; onToggle: (fav: boolean) => void }) {
  const { t } = useI18n();
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onToggle(!asset.favorite);
      }}
      aria-label={asset.favorite ? t.common.unfavorite : t.common.favorite}
      className="rounded-full bg-black/50 p-1.5 text-white hover:bg-black/70"
    >
      <Star className={cn('h-4 w-4', asset.favorite && 'fill-amber-400 text-amber-400')} />
    </button>
  );
}