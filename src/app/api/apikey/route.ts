import { credentialStore } from '@/lib/server/credentials';
import { settingsRepo } from '@/lib/server/db';
import { validateApiKey } from '@/lib/server/service';
import { apiKeySetSchema } from '@/lib/validation/schemas';
import { jsonOk, parseBody, withApiHandler } from '@/lib/server/api-helpers';
import { isMockMode } from '@/lib/server/paths';
import { logger } from '@/lib/server/logger';
import { getProviderDefinition } from '@/lib/server/provider-registry';
import { AppError } from '@/lib/server/errors';

export const dynamic = 'force-dynamic';

function validateProviderId(id: string): string {
  if (!getProviderDefinition(id)) {
    throw new AppError(
      'provider_unavailable',
      `Unknown provider ${id}`,
      400,
      'The requested API provider is unavailable. Choose another provider in Settings → API.',
      false,
    );
  }
  return id;
}

/** Resolves and validates a provider ID from query/default settings for every key method. */
function requestedProviderId(request: Request): string {
  const fromQuery = new URL(request.url).searchParams.get('providerId');
  return validateProviderId(fromQuery ?? settingsRepo.get().activeProviderId);
}

/**
 * GET /api/apikey — status only (never the key itself).
 */
export async function GET(request: Request) {
  return withApiHandler(async () => {
    const id = requestedProviderId(request);
    if (isMockMode())
      return jsonOk({ state: { status: 'configured', hint: 'mock' }, mockMode: true });
    return jsonOk({ state: credentialStore.getState(id), mockMode: false });
  });
}

/**
 * POST /api/apikey — store a new key (encrypted at rest).
 * Body: { apiKey, providerId? }
 */
export async function POST(request: Request) {
  return withApiHandler(async () => {
    const { apiKey, providerId } = await parseBody(request, apiKeySetSchema);
    const id = validateProviderId(providerId ?? settingsRepo.get().activeProviderId);
    credentialStore.setApiKey(id, apiKey);
    logger.info('apikey.set', { providerId: id });
    return jsonOk({ state: credentialStore.getState(id) }, 201);
  });
}

/**
 * PUT /api/apikey — validate the currently stored key for the requested provider.
 */
export async function PUT(request: Request) {
  return withApiHandler(async () => {
    const id = requestedProviderId(request);
    const result = await validateApiKey(id);
    return jsonOk(result);
  });
}

/**
 * DELETE /api/apikey — remove the stored key for the requested provider.
 */
export async function DELETE(request: Request) {
  return withApiHandler(async () => {
    const id = requestedProviderId(request);
    credentialStore.removeApiKey(id);
    logger.info('apikey.removed', { providerId: id });
    return jsonOk({ state: credentialStore.getState(id) });
  });
}
