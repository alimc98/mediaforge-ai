'use client';

/**
 * History — every generation recorded with status, settings, and actions.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History as HistoryIcon, RefreshCw, Copy, Trash2 } from 'lucide-react';
import { formatCost, formatDate, formatDuration } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import { toast } from '@/stores/toast-store';
import { Badge, Button, EmptyState, Skeleton } from '@/components/ui/primitives';
import type { Generation } from '@/lib/types';

export default function HistoryPage() {
  const { t } = useI18n();
  const router = useRouter();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({ queryKey: ['history'], queryFn: () => api.getHistory() });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteGeneration(id),
    onSuccess: () => {
      toast.success(t.toasts.deleted);
      void queryClient.invalidateQueries({ queryKey: ['history'] });
    },
  });

  const clearMutation = useMutation({
    mutationFn: () => api.clearHistory(),
    onSuccess: () => {
      toast.success(t.toasts.deleted);
      void queryClient.invalidateQueries({ queryKey: ['history'] });
    },
  });

  const generations = data?.generations ?? [];

  const regenerate = (g: Generation) => {
    const params = new URLSearchParams({
      type: g.type,
      model: g.model,
      prompt: g.prompt,
    });
    router.push(`/create?${params.toString()}`);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">{t.history.title}</h1>
        {generations.length > 0 && (
          <Button size="sm" variant="outline" loading={clearMutation.isPending} onClick={() => clearMutation.mutate()}>
            <Trash2 className="h-3.5 w-3.5" />
            {t.history.clearAll}
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      ) : generations.length === 0 ? (
        <EmptyState
          icon={<HistoryIcon className="h-8 w-8" />}
          title={t.history.empty}
          hint={t.history.emptyHint}
          action={<Button onClick={() => router.push('/create')}>{t.dashboard.startCreating}</Button>}
        />
      ) : (
        <ul className="space-y-2">
          {generations.map((g) => (
            <li key={g.id} className="rounded-lg border bg-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={
                    g.status === 'completed' ? 'success' : g.status === 'failed' ? 'destructive' : 'secondary'
                  }
                >
                  {g.status}
                </Badge>
                <Badge variant="outline">{g.type}</Badge>
                <span className="text-xs text-muted-foreground">{g.model}</span>
                <span className="ml-auto text-xs text-muted-foreground">{formatDate(g.createdAt)}</span>
              </div>
              <p className="mt-2 line-clamp-2 text-sm">{g.prompt}</p>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                {g.durationMs !== undefined && (
                  <span>
                    {t.history.duration}: {formatDuration(g.durationMs)}
                  </span>
                )}
                {g.costEstimate !== undefined && (
                  <span>
                    {t.common.estimated}: {formatCost(g.costEstimate)}
                  </span>
                )}
                {g.error && <span className="text-destructive">{g.error.userMessage}</span>}
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Button size="sm" variant="secondary" onClick={() => regenerate(g)}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  {t.common.regenerate}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void navigator.clipboard.writeText(g.prompt);
                    toast.success(t.toasts.promptCopied);
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  {t.history.copyPrompt}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => router.push('/gallery')}>
                  {t.common.open}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  onClick={() => deleteMutation.mutate(g.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t.common.delete}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}