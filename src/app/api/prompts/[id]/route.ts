import { NextRequest } from 'next/server';
import { promptRepo } from '@/lib/server/db';
import { promptTemplateSchema } from '@/lib/validation/schemas';
import { jsonOk, parseBody, withApiHandler } from '@/lib/server/api-helpers';
import { AppError } from '@/lib/server/errors';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * PATCH /api/prompts/[id] — edit a prompt template.
 */
export async function PATCH(request: NextRequest, { params }: Params) {
  return withApiHandler(async () => {
    const { id } = await params;
    const input = await parseBody(request, promptTemplateSchema);
    const updated = promptRepo.update(id, input);
    if (!updated) throw new AppError('not_found', 'Prompt not found', 404);
    return jsonOk({ prompt: updated });
  });
}