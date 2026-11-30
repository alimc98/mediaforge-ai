'use client';

/**
 * Searchable model selector driven by live capability metadata.
 */
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Star, Check, ChevronDown, Boxes } from 'lucide-react';
import { cn, formatCost, truncate } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import { getProviderModels } from '@/lib/client/provider-models';
import { useUiStore } from '@/stores/ui-store';
import { bananaAiVideoPerSecondToman, estimateImageCost, videoPerSecondFrom } from '@/lib/pricing';
import { Dialog } from '@/components/ui/dialog';
import { Badge, Button, Input } from '@/components/ui/primitives';
import type { ModelCapabilities } from '@/lib/types';

export function ModelSelector({
  providerId,
  value,
  onChange,
  filterType,
}: {
  providerId: string;
  value: string | undefined;
  onChange: (model: ModelCapabilities) => void;
  /** restrict to models supporting this generation type */
  filterType?: string;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const favoriteModelIds = useUiStore((s) => s.favoriteModelIds);
  const toggleFavoriteModel = useUiStore((s) => s.toggleFavoriteModel);

  const { data, isLoading } = useQuery({
    queryKey: ['models', providerId],
    queryFn: () => getProviderModels(queryClient, providerId, t.errors.title),
    enabled: Boolean(providerId),
    staleTime: 5 * 60_000,
  });

  const { data: providersData } = useQuery({
    queryKey: ['providers'],
    queryFn: () => api.getProviders(),
  });
  const ownerName =
    providersData?.providers.find((provider) => provider.id === providerId)?.name ?? providerId;

  const selected = data?.capabilities.find((m) => m.id === value);

  const filtered = useMemo(() => {
    let list = data?.capabilities ?? [];
    if (filterType) {
      list = list.filter((m) => m.supportedGenerationTypes.includes(filterType as never));
    }
    const q = search.toLowerCase().trim();
    if (q) {
      list = list.filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.id.toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q),
      );
    }
    // favorites first, then by name
    return [...list].sort((a, b) => {
      const fa = favoriteModelIds.includes(a.id) ? 0 : 1;
      const fb = favoriteModelIds.includes(b.id) ? 0 : 1;
      return fa - fb || a.name.localeCompare(b.name);
    });
  }, [data, filterType, search, favoriteModelIds]);

  return (
    <>
      <Button
        variant="outline"
        className="w-full justify-between"
        onClick={() => setOpen(true)}
        aria-label={t.create.selectModel}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Boxes className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{selected ? selected.name : t.create.selectModel}</span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
      </Button>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t.create.selectModel}
        className="max-w-xl"
      >
        <div className="relative mb-3">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.models.searchPlaceholder}
            className="pl-9"
            aria-label={t.models.searchPlaceholder}
          />
        </div>

        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-16 animate-pulse-soft rounded-md bg-muted" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{t.models.noModels}</p>
        ) : (
          <ul className="max-h-80 space-y-1.5 overflow-y-auto pr-1 scrollbar-thin">
            {filtered.map((m) => (
              <li
                key={m.id}
                className={cn(
                  'flex items-start gap-3 rounded-md border p-3 transition-colors hover:bg-accent/50',
                  m.id === value && 'border-primary/50 bg-accent/30',
                )}
              >
                {/* Select action: a real button for keyboard/screen-reader
                    accessibility. Sibling of (not parent of) the favorite
                    button — HTML forbids nested interactive elements. */}
                <button
                  type="button"
                  onClick={() => {
                    onChange(m);
                    setOpen(false);
                  }}
                  aria-pressed={m.id === value}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{m.name}</span>
                    {m.id === value && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {t.models.belongsTo.replace('{provider}', ownerName)} · {m.provider} ·{' '}
                    {m.modality ?? '—'}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {m.supportsImageGeneration && (
                      <Badge variant="default">{t.common.images}</Badge>
                    )}
                    {m.supportsVideoGeneration && (
                      <Badge variant="default">{t.common.videos}</Badge>
                    )}
                    {m.supportsImageInput && <Badge variant="outline">{t.models.imageInput}</Badge>}
                    {m.supportsNegativePrompt && (
                      <Badge variant="outline">{t.models.negativePrompt}</Badge>
                    )}
                    {m.supportsSeed && <Badge variant="outline">{t.models.seed}</Badge>}
                    {(() => {
                      if (m.isVideoModel) {
                        const bananaPerSec = bananaAiVideoPerSecondToman(m);
                        if (bananaPerSec !== undefined) {
                          return (
                            <Badge variant="secondary">
                              {formatCost(bananaPerSec, 'IRT')}/{t.common.seconds}
                            </Badge>
                          );
                        }
                        const perSec = videoPerSecondFrom(m);
                        return perSec !== undefined ? (
                          <Badge variant="secondary">
                            {formatCost(perSec)}/{t.common.seconds}
                          </Badge>
                        ) : null;
                      }
                      const est = estimateImageCost(m, { n: 1 });
                      return est.amount !== undefined ? (
                        <Badge variant="secondary">
                          ≈{formatCost(est.amount, est.currency)} {t.models.perImage}
                        </Badge>
                      ) : null;
                    })()}
                  </div>
                </button>
                {/* Favorite: independent button (sibling, not nested).
                    Keyboard-reachable via natural tab order. */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFavoriteModel(m.id);
                  }}
                  aria-label={t.models.favoriteModel}
                  aria-pressed={favoriteModelIds.includes(m.id)}
                  className="rounded p-1 text-muted-foreground hover:text-primary"
                >
                  <Star
                    className={cn(
                      'h-4 w-4',
                      favoriteModelIds.includes(m.id) && 'fill-amber-400 text-amber-400',
                    )}
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </>
  );
}

/** Compact capability summary shown under the selector — generation modes,
 *  resolution/aspect/duration values, references, audio, seed. All values
 *  come from the model's real capability metadata. */
export function ModelCapabilitySummary({ caps }: { caps: ModelCapabilities | undefined }) {
  const { t } = useI18n();
  if (!caps) return null;

  const chips: string[] = [];
  if (caps.supportedGenerationTypes.includes('text-to-image')) chips.push('Text → Image');
  if (caps.supportedGenerationTypes.includes('image-to-image')) chips.push('Image → Image');
  if (caps.supportedGenerationTypes.includes('text-to-video')) chips.push('Text → Video');
  if (caps.supportedGenerationTypes.includes('image-to-video')) chips.push('Image → Video');
  if (caps.supportedResolutions.length > 0)
    chips.push(`${t.common.resolution}: ${caps.supportedResolutions.join(', ')}`);
  if (caps.supportedSizes.length > 0)
    chips.push(`${t.common.size}: ${caps.supportedSizes.slice(0, 4).join(', ')}`);
  if (caps.supportedAspectRatios.length > 0)
    chips.push(`${t.common.aspectRatio}: ${caps.supportedAspectRatios.join(', ')}`);
  if (caps.supportedDurations.length > 0)
    chips.push(`${t.common.duration}: ${caps.supportedDurations.map((d) => `${d}s`).join(', ')}`);
  if (caps.maxReferenceImages !== undefined && caps.maxReferenceImages > 0)
    chips.push(`${t.params.inputReferences}: ≤${caps.maxReferenceImages}`);
  if (caps.supportsAudio) chips.push(t.models.audioOutput);
  if (caps.supportsSeed) chips.push(t.models.seed);
  if (caps.supportsMultipleOutputs) chips.push(`${t.common.outputs}: ≤${caps.maxOutputs}`);

  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {chips.map((c) => (
        <Badge key={c} variant="outline" className="max-w-full">
          <span className="truncate">{c}</span>
        </Badge>
      ))}
    </div>
  );
}
