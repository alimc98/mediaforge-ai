'use client';

/**
 * Queue — persistent generation jobs with live status, retry/cancel/delete.
 * Survives page refreshes (jobs are stored server-side).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ListOrdered, RefreshCw, X, Trash2 } from 'lucide-react';
import { formatRelative } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import { toast } from '@/stores/toast-store';
import { Badge, Button, Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import type { JobStatus } from '@/lib/types';

const STATUS_VARIANT: Record<JobStatus, 'secondary' | 'default' | 'success' | 'destructive' | 'warning' | 'outline'> = {
  queued: 'secondary',
  processing: 'default',
  completed: 'success',
  failed: 'destructive',
  cancelled: 'warning',
  expired: 'outline',
};

export default function QueuePage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ['jobs'],
    queryFn: () => api.getJobs(),
    refetchInterval: (query) => {
      const active = query.state.data?.jobs.some((j) => j.status === 'queued' || j.status === 'processing');
      return active ? 5000 : false;
    },
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['jobs'] });
    void queryClient.invalidateQueries({ queryKey: ['media'] });
    void queryClient.invalidateQueries({ queryKey: ['history'] });
  };

  const retryMutation = useMutation({
    mutationFn: (id: string) => api.jobAction(id, 'retry'),
    onSuccess: () => {
      toast.info(t.toasts.jobRetried);
      invalidate();
    },
  });
  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.jobAction(id, 'cancel'),
    onSuccess: () => {
      toast.info(t.toasts.jobCancelled);
      invalidate();
    },
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteJob(id),
    onSuccess: () => {
      toast.success(t.toasts.deleted);
      invalidate();
    },
  });

  const jobs = data?.jobs ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <h1 className="text-lg font-semibold">{t.queue.title}</h1>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : jobs.length === 0 ? (
        <EmptyState icon={<ListOrdered className="h-8 w-8" />} title={t.queue.empty} hint={t.queue.emptyHint} />
      ) : (
        <ul className="space-y-2">
          {jobs.map((job) => (
            <li key={job.id}>
              <Card className="p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={STATUS_VARIANT[job.status]}>{job.status}</Badge>
                  <Badge variant="outline">{job.type}</Badge>
                  <span className="text-xs text-muted-foreground">{job.model}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{formatRelative(job.createdAt)}</span>
                </div>
                <p className="mt-2 line-clamp-2 text-sm">{job.prompt}</p>

                {(job.status === 'processing' || job.status === 'queued') && (
                  <div className="mt-3">
                    {job.progress !== undefined ? (
                      <div
                        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                        role="progressbar"
                        aria-valuenow={Math.round(job.progress * 100)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div
                          className="h-full rounded-full bg-primary transition-all"
                          style={{ width: `${Math.round(job.progress * 100)}%` }}
                        />
                      </div>
                    ) : (
                      <p className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="h-2 w-2 animate-pulse-soft rounded-full bg-primary" />
                        {t.queue.progressUnknown}
                      </p>
                    )}
                  </div>
                )}

                {job.error && <p className="mt-2 text-xs text-destructive">{job.error.userMessage}</p>}

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {(job.status === 'failed' || job.status === 'cancelled') && (
                    <Button size="sm" variant="secondary" loading={retryMutation.isPending} onClick={() => retryMutation.mutate(job.id)}>
                      <RefreshCw className="h-3.5 w-3.5" />
                      {t.queue.retryJob}
                    </Button>
                  )}
                  {(job.status === 'queued' || job.status === 'processing') && (
                    <Button size="sm" variant="ghost" onClick={() => cancelMutation.mutate(job.id)}>
                      <X className="h-3.5 w-3.5" />
                      {t.queue.cancelJob}
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => deleteMutation.mutate(job.id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                    {t.queue.deleteJob}
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}