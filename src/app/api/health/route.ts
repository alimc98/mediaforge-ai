import { jsonOk, withApiHandler } from '@/lib/server/api-helpers';
import { isMockMode } from '@/lib/server/paths';
import { settingsRepo } from '@/lib/server/db';
import { credentialStore } from '@/lib/server/credentials';
import { getProviderDefinition } from '@/lib/server/provider-registry';

export const dynamic = 'force-dynamic';

/** GET /api/health — lightweight status probe for the active provider. */
export async function GET() {
  return withApiHandler(async () => {
    const activeProviderId = settingsRepo.get().activeProviderId;
    const mockMode = isMockMode();
    const apiKeyConfigured = mockMode
      ? true
      : !getProviderDefinition(activeProviderId)
        ? false
        : credentialStore.getState(activeProviderId).status === 'configured';

    return jsonOk({
      ok: true,
      app: 'MediaForge AI',
      mockMode,
      providerId: activeProviderId,
      apiKeyConfigured,
      time: new Date().toISOString(),
    });
  });
}
