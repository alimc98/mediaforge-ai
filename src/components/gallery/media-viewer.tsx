'use client';

/**
 * Full-screen media viewer: zoom/pan for images, playback controls for
 * videos, metadata panel, and all media actions.
 */
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  X,
  Download,
  Star,
  Trash2,
  RefreshCw,
  Copy,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Play,
  Pause,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { cn, formatCost, formatDate } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import { useUiStore } from '@/stores/ui-store';
import { toast } from '@/stores/toast-store';
import { Badge, Button } from '@/components/ui/primitives';
import type { MediaAsset } from '@/lib/types';

export function MediaViewer() {
  const asset = useUiStore((s) => s.viewerAsset);
  const closeViewer = useUiStore((s) => s.closeViewer);
  const { t } = useI18n();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!asset) return;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setPlaying(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeViewer();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [asset, closeViewer]);

  const favoriteMutation = useMutation({
    mutationFn: () => api.patchMedia(asset!.id, { favorite: !asset!.favorite }),
    onSuccess: (data) => {
      useUiStore.setState({ viewerAsset: data.media });
      toast.success(data.media.favorite ? t.toasts.favorited : t.toasts.unfavorited);
      void queryClient.invalidateQueries({ queryKey: ['media'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteMedia(asset!.id),
    onSuccess: () => {
      toast.success(t.toasts.deleted);
      void queryClient.invalidateQueries({ queryKey: ['media'] });
      closeViewer();
    },
  });

  if (!asset) return null;

  const isVideo = asset.kind === 'video';

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
      setPlaying(true);
    } else {
      v.pause();
      setPlaying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[65] flex flex-col bg-black/90 backdrop-blur-sm">
      {/* Top bar */}
      <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5">
        <p className="min-w-0 flex-1 truncate text-sm text-white/90">{asset.prompt}</p>
        <div className="flex items-center gap-1">
          <ViewerAction label={t.common.favorite} onClick={() => favoriteMutation.mutate()}>
            <Star className={cn('h-4 w-4', asset.favorite && 'fill-amber-400 text-amber-400')} />
          </ViewerAction>
          <ViewerAction
            label={t.common.download}
            onClick={() => window.open(`${asset.url}?download=1`, '_blank')}
          >
            <Download className="h-4 w-4" />
          </ViewerAction>
          <ViewerAction
            label={t.common.regenerate}
            onClick={() => {
              const params = new URLSearchParams({
                type: isVideo ? 'text-to-video' : 'text-to-image',
                model: asset.model,
                prompt: asset.prompt,
              });
              router.push(`/create?${params.toString()}`);
              closeViewer();
            }}
          >
            <RefreshCw className="h-4 w-4" />
          </ViewerAction>
          <ViewerAction
            label={t.common.copy}
            onClick={() => {
              void navigator.clipboard.writeText(asset.prompt);
              toast.success(t.toasts.promptCopied);
            }}
          >
            <Copy className="h-4 w-4" />
          </ViewerAction>
          <ViewerAction label={t.common.delete} onClick={() => deleteMutation.mutate()}>
            <Trash2 className="h-4 w-4" />
          </ViewerAction>
          <ViewerAction label={t.common.close} onClick={closeViewer}>
            <X className="h-4 w-4" />
          </ViewerAction>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Media area */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4">
          {isVideo ? (
            <div className="flex max-h-full flex-col items-center gap-3">
              {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
              <video
                ref={videoRef}
                src={asset.url}
                controls={false}
                muted={muted}
                className="max-h-[70vh] max-w-full rounded-lg"
                onEnded={() => setPlaying(false)}
              />
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={togglePlay}>
                  {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  {playing ? t.gallery.viewer.pause : t.gallery.viewer.play}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setMuted(!muted)}>
                  {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => videoRef.current?.requestFullscreen?.()}
                >
                  <Maximize2 className="h-4 w-4" />
                  {t.gallery.viewer.fullscreen}
                </Button>
              </div>
            </div>
          ) : (
            <div
              className="flex h-full w-full cursor-grab items-center justify-center overflow-hidden active:cursor-grabbing"
              onWheel={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  setZoom((z) => Math.min(4, Math.max(0.25, z - e.deltaY * 0.002)));
                }
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={asset.url}
                alt={asset.prompt.slice(0, 80)}
                draggable={false}
                style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
                className="max-h-full max-w-full select-none object-contain transition-transform"
                onDragStart={(e) => {
                  const startX = e.clientX - pan.x;
                  const startY = e.clientY - pan.y;
                  const move = (ev: MouseEvent) => setPan({ x: ev.clientX - startX, y: ev.clientY - startY });
                  const up = () => {
                    window.removeEventListener('mousemove', move);
                    window.removeEventListener('mouseup', up);
                  };
                  window.addEventListener('mousemove', move);
                  window.addEventListener('mouseup', up);
                }}
              />
            </div>
          )}

          {/* Zoom controls (images only) */}
          {!isVideo && (
            <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/20 bg-black/60 px-2 py-1 backdrop-blur">
              <ViewerAction label={t.gallery.viewer.zoomOut} onClick={() => setZoom((z) => Math.max(0.25, z - 0.25))}>
                <ZoomOut className="h-4 w-4" />
              </ViewerAction>
              <span className="min-w-12 text-center text-xs text-white/80">{Math.round(zoom * 100)}%</span>
              <ViewerAction label={t.gallery.viewer.zoomIn} onClick={() => setZoom((z) => Math.min(4, z + 0.25))}>
                <ZoomIn className="h-4 w-4" />
              </ViewerAction>
              <ViewerAction
                label={t.gallery.viewer.fit}
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
              >
                <Maximize2 className="h-4 w-4" />
              </ViewerAction>
            </div>
          )}
        </div>

        {/* Metadata panel */}
        <aside className="w-full shrink-0 overflow-y-auto border-t border-white/10 bg-black/40 p-4 text-sm text-white/90 lg:w-80 lg:border-l lg:border-t-0 scrollbar-thin">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-white/60">
            {t.gallery.viewer.details}
          </h3>
          <dl className="space-y-2.5 text-xs">
            <MetaRow label={t.common.model} value={asset.model} />
            <MetaRow label={t.common.date} value={formatDate(asset.createdAt)} />
            {asset.width && <MetaRow label="Size" value={`${asset.width}×${asset.height}`} />}
            {asset.aspectRatio && <MetaRow label={t.common.aspectRatio} value={asset.aspectRatio} />}
            {asset.resolution && <MetaRow label={t.common.resolution} value={asset.resolution} />}
            {asset.duration && <MetaRow label={t.common.duration} value={`${asset.duration}s`} />}
            {asset.seed !== undefined && <MetaRow label={t.common.seed} value={String(asset.seed)} />}
            {asset.costEstimate !== undefined && (
              <MetaRow label={`${t.common.estimated} cost`} value={formatCost(asset.costEstimate)} />
            )}
          </dl>
          <h3 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-white/60">
            {t.common.prompt}
          </h3>
          <p className="whitespace-pre-wrap rounded-md bg-white/5 p-2.5 text-xs">{asset.prompt}</p>
          {asset.negativePrompt && (
            <>
              <h3 className="mb-2 mt-3 text-xs font-semibold uppercase tracking-wide text-white/60">
                {t.common.negativePrompt}
              </h3>
              <p className="whitespace-pre-wrap rounded-md bg-white/5 p-2.5 text-xs">{asset.negativePrompt}</p>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

function ViewerAction({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className="rounded-md p-2 text-white/80 hover:bg-white/10 hover:text-white"
    >
      {children}
    </button>
  );
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-white/50">{label}</dt>
      <dd className="min-w-0 break-all text-right">{value}</dd>
    </div>
  );
}