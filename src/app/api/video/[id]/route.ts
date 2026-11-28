import { NextRequest } from 'next/server';
import { pollVideoJob, retryVideoJob, cancelVideoJob, reapStaleJobs } from '@/lib/server/service';
import { jobRepo } from '@/lib/server/db';
import { jsonOk, withApiHandler } from '@/lib/server/api-helpers';
import { AppError } from '@/lib/server/errors';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/video/[id] — poll job status (drives the UI progress state).
 */
export async function GET(_request: NextRequest, { params }: Params) {
  return withApiHandler(async () => {
    const { id } = await params;
    reapStaleJobs();
    const job = await pollVideoJob(id);
    return jsonOk({ job });
  });
}

/**
 * POST /api/video/[id] — actions: { action: 'retry' | 'cancel' }
 */
export async function POST(request: NextRequest, { params }: Params) {
  return withApiHandler(async () => {
    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as { action?: string };
    if (body.action === 'retry') {
      const job = await retryVideoJob(id);
      return jsonOk({ job });
    }
    if (body.action === 'cancel') {
      const job = cancelVideoJob(id);
      return jsonOk({ job });
    }
    throw new AppError('invalid_input', 'Unknown action', 400, 'Unsupported job action.');
  });
}

/**
 * DELETE /api/video/[id] — remove the job record from the queue.
 */
export async function DELETE(_request: NextRequest, { params }: Params) {
  return withApiHandler(async () => {
    const { id } = await params;
    const job = jobRepo.get(id);
    if (!job) throw new AppError('not_found', 'Job not found', 404);
    jobRepo.delete(id);
    return jsonOk({ ok: true });
  });
}