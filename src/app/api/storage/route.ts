import { credentialStore } from '@/lib/server/credentials';
import { jsonOk, parseBody, withApiHandler } from '@/lib/server/api-helpers';
import { arvanStorageSchema } from '@/lib/validation/schemas';
import {
  ARVAN_ACCESS_SLOT,
  ARVAN_SECRET_SLOT,
  readArvanStorageSettings,
  saveArvanStorageSettings,
} from '@/lib/server/storage-settings';
import { deriveRegion } from '@/lib/server/object-storage';

export const dynamic = 'force-dynamic';

function statusFor(saved: ReturnType<typeof readArvanStorageSettings>) {
  const accessKey = credentialStore.getState(ARVAN_ACCESS_SLOT);
  const secretKey = credentialStore.getState(ARVAN_SECRET_SLOT);
  return {
    endpoint: saved?.endpoint ?? '',
    bucket: saved?.bucket ?? '',
    region: saved?.region ?? '',
    accessKeyHint: accessKey.status === 'configured' ? accessKey.hint : null,
    secretKeyHint: secretKey.status === 'configured' ? secretKey.hint : null,
    configured:
      Boolean(saved?.endpoint && saved?.bucket) &&
      accessKey.status === 'configured' &&
      secretKey.status === 'configured',
  };
}

/**
 * GET /api/storage — non-secret storage settings and masked key hints only.
 */
export async function GET() {
  return withApiHandler(async () => {
    return jsonOk({ storage: statusFor(readArvanStorageSettings()) });
  });
}

/**
 * PUT /api/storage — save Arvan storage settings. Secret fields are stored
 * encrypted and are never returned; an omitted secret keeps its stored value.
 */
export async function PUT(request: Request) {
  return withApiHandler(async () => {
    const input = await parseBody(request, arvanStorageSchema);
    const region = input.region?.trim() || deriveRegion(input.endpoint) || '';
    saveArvanStorageSettings({
      endpoint: input.endpoint,
      bucket: input.bucket,
      region,
      accessKey: input.accessKey,
      secretKey: input.secretKey,
    });
    return jsonOk({ storage: statusFor(readArvanStorageSettings()) });
  });
}
