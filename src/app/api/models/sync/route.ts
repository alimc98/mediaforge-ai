import { syncModels, getLastSync } from '@/lib/server/service';
import { jsonOk, resolveExpectedProvider, withApiHandler } from '@/lib/server/api-helpers';
import { settingsRepo } from '@/lib/server/db';

export const dynamic = 'force-dynamic';

/**
 * POST /api/models/sync — manual "Update Models": force-refresh all catalogs
 * (new models, removed models, updated capabilities, parameters, pricing)
 * and return the sync summary. Model sync is independent of application
 * updates — no rebuild is needed when OpenRouter changes its catalog.
 */
export async function POST(request: Request) {
  return withApiHandler(async () => {
    const activeProviderId = settingsRepo.get().activeProviderId;
    const providerId = resolveExpectedProvider(request, activeProviderId);
    const meta = await syncModels('manual', providerId);
    return jsonOk({ providerId, sync: meta, previous: getLastSync(providerId) });
  });
}

/** GET /api/models/sync — last sync metadata for the active provider. */
export async function GET(request: Request) {
  return withApiHandler(async () => {
    const activeProviderId = settingsRepo.get().activeProviderId;
    const providerId = resolveExpectedProvider(request, activeProviderId);
    return jsonOk({ providerId, sync: getLastSync(providerId) });
  });
}
