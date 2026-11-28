import { enhancePrompt } from '@/lib/server/service';
import { enhancePromptSchema } from '@/lib/validation/schemas';
import { jsonOk, parseBody, withApiHandler } from '@/lib/server/api-helpers';

export const dynamic = 'force-dynamic';

/**
 * POST /api/prompts/enhance
 * GLM-5.3-Flash powered prompt enhancement.
 * Body: { prompt, kind, action, targetLanguage? }
 */
export async function POST(request: Request) {
  return withApiHandler(async () => {
    const input = await parseBody(request, enhancePromptSchema);
    const result = await enhancePrompt(input.prompt, input.kind, input.action, input.targetLanguage);
    return jsonOk(result);
  });
}