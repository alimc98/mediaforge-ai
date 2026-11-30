import { listProviderDefinitions } from '@/lib/server/provider-registry';
import { settingsRepo } from '@/lib/server/db';
import { credentialStore } from '@/lib/server/credentials';
import { createCustomProvider } from '@/lib/server/custom-provider-service';
import { customProviderCreateSchema } from '@/lib/validation/schemas';
import { jsonOk, parseBody, withApiHandler } from '@/lib/server/api-helpers';
import { isMockMode } from '@/lib/server/paths';
import type { ProviderSummary } from '@/lib/providers/types';

export const dynamic = 'force-dynamic';

/** GET /api/providers — registered providers with active state and masked key state. */
export async function GET() {
  return withApiHandler(async () => {
    const activeProviderId = settingsRepo.get().activeProviderId;
    const providers = listProviderDefinitions().map<ProviderSummary>((provider) => ({
      ...provider,
      active: provider.id === activeProviderId,
      keyState: isMockMode()
        ? { status: 'configured', hint: 'mock' }
        : credentialStore.getState(provider.id),
    }));
    return jsonOk({ providers, activeProviderId, mockMode: isMockMode() });
  });
}

/** POST /api/providers — register a custom provider without activating it. */
export async function POST(request: Request) {
  return withApiHandler(async () => {
    const input = await parseBody(request, customProviderCreateSchema);
    const provider = await createCustomProvider(input);
    return jsonOk({ provider }, 201);
  });
}
