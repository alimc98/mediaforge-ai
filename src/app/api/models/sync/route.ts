import { syncModels, getLastSync } from '@/lib/server/service';
import { jsonOk, withApiHandler } from '@/lib/server/api-helpers';

export const dynamic = 'force-dynamic';

/**
 * POST /api/models/sync — manual "Update Models": force-refresh all catalogs
 * (new models, removed models, updated capabilities, parameters, pricing)
 * and return the sync summary. Model sync is independent of application
 * updates — no rebuild is needed when OpenRouter changes its catalog.
 */
export async function POST() {
  return withApiHandler(async () => {
    const meta = await syncModels('manual');
    return jsonOk({ sync: meta, previous: getLastSync() });
  });
}

/** GET /api/models/sync — last sync metadata. */
export async function GET() {
  return withApiHandler(async () => {
    return jsonOk({ sync: getLastSync() });
  });
}
