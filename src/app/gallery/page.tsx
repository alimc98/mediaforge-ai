'use client';

/**
 * Gallery — filterable, searchable media library with grid/list views.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, LayoutGrid, List, Images } from 'lucide-react';
import { cn, debounce } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import { Button, EmptyState, Input, Skeleton } from '@/components/ui/primitives';
import { MediaGrid } from '@/components/gallery/media-grid';
import { MediaViewer } from '@/components/gallery/media-viewer';
import { useRouter } from 'next/navigation';

type Filter = 'all' | 'images' | 'videos' | 'favorites';
type Sort = 'newest' | 'oldest' | 'name' | 'model';

export default function GalleryPage() {
  const { t } = useI18n();
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('newest');
  const [search, setSearch] = useState('');
  // Debounced search — avoids re-querying on every keystroke.
  const [searchInput, setSearchInput] = useState('');
  const applySearch = useMemo(() => debounce(setSearch, 300), []);
  const [view, setView] = useState<'grid' | 'list'>('grid');

  const { data, isLoading } = useQuery({
    queryKey: ['media', filter, search],
    queryFn: () => api.getMedia({ filter, search }),
  });

  const items = useMemo(() => {
    const list = [...(data?.media ?? [])];
    switch (sort) {
      case 'oldest':
        return list.reverse();
      case 'name':
        return list.sort((a, b) => a.prompt.localeCompare(b.prompt));
      case 'model':
        return list.sort((a, b) => a.model.localeCompare(b.model));
      default:
        return list;
    }
  }, [data, sort]);

  const filters: Array<{ id: Filter; label: string }> = [
    { id: 'all', label: t.common.all },
    { id: 'images', label: t.common.images },
    { id: 'videos', label: t.common.videos },
    { id: 'favorites', label: t.gallery.filterFavorites },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">{t.gallery.title}</h1>
        <div className="flex items-center gap-1.5">
          <Button
            size="icon"
            variant={view === 'grid' ? 'secondary' : 'ghost'}
            onClick={() => setView('grid')}
            aria-label={t.gallery.grid}
          >
            <LayoutGrid className="h-4 w-4" />
          </Button>
          <Button
            size="icon"
            variant={view === 'list' ? 'secondary' : 'ghost'}
            onClick={() => setView('list')}
            aria-label={t.gallery.list}
          >
            <List className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              applySearch(e.target.value);
            }}
            placeholder={t.gallery.searchPlaceholder}
            className="pl-9"
            aria-label={t.gallery.searchPlaceholder}
          />
        </div>
        <div className="flex gap-1">
          {filters.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                'rounded-md border px-3 py-1.5 text-xs transition-colors',
                filter === f.id ? 'border-primary/60 bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-accent/40',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as Sort)}
          aria-label="Sort"
          className="h-9 rounded-md border border-input bg-card px-2 text-xs"
        >
          <option value="newest">{t.common.newest}</option>
          <option value="oldest">{t.common.oldest}</option>
          <option value="name">{t.common.name}</option>
          <option value="model">{t.common.model}</option>
        </select>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <Skeleton key={i} className="aspect-square" />
          ))}
        </div>
      ) : (
        <MediaGrid
          items={items}
          view={view}
          emptyState={
            <EmptyState
              icon={<Images className="h-8 w-8" />}
              title={t.gallery.empty}
              hint={t.gallery.emptyHint}
              action={<Button onClick={() => router.push('/create')}>{t.dashboard.startCreating}</Button>}
            />
          }
        />
      )}

      <MediaViewer />
    </div>
  );
}