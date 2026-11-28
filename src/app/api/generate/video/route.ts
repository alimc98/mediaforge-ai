import { createVideoJob } from '@/lib/server/service';
import { videoGenerationSchema } from '@/lib/validation/schemas';
import { jsonOk, parseBody, withApiHandler } from '@/lib/server/api-helpers';

export const dynamic = 'force-dynamic';

/**
 * POST /api/generate/video
 * Creates an async video job. Returns the job record immediately;
 * the client polls GET /api/video/[id].
 */
export async function POST(request: Request) {
  return withApiHandler(async () => {
    const input = await parseBody(request, videoGenerationSchema);
    const job = await createVideoJob(input);
    return jsonOk({ job }, 202);
  });
}