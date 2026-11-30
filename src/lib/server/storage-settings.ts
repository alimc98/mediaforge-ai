import { credentialStore } from '@/lib/server/credentials';
import { settingsRepo } from '@/lib/server/db';
import { resolveObjectStorageConfig, type ObjectStorageConfig } from '@/lib/server/object-storage';

export const ARVAN_ACCESS_SLOT = 'arvan-access';
export const ARVAN_SECRET_SLOT = 'arvan-secret';

export interface ArvanStorageSettings {
  endpoint: string;
  region: string;
  bucket: string;
}

export function readArvanStorageSettings(): ArvanStorageSettings | undefined {
  return settingsRepo.get().arvanStorage;
}

export function saveArvanStorageSettings(input: {
  endpoint: string;
  bucket: string;
  region?: string;
  accessKey?: string;
  secretKey?: string;
}): ArvanStorageSettings {
  const { endpoint, bucket, region, accessKey, secretKey } = input;
  if (accessKey?.trim()) credentialStore.setApiKey(ARVAN_ACCESS_SLOT, accessKey);
  if (secretKey?.trim()) credentialStore.setApiKey(ARVAN_SECRET_SLOT, secretKey);
  const stored: ArvanStorageSettings = {
    endpoint: endpoint.trim(),
    bucket: bucket.trim(),
    region: region?.trim() ?? '',
  };
  settingsRepo.update({ arvanStorage: stored });
  return stored;
}

export function loadArvanStorageConfig(env: NodeJS.ProcessEnv = process.env): ObjectStorageConfig {
  const saved = readArvanStorageSettings();
  return resolveObjectStorageConfig(env, {
    endpoint: saved?.endpoint,
    region: saved?.region,
    bucket: saved?.bucket,
    accessKeyId: credentialStore.getApiKey(ARVAN_ACCESS_SLOT) ?? undefined,
    secretAccessKey: credentialStore.getApiKey(ARVAN_SECRET_SLOT) ?? undefined,
  });
}
