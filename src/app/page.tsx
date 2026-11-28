'use client';

/**
 * Dashboard — studio overview with stats, quick actions, recent creations.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  Sparkles,
  Image as ImageIcon,
  Video,
  ListOrdered,
  Wallet,
  ImagePlus,
  Film,
  ArrowRight,
} from 'lucide-react';
import { formatCost, formatRelative } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import { useUiStore } from '@/stores/ui-store';
import { Badge, Button, Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import type { MediaAsset } from '@/lib/types';

export default function DashboardPage() {
  const { t } = useI18n();
  const router = useRouter();
  const openViewer = useUiStore((s) => s.openViewer);

  const { data: mediaData, isLoading: mediaLoading } = useQuery({
    queryKey: ['media', 'all'],
    queryFn: () => api.getMedia({}),
  });
  const { data: historyData } = useQuery({ queryKey: ['history'], queryFn: () => api.getHistory() });
  const { data: jobsData } = useQuery({ queryKey: ['jobs'], queryFn: () => api.getJobs() });
  const { data: usageData } = useQuery({ queryKey: ['usage'], queryFn: () => api.getUsage() });

  const media: MediaAsset[] = mediaData?.media ?? [];
  const generations = historyData?.generations ?? [];
  const activeJobs = jobsData?.jobs.filter((j) => j.status === 'queued' || j.status === 'processing').length ?? 0;

  const stats = [
    { label: t.dashboard.totalGenerations, value: generations.length, icon: <Sparkles className="h-4 w-4" /> },
    { label: t.dashboard.imagesGenerated, value: media.filter((m) => m.kind === 'image').length, icon: <ImageIcon className="h-4 w-4" /> },
    { label: t.dashboard.videosGenerated, value: media.filter((m) => m.kind === 'video').length, icon: <Video className="h-4 w-4" /> },
    { label: t.dashboard.activeJobs, value: activeJobs, icon: <ListOrdered className="h-4 w-4" /> },
    {
      label: t.dashboard.estimatedSpend,
      value: usageData ? formatCost(usageData.totalEstimatedSpend) : '—',
      icon: <Wallet className="h-4 w-4" />,
    },
  ];

  const quickActions = [
    { label: t.dashboard.generateImage, icon: <ImagePlus className="h-4 w-4" />, href: '/create?type=text-to-image' },
    { label: t.dashboard.generateVideo, icon: <Film className="h-4 w-4" />, href: '/create?type=text-to-video' },
    { label: t.dashboard.imageToImage, icon: <ImageIcon className="h-4 w-4" />, href: '/create?type=image-to-image' },
    { label: t.dashboard.imageToVideo, icon: <Sparkles className="h-4 w-4" />, href: '/create?type=image-to-video' },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">{t.dashboard.title}</h1>
        <p className="text-sm text-muted-foreground">{t.dashboard.subtitle}</p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map((s) => (
          <Card key={s.label} className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground">
              {s.icon}
              <span className="truncate text-xs">{s.label}</span>
            </div>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{s.value}</p>
          </Card>
        ))}
      </div>

      {/* Quick actions */}
      <section>
        <h2 className="mb-3 text-sm font-semibold">{t.dashboard.quickActions}</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {quickActions.map((a) => (
            <Link key={a.href} href={a.href}>
              <Card className="flex items-center gap-3 p-4 transition-colors hover:border-primary/50 hover:bg-accent/30">
                <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary/15 text-primary">
                  {a.icon}
                </div>
                <span className="text-sm font-medium">{a.label}</span>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      {/* Recent creations */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">{t.dashboard.recentCreations}</h2>
          <Link href="/gallery" className="flex items-center gap-1 text-xs text-primary hover:underline">
            {t.nav.gallery}
            <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
        {mediaLoading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="aspect-square" />
            ))}
          </div>
        ) : media.length === 0 ? (
          <EmptyState
            icon={<Sparkles className="h-6 w-6" />}
            title={t.dashboard.noCreations}
            hint={t.gallery.emptyHint}
            action={<Button onClick={() => router.push('/create')}>{t.dashboard.startCreating}</Button>}
          />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {media.slice(0, 6).map((m) => (
              <button
                key={m.id}
                onClick={() => openViewer(m)}
                className="group relative aspect-square overflow-hidden rounded-lg border"
              >
                {m.kind === 'image' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={m.url} alt="" loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-muted text-muted-foreground">
                    <Film className="h-6 w-6" />
                  </div>
                )}
                <span className="absolute bottom-1 right-1 rounded bg-black/60 px-1 text-[10px] text-white">
                  {formatRelative(m.createdAt)}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Recent activity */}
      <section>
        <h2 className="mb-3 text-sm font-semibold">{t.dashboard.recentActivity}</h2>
        {generations.length === 0 ? (
          <EmptyState icon={<Sparkles className="h-6 w-6" />} title={t.emptyStates.noGenerations} />
        ) : (
          <ul className="divide-y rounded-lg border">
            {generations.slice(0, 6).map((g) => (
              <li key={g.id} className="flex items-center gap-3 p-3 text-sm">
                <Badge variant={g.status === 'completed' ? 'success' : g.status === 'failed' ? 'destructive' : 'secondary'}>
                  {g.status}
                </Badge>
                <span className="min-w-0 flex-1 truncate">{g.prompt}</span>
                <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">{g.model}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{formatRelative(g.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}