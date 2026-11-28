import { jsonOk, withApiHandler } from '@/lib/server/api-helpers';
import { isNewerVersion } from '@/lib/version';
import { logger } from '@/lib/server/logger';
import type { AppVersionInfo } from '@/lib/types';

export const dynamic = 'force-dynamic';

const CURRENT_VERSION = '1.1.0';
const UPDATE_MANIFEST_URL = process.env.APP_UPDATE_MANIFEST_URL ?? '';
const APP_REPO_URL = 'https://github.com/mediaforge-ai/mediaforge-ai/releases';

interface UpdateManifest {
  version?: string;
  notesUrl?: string;
}

/**
 * GET /api/app-version — application update check (separate system from
 * model sync). Compares the running version against a remote manifest when
 * APP_UPDATE_MANIFEST_URL is configured; otherwise reports current state.
 * Never fetches or executes code — it only reports availability; the actual
 * update flow is: web → redeploy / pull + rebuild; desktop → new installer
 * (see DEPLOYMENT.md).
 */
export async function GET() {
  return withApiHandler(async () => {
    const info: AppVersionInfo = {
      currentVersion: CURRENT_VERSION,
      updateAvailable: false,
      releaseNotesUrl: APP_REPO_URL,
      checkedAt: new Date().toISOString(),
    };

    if (!UPDATE_MANIFEST_URL) {
      return jsonOk(info);
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      const res = await fetch(UPDATE_MANIFEST_URL, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`Manifest fetch failed (${res.status})`);
      const manifest = (await res.json()) as UpdateManifest;
      const latest = manifest.version?.trim();
      if (latest) {
        info.latestVersion = latest;
        info.updateAvailable = isNewerVersion(latest, CURRENT_VERSION);
        if (manifest.notesUrl) info.releaseNotesUrl = manifest.notesUrl;
      }
    } catch (err) {
      info.error = 'Update check failed — could not reach the update server.';
      logger.warn('appversion.check_failed', { error: err instanceof Error ? err.message : 'unknown' });
    }

    return jsonOk(info);
  });
}
