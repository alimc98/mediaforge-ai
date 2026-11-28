import { credentialStore } from '@/lib/server/credentials';
import { validateApiKey } from '@/lib/server/service';
import { apiKeySetSchema } from '@/lib/validation/schemas';
import { jsonOk, parseBody, withApiHandler } from '@/lib/server/api-helpers';
import { isMockMode } from '@/lib/server/paths';
import { logger } from '@/lib/server/logger';

export const dynamic = 'force-dynamic';

/**
 * GET /api/apikey — status only (never the key itself).
 */
export async function GET() {
  return withApiHandler(async () => {
    return jsonOk({
      state: credentialStore.getState(),
      mockMode: isMockMode(),
    });
  });
}

/**
 * POST /api/apikey — store a new key (encrypted at rest).
 * Body: { apiKey }
 */
export async function POST(request: Request) {
  return withApiHandler(async () => {
    const { apiKey } = await parseBody(request, apiKeySetSchema);
    const hint = credentialStore.setApiKey(apiKey);
    logger.info('apikey.set', { hint });
    return jsonOk({ state: credentialStore.getState() }, 201);
  });
}

/**
 * PUT /api/apikey — validate the currently stored key against OpenRouter.
 */
export async function PUT() {
  return withApiHandler(async () => {
    const result = await validateApiKey();
    return jsonOk(result);
  });
}

/**
 * DELETE /api/apikey — remove the stored key.
 */
export async function DELETE() {
  return withApiHandler(async () => {
    credentialStore.removeApiKey();
    logger.info('apikey.removed');
    return jsonOk({ state: credentialStore.getState() });
  });
}