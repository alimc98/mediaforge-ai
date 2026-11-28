import { settingsRepo } from '@/lib/server/db';
import { settingsPatchSchema } from '@/lib/validation/schemas';
import { jsonOk, parseBody, withApiHandler } from '@/lib/server/api-helpers';
import { isMockMode } from '@/lib/server/paths';

export const dynamic = 'force-dynamic';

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
    const settings = settingsRepo.update(patch);
    return jsonOk({ settings });
  });
}