import { NextRequest } from 'next/server';
import { autoSyncIfStale, getAllCapabilities, getLastSync } from '@/lib/server/service';
import { jsonOk, resolveExpectedProvider, withApiHandler } from '@/lib/server/api-helpers';
import { isMockMode } from '@/lib/server/paths';
import { settingsRepo } from '@/lib/server/db';

export const dynamic = 'force-dynamic';

/**
 * GET /api/models?refresh=1
 * Merged catalog: image-capable models from /api/v1/models plus video models
 * from /api/v1/videos/models, normalized to ModelCapabilities for the UI.
 */
export async function GET(request: NextRequest) {
  return withApiHandler(async () => {
    const activeProviderId = settingsRepo.get().activeProviderId;
    const providerId = resolveExpectedProvider(request, activeProviderId);
    const refresh = new URL(request.url).searchParams.get('refresh') === '1';
    await autoSyncIfStale(providerId);
    const capabilities = await getAllCapabilities(refresh, providerId);
    return jsonOk({
      providerId,
      mockMode: isMockMode(),
      fetchedAt: new Date().toISOString(),
      lastSync: getLastSync(providerId),
      count: capabilities.length,
      capabilities,
    });
  });
}
