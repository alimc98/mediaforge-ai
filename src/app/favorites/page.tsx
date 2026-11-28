'use client';

/**
 * Favorites — favorite media in one place.
 */
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Star, Images } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import { Button, EmptyState, Skeleton } from '@/components/ui/primitives';
import { MediaGrid } from '@/components/gallery/media-grid';
import { MediaViewer } from '@/components/gallery/media-viewer';

export default function FavoritesPage() {
  const { t } = useI18n();
  const router = useRouter();

  const { data, isLoading } = useQuery({
    queryKey: ['media', 'favorites'],
    queryFn: () => api.getMedia({ filter: 'favorites' }),
  });

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <h1 className="text-lg font-semibold">{t.favorites.title}</h1>
      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="aspect-square" />
          ))}
        </div>
      ) : (
        <MediaGrid
          items={data?.media ?? []}
          emptyState={
            <EmptyState
              icon={<Star className="h-8 w-8" />}
              title={t.favorites.empty}
              hint={t.favorites.emptyHint}
              action={
                <Button onClick={() => router.push('/gallery')}>
                  <Images className="h-4 w-4" />
                  {t.nav.gallery}
                </Button>
              }
            />
          }
        />
      )}
      <MediaViewer />
    </div>
  );
}