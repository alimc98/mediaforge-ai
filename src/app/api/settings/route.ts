import { settingsRepo } from '@/lib/server/db';
import { settingsPatchSchema } from '@/lib/validation/schemas';
import { jsonOk, parseBody, withApiHandler } from '@/lib/server/api-helpers';
import { isMockMode } from '@/lib/server/paths';
import { getProviderDefinition } from '@/lib/server/provider-registry';
import { AppError } from '@/lib/server/errors';
import type { ProviderPreferences } from '@/lib/types';

export const dynamic = 'force-dynamic';

/**
 * Merges per-provider preferences without erasing sibling model selections.
 * A patch containing only assistantModel must keep that provider's saved image
 * and video selections.
 */
function mergeProviderPreferences(
  current: Record<string, ProviderPreferences> | undefined,
  patch: Record<string, ProviderPreferences> | undefined,
): Record<string, ProviderPreferences> {
  const merged = { ...current };
  if (!patch) return merged;
  for (const [providerId, preferences] of Object.entries(patch)) {
    merged[providerId] = {
      ...((merged[providerId] ?? {}) as ProviderPreferences),
      ...preferences,
    };
  }
  return merged;
}

/**
 * GET /api/settings — current app settings (no secrets).
 */
export async function GET() {
  return withApiHandler(async () => {
    return jsonOk({ settings: settingsRepo.get(), mockMode: isMockMode() });
  });
}

/**
 * PATCH /api/settings — partial settings update.
 */
export async function PATCH(request: Request) {
  return withApiHandler(async () => {
    const patch = await parseBody(request, settingsPatchSchema);

    if (patch.activeProviderId !== undefined && !getProviderDefinition(patch.activeProviderId)) {
      throw new AppError(
        'invalid_provider_id',
        `Unknown provider ${patch.activeProviderId}`,
        400,
        'The selected API provider is unavailable. Choose another provider in Settings → API.',
        false,
      );
    }

    const current = settingsRepo.get();
    const providerPreferences = mergeProviderPreferences(
      current.providerPreferences,
      patch.providerPreferences,
    );
    const settings = settingsRepo.update({ ...patch, providerPreferences });
    return jsonOk({ settings });
  });
}
