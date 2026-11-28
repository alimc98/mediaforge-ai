import { NextRequest } from 'next/server';
import { generationRepo, promptHistoryRepo } from '@/lib/server/db';
import { jsonOk, withApiHandler } from '@/lib/server/api-helpers';
import { AppError } from '@/lib/server/errors';

export const dynamic = 'force-dynamic';

/**
 * GET /api/history — generation history + prompt history.
 */
export async function GET(request: NextRequest) {
  return withApiHandler(async () => {
    const kind = request.nextUrl.searchParams.get('kind');
    if (kind === 'prompts') {
      return jsonOk({ prompts: promptHistoryRepo.list() });
    }
    return jsonOk({ generations: generationRepo.list() });
  });
}

/**
 * DELETE /api/history?id=... | ?all=1 | ?prompts=1
 */
export async function DELETE(request: NextRequest) {
  return withApiHandler(async () => {
    const sp = request.nextUrl.searchParams;
    if (sp.get('all') === '1') {
      generationRepo.clear();
      return jsonOk({ ok: true });
    }
    if (sp.get('prompts') === '1') {
      promptHistoryRepo.clear();
      return jsonOk({ ok: true });
    }
    const id = sp.get('id');
    if (!id) throw new AppError('invalid_input', 'Missing id', 400);
    generationRepo.delete(id);
    return jsonOk({ ok: true });
  });
}