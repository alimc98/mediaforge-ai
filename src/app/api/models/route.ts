import { NextRequest } from 'next/server';
import { autoSyncIfStale, getAllCapabilities, getLastSync } from '@/lib/server/service';
import { jsonOk, withApiHandler } from '@/lib/server/api-helpers';
import { isMockMode } from '@/lib/server/paths';

export const dynamic = 'force-dynamic';

/**
 * GET /api/models?refresh=1
 * Merged catalog: image-capable models from /api/v1/models plus video models
 * from /api/v1/videos/models, normalized to ModelCapabilities for the UI.
 */
export async function GET(request: NextRequest) {
  return withApiHandler(async () => {
    await autoSyncIfStale();
    const refresh = request.nextUrl.searchParams.get('refresh') === '1';
    const capabilities = await getAllCapabilities(refresh);
    return jsonOk({
      mockMode: isMockMode(),
      fetchedAt: new Date().toISOString(),
      lastSync: getLastSync(),
      count: capabilities.length,
      capabilities,
    });
  });
}