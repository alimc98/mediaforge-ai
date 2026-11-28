import { jobRepo } from '@/lib/server/db';
import { reapStaleJobs } from '@/lib/server/service';
import { jsonOk, withApiHandler } from '@/lib/server/api-helpers';

export const dynamic = 'force-dynamic';

/**
 * GET /api/jobs — list all generation jobs (queue page + badge counts).
 * Stale jobs (JOB_STALE_MINUTES, default 120) are marked expired here so
 * the queue self-heals.
 */
export async function GET() {
  return withApiHandler(async () => {
    reapStaleJobs();
    return jsonOk({ jobs: jobRepo.list() });
  });
}
