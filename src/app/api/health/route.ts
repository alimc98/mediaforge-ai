import { jsonOk } from '@/lib/server/api-helpers';
import { isMockMode } from '@/lib/server/paths';
import { credentialStore } from '@/lib/server/credentials';

export const dynamic = 'force-dynamic';

/** GET /api/health — lightweight status probe. */
export async function GET() {
  return jsonOk({
    ok: true,
    app: 'MediaForge AI',
    mockMode: isMockMode(),
    apiKeyConfigured: credentialStore.getState().status === 'configured',
    time: new Date().toISOString(),
  });
}