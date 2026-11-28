import { usageRepo, generationRepo } from '@/lib/server/db';
import { jsonOk, withApiHandler } from '@/lib/server/api-helpers';

export const dynamic = 'force-dynamic';

/**
 * GET /api/usage — aggregated estimated spend.
 * All values are ESTIMATES derived from OpenRouter usage data, never exact
 * billing figures.
 */
export async function GET() {
  return withApiHandler(async () => {
    const records = usageRepo.list();
    const generations = generationRepo.list();

    const total = records.reduce((sum, r) => sum + (r.costEstimate ?? 0), 0);
    const imageSpend = records
      .filter((r) => r.mediaKind === 'image')
      .reduce((sum, r) => sum + (r.costEstimate ?? 0), 0);
    const videoSpend = records
      .filter((r) => r.mediaKind === 'video')
      .reduce((sum, r) => sum + (r.costEstimate ?? 0), 0);

    const byModel = new Map<string, { count: number; spend: number }>();
    for (const r of records) {
      const entry = byModel.get(r.model) ?? { count: 0, spend: 0 };
      entry.count += 1;
      entry.spend += r.costEstimate ?? 0;
      byModel.set(r.model, entry);
    }

    return jsonOk({
      isEstimate: true,
      totalEstimatedSpend: total,
      imageSpend,
      videoSpend,
      generationCount: generations.length,
      imageCount: generations.filter((g) => g.mediaKind === 'image').length,
      videoCount: generations.filter((g) => g.mediaKind === 'video').length,
      byModel: [...byModel.entries()].map(([model, v]) => ({ model, ...v })),
    });
  });
}