import { NextRequest } from 'next/server';
import { promptRepo } from '@/lib/server/db';
import { promptTemplateSchema } from '@/lib/validation/schemas';
import { jsonOk, parseBody, withApiHandler } from '@/lib/server/api-helpers';
import { AppError } from '@/lib/server/errors';

export const dynamic = 'force-dynamic';

/**
 * GET /api/prompts — prompt library.
 */
export async function GET() {
  return withApiHandler(async () => {
    return jsonOk({ prompts: promptRepo.list() });
  });
}

/**
 * POST /api/prompts — save a prompt template.
 */
export async function POST(request: NextRequest) {
  return withApiHandler(async () => {
    const input = await parseBody(request, promptTemplateSchema);
    const prompt = promptRepo.create(input);
    return jsonOk({ prompt }, 201);
  });
}

/**
 * DELETE /api/prompts?id=...
 */
export async function DELETE(request: NextRequest) {
  return withApiHandler(async () => {
    const id = request.nextUrl.searchParams.get('id');
    if (!id) throw new AppError('invalid_input', 'Missing id', 400);
    promptRepo.delete(id);
    return jsonOk({ ok: true });
  });
}