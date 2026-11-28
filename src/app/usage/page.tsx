'use client';

/**
 * Usage — estimated spend overview. All figures are estimates.
 */
import { useQuery } from '@tanstack/react-query';
import { BarChart3 } from 'lucide-react';
import { formatCost } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/primitives';

export default function UsagePage() {
  const { t } = useI18n();
  const { data, isLoading } = useQuery({ queryKey: ['usage'], queryFn: () => api.getUsage() });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl space-y-3">
        <Skeleton className="h-10 w-40" />
        <div className="grid gap-3 sm:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      </div>
    );
  }

  const empty = !data || data.generationCount === 0;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex items-center gap-2">
        <h1 className="text-lg font-semibold">{t.usage.title}</h1>
        <Badge variant="warning">{t.common.estimated}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">{t.usage.subtitle}</p>

      {empty ? (
        <EmptyState icon={<BarChart3 className="h-8 w-8" />} title={t.usage.empty} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-xs text-muted-foreground">{t.usage.totalSpend}</p>
              <p className="mt-1.5 text-2xl font-semibold">{formatCost(data!.totalEstimatedSpend)}</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-muted-foreground">{t.usage.imageSpend}</p>
              <p className="mt-1.5 text-2xl font-semibold">{formatCost(data!.imageSpend)}</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-muted-foreground">{t.usage.videoSpend}</p>
              <p className="mt-1.5 text-2xl font-semibold">{formatCost(data!.videoSpend)}</p>
            </Card>
          </div>

          <Card className="p-4">
            <p className="mb-3 text-xs font-semibold">{t.usage.byModel}</p>
            <ul className="divide-y">
              {data!.byModel.map((m) => (
                <li key={m.model} className="flex items-center justify-between py-2 text-sm">
                  <span className="truncate">{m.model}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {m.count}× · {formatCost(m.spend)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}