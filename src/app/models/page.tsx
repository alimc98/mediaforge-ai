'use client';

/**
 * Models — capability-driven model browser with detail dialog.
 */
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Star, Boxes, RefreshCw } from 'lucide-react';
import { cn, formatCost } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api, ClientApiError } from '@/lib/client/api';
import { getProviderModels, reconcileProviderChanged } from '@/lib/client/provider-models';
import { useUiStore } from '@/stores/ui-store';
import { toast } from '@/stores/toast-store';
import { bananaAiVideoPerSecondToman, estimateImageCost, videoPerSecondFrom } from '@/lib/pricing';
import { Badge, Button, Card, EmptyState, Input, Skeleton } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/dialog';
import type { ModelCapabilities } from '@/lib/types';

type Filter = 'all' | 'image' | 'video';

export default function ModelsPage() {
  const { t } = useI18n();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [detail, setDetail] = useState<ModelCapabilities | null>(null);
  const favoriteModelIds = useUiStore((s) => s.favoriteModelIds);
  const toggleFavoriteModel = useUiStore((s) => s.toggleFavoriteModel);

  const { data: settingsData } = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.getSettings(),
  });
  const activeProviderId = settingsData?.settings.activeProviderId;
  const { data: providersData } = useQuery({
    queryKey: ['providers'],
    queryFn: () => api.getProviders(),
  });
  const activeProviderName =
    providersData?.providers.find((provider) => provider.id === activeProviderId)?.name ??
    activeProviderId;
  const { data, isLoading } = useQuery({
    queryKey: ['models', activeProviderId],
    queryFn: () => getProviderModels(queryClient, activeProviderId!, t.errors.title),
    enabled: Boolean(activeProviderId),
    staleTime: 5 * 60_000,
  });
  const refreshMutation = useMutation({
    mutationFn: (providerId: string) => api.getModels(true, providerId),
    onSuccess: (catalog) => {
      queryClient.setQueryData(['models', catalog.providerId], catalog);
    },
    onError: (error) => {
      if (!reconcileProviderChanged(queryClient, error, t.errors.title)) {
        toast.error(
          t.errors.title,
          error instanceof ClientApiError ? error.userMessage : undefined,
        );
      }
    },
  });

  const models = useMemo(() => {
    let list = data?.capabilities ?? [];
    if (filter === 'image') list = list.filter((m) => m.supportsImageGeneration);
    if (filter === 'video') list = list.filter((m) => m.supportsVideoGeneration);
    const q = search.toLowerCase().trim();
    if (q) {
      list = list.filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.id.toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q),
      );
    }
    return [...list].sort((a, b) => {
      const fa = favoriteModelIds.includes(a.id) ? 0 : 1;
      const fb = favoriteModelIds.includes(b.id) ? 0 : 1;
      return fa - fb || a.name.localeCompare(b.name);
    });
  }, [data, filter, search, favoriteModelIds]);

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">{t.models.title}</h1>
          <p className="text-sm text-muted-foreground">{t.models.subtitle}</p>
          {activeProviderName && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t.models.providerLabel}:{' '}
              <span className="font-medium text-foreground">{activeProviderName}</span>
            </p>
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          loading={refreshMutation.isPending}
          disabled={!activeProviderId}
          onClick={() => {
            if (activeProviderId) refreshMutation.mutate(activeProviderId);
          }}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {t.models.refreshCatalog}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.models.searchPlaceholder}
            className="pl-9"
            aria-label={t.models.searchPlaceholder}
          />
        </div>
        <div className="flex gap-1">
          {(
            [
              { id: 'all', label: t.models.filterAll },
              { id: 'image', label: t.models.filterImage },
              { id: 'video', label: t.models.filterVideo },
            ] as Array<{ id: Filter; label: string }>
          ).map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                'rounded-md border px-3 py-1.5 text-xs transition-colors',
                filter === f.id
                  ? 'border-primary/60 bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:bg-accent/40',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      ) : models.length === 0 ? (
        <EmptyState
          icon={<Boxes className="h-8 w-8" />}
          title={t.models.noModels}
          hint={t.models.noModelsHint}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {models.map((m) => (
            <Card key={m.id} className="flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{m.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {t.models.belongsTo.replace('{provider}', activeProviderName ?? '')} ·{' '}
                    {m.provider}
                  </p>
                </div>
                <button
                  onClick={() => toggleFavoriteModel(m.id)}
                  aria-label={t.models.favoriteModel}
                  className="rounded p-1 text-muted-foreground hover:text-primary"
                >
                  <Star
                    className={cn(
                      'h-4 w-4',
                      favoriteModelIds.includes(m.id) && 'fill-amber-400 text-amber-400',
                    )}
                  />
                </button>
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {m.supportsImageGeneration && <Badge variant="default">{t.common.images}</Badge>}
                {m.supportsVideoGeneration && <Badge variant="default">{t.common.videos}</Badge>}
                {m.supportsImageInput && <Badge variant="outline">{t.models.imageInput}</Badge>}
                {m.supportsAudio && <Badge variant="outline">{t.models.audioOutput}</Badge>}
                {m.supportedDurations.length > 0 && (
                  <Badge variant="outline">
                    {Math.min(...m.supportedDurations)}–{Math.max(...m.supportedDurations)}
                    {t.common.seconds}
                  </Badge>
                )}
              </div>
              {(() => {
                if (m.isVideoModel) {
                  const bananaPerSec = bananaAiVideoPerSecondToman(m);
                  const perSec = videoPerSecondFrom(m);
                  if (bananaPerSec !== undefined) {
                    return (
                      <p className="mt-2 text-xs text-muted-foreground">
                        {formatCost(bananaPerSec, 'IRT')} / {t.common.seconds} (
                        {t.common.estimated.toLowerCase()})
                      </p>
                    );
                  }
                  return perSec !== undefined ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {formatCost(perSec)} / {t.common.seconds} ({t.common.estimated.toLowerCase()})
                    </p>
                  ) : null;
                }
                const est = estimateImageCost(m, { n: 1 });
                return est.amount !== undefined ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    ≈{formatCost(est.amount, est.currency)} {t.models.perImage}
                  </p>
                ) : null;
              })()}
              <div className="mt-3 flex gap-1.5">
                <Button size="sm" variant="outline" className="flex-1" onClick={() => setDetail(m)}>
                  {t.models.capabilities}
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    const type = m.supportsImageGeneration ? 'text-to-image' : 'text-to-video';
                    router.push(`/create?type=${type}&model=${encodeURIComponent(m.id)}`);
                  }}
                >
                  {t.models.select}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={!!detail}
        onClose={() => setDetail(null)}
        title={detail?.name}
        className="max-w-lg"
      >
        {detail && (
          <div className="space-y-4 text-sm">
            <p className="text-xs text-muted-foreground">{detail.id}</p>
            {detail.description && (
              <p className="line-clamp-4 text-xs text-muted-foreground">{detail.description}</p>
            )}
            <div>
              <h4 className="mb-1.5 text-xs font-semibold">{t.models.capabilities}</h4>
              <div className="flex flex-wrap gap-1">
                {detail.supportsImageGeneration && (
                  <Badge variant="default">{t.common.images}</Badge>
                )}
                {detail.supportsVideoGeneration && (
                  <Badge variant="default">{t.common.videos}</Badge>
                )}
                {detail.supportsImageInput && (
                  <Badge variant="outline">{t.models.imageInput}</Badge>
                )}
                {detail.supportsAudio && <Badge variant="outline">{t.models.audioOutput}</Badge>}
                {detail.supportsNegativePrompt && (
                  <Badge variant="outline">{t.models.negativePrompt}</Badge>
                )}
                {detail.supportsSeed && <Badge variant="outline">{t.models.seed}</Badge>}
                {detail.supportsMultipleOutputs && (
                  <Badge variant="outline">{t.models.multipleOutputs}</Badge>
                )}
              </div>
            </div>
            {detail.supportedAspectRatios.length > 0 && (
              <div>
                <h4 className="mb-1.5 text-xs font-semibold">{t.models.supportedAspectRatios}</h4>
                <div className="flex flex-wrap gap-1">
                  {detail.supportedAspectRatios.map((ar) => (
                    <Badge key={ar} variant="secondary">
                      {ar}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            {detail.supportedResolutions.length > 0 && (
              <div>
                <h4 className="mb-1.5 text-xs font-semibold">{t.models.supportedResolutions}</h4>
                <div className="flex flex-wrap gap-1">
                  {detail.supportedResolutions.map((r) => (
                    <Badge key={r} variant="secondary">
                      {r}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            {detail.supportedDurations.length > 0 && (
              <div>
                <h4 className="mb-1.5 text-xs font-semibold">{t.models.supportedDurations}</h4>
                <div className="flex flex-wrap gap-1">
                  {detail.supportedDurations.map((d) => (
                    <Badge key={d} variant="secondary">
                      {d}
                      {t.common.seconds}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            <Button
              className="w-full"
              onClick={() => {
                const type = detail.supportsImageGeneration ? 'text-to-image' : 'text-to-video';
                router.push(`/create?type=${type}&model=${encodeURIComponent(detail.id)}`);
                setDetail(null);
              }}
            >
              {t.models.select}
            </Button>
          </div>
        )}
      </Dialog>
    </div>
  );
}
