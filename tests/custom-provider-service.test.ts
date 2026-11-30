import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomProviderInput, CustomProviderRecord } from '@/lib/providers/types';
import type { GenerationJob, JobStatus } from '@/lib/types';
import {
  _resetDbCacheForTests,
  customProviderRepo,
  generationRepo,
  jobRepo,
  mediaRepo,
  providerEndpointsCacheRepo,
  providerModelCacheRepo,
  providerSyncRepo,
  promptHistoryRepo,
  settingsRepo,
  usageRepo,
} from '@/lib/server/db';
import { credentialStore } from '@/lib/server/credentials';
import { validateCustomBaseUrl } from '@/lib/server/ssrf';
import {
  createCustomProvider,
  deleteCustomProvider,
  updateCustomProvider,
} from '@/lib/server/custom-provider-service';
import { getProviderDefinition, listProviderDefinitions } from '@/lib/server/provider-registry';
import { makeCapability } from './helpers/provider-fixtures';

vi.mock('@/lib/server/ssrf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/server/ssrf')>();
  return {
    ...actual,
    validateCustomBaseUrl: vi.fn(async (raw: string) => actual.normalizeCustomBaseUrl(raw)),
  };
});

const UNKNOWN_ID = 'custom_22222222-2222-4222-8222-222222222222';
const TARGET_KEY = 'sk-task4-target-fabricated-1234';
const SIBLING_KEY = 'sk-task4-sibling-fabricated-5678';

let tempDir: string;
let dataDir: string;
let mediaDir: string;

function dbFile(): string {
  return path.join(dataDir, 'mediaforge.json');
}

function credentialsFile(): string {
  return path.join(dataDir, 'credentials.enc.json');
}

function readDb(): any {
  return JSON.parse(fs.readFileSync(dbFile(), 'utf8'));
}

function readCredentials(): any {
  return JSON.parse(fs.readFileSync(credentialsFile(), 'utf8'));
}

function storageBytes(): { db: Buffer; credentials: Buffer | null } {
  return {
    db: fs.readFileSync(dbFile()),
    credentials: fs.existsSync(credentialsFile()) ? fs.readFileSync(credentialsFile()) : null,
  };
}

function seedProvider(name: string, baseUrl = 'https://api.example.com/v1'): CustomProviderRecord {
  return customProviderRepo.create({ name, baseUrl });
}

function seedCaches(providerId: string, configVersion = 1): void {
  const capabilities = [makeCapability(`${providerId}/image`, `${providerId} image`)];
  providerModelCacheRepo.set(providerId, configVersion, {
    capabilities,
    counts: { image: 1, video: 0, chat: 0 },
  });
  providerSyncRepo.set(providerId, configVersion, {
    syncedAt: '2026-01-01T00:00:00.000Z',
    imageCount: 1,
    videoCount: 0,
    chatCount: 0,
    durationMs: 1,
    trigger: 'manual',
  });
  providerEndpointsCacheRepo.set(providerId, configVersion, `${providerId}/image`, {
    passthrough: ['quality'],
  });
}

function seedJob(providerId: string, status: JobStatus): GenerationJob {
  return jobRepo.create({
    providerId,
    type: 'text-to-video',
    mediaKind: 'video',
    model: `${providerId}/video`,
    prompt: 'Task 4 fabricated job',
    settings: {},
    status,
  });
}

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediaforge-custom-provider-service-'));
  dataDir = path.join(tempDir, 'data');
  mediaDir = path.join(tempDir, 'media');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  vi.stubEnv('DATA_DIR', dataDir);
  vi.stubEnv('MEDIAFORGE_DATA_DIR', dataDir);
  vi.stubEnv('MEDIA_STORAGE_PATH', mediaDir);
  vi.stubEnv('MEDIAFORGE_MEDIA_DIR', mediaDir);
  vi.stubEnv('MEDIAFORGE_ALLOW_LOCAL_PROVIDERS', '');
  vi.stubEnv('CREDENTIAL_SECRET', 'task4-fabricated-credential-secret');
  vi.stubEnv('OPENROUTER_API_KEY', '');
  vi.stubEnv('APX24_API_KEY', '');
  vi.stubEnv('MOCK_AI', '');
  _resetDbCacheForTests();
  vi.clearAllMocks();
});

afterEach(() => {
  _resetDbCacheForTests();
  vi.unstubAllEnvs();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('custom provider lifecycle service', () => {
  it.each(['openrouter', 'apx24'])(
    'rejects built-in %s updates and deletion without mutating storage',
    async (providerId) => {
      settingsRepo.update({ activeProviderId: providerId });
      credentialStore.setApiKey(providerId, 'sk-task4-builtin-fabricated-9012');
      seedCaches(providerId);
      const before = storageBytes();

      await expect(updateCustomProvider(providerId, { name: 'Changed' })).rejects.toMatchObject({
        name: 'AppError',
        code: 'immutable_provider',
        httpStatus: 400,
        retryable: false,
      });
      await expect(deleteCustomProvider(providerId)).rejects.toMatchObject({
        name: 'AppError',
        code: 'immutable_provider',
        httpStatus: 400,
        retryable: false,
      });

      expect(storageBytes()).toEqual(before);
      expect(getProviderDefinition(providerId)?.builtIn).toBe(true);
    },
  );

  it('returns not_found for unknown updates and deletion without mutating storage', async () => {
    settingsRepo.update({ activeProviderId: 'openrouter' });
    const before = storageBytes();

    await expect(updateCustomProvider(UNKNOWN_ID, { name: 'Missing' })).rejects.toMatchObject({
      code: 'not_found',
      httpStatus: 404,
    });
    await expect(deleteCustomProvider(UNKNOWN_ID)).rejects.toMatchObject({
      code: 'not_found',
      httpStatus: 404,
    });

    expect(storageBytes()).toEqual(before);
  });

  it('validates and normalizes creation, generates the ID, and leaves activation and keys untouched', async () => {
    settingsRepo.update({ activeProviderId: 'apx24' });
    const input = {
      name: '  Custom AI  ',
      baseUrl: 'https://api.example.com/v1/v1/',
      apiKey: TARGET_KEY,
      credentials: { token: TARGET_KEY },
    } as CustomProviderInput & { apiKey: string; credentials: { token: string } };

    const created = await createCustomProvider(input);

    expect(validateCustomBaseUrl).toHaveBeenCalledWith('https://api.example.com/v1/v1/');
    expect(created).toMatchObject({
      name: 'Custom AI',
      baseUrl: 'https://api.example.com/v1',
      kind: 'openai-compatible',
      builtIn: false,
      logo: '/providers/custom.svg',
      videoContract: 'apx',
      configVersion: 1,
    });
    expect(created.id).toMatch(
      /^custom_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(created).not.toHaveProperty('apiKey');
    expect(created).not.toHaveProperty('credentials');
    expect(settingsRepo.get().activeProviderId).toBe('apx24');
    expect(credentialStore.getState(created.id).status).toBe('not-configured');
    expect(fs.existsSync(credentialsFile())).toBe(false);
    expect(JSON.stringify(readDb())).not.toContain(TARGET_KEY);
    expect(readDb().customProviders).toEqual([
      expect.objectContaining({
        id: created.id,
        name: 'Custom AI',
        baseUrl: 'https://api.example.com/v1',
      }),
    ]);
  });

  it('preserves configVersion and provider caches for name-only edits', async () => {
    const created = seedProvider('Original AI');
    seedCaches(created.id);
    vi.mocked(validateCustomBaseUrl).mockClear();

    const updated = await updateCustomProvider(created.id, { name: '  Renamed AI  ' });

    expect(updated).toMatchObject({ name: 'Renamed AI', configVersion: 1 });
    expect(validateCustomBaseUrl).not.toHaveBeenCalled();
    expect(providerModelCacheRepo.get(created.id, 1)).not.toBeNull();
    expect(providerSyncRepo.get(created.id, 1)).not.toBeNull();
    expect(providerEndpointsCacheRepo.get(created.id, 1, `${created.id}/image`)).not.toBeNull();
  });

  it('increments configVersion and clears only that provider caches for Base URL edits', async () => {
    const created = seedProvider('Original AI');
    const sibling = seedProvider('Sibling AI', 'https://sibling.example.com/v1');
    seedCaches(created.id);
    seedCaches(sibling.id);
    const siblingCache = providerModelCacheRepo.get(sibling.id, 1);

    const updated = await updateCustomProvider(created.id, { baseUrl: 'https://new.example.com/' });

    expect(validateCustomBaseUrl).toHaveBeenCalledWith('https://new.example.com/');
    expect(updated).toMatchObject({
      baseUrl: 'https://new.example.com/v1',
      configVersion: 2,
    });
    expect(providerModelCacheRepo.get(created.id, 1)).toBeNull();
    expect(providerModelCacheRepo.get(created.id, 2)).toBeNull();
    expect(providerSyncRepo.get(created.id, 1)).toBeNull();
    expect(providerEndpointsCacheRepo.get(created.id, 1, `${created.id}/image`)).toBeNull();
    expect(providerModelCacheRepo.get(sibling.id, 1)).toEqual(siblingCache);
    expect(providerSyncRepo.get(sibling.id, 1)).not.toBeNull();
    expect(providerEndpointsCacheRepo.get(sibling.id, 1, `${sibling.id}/image`)).not.toBeNull();
  });

  it('rejects active custom provider deletion and preserves its definition, key, preferences, and caches', async () => {
    const created = seedProvider('Active AI');
    settingsRepo.update({
      activeProviderId: created.id,
      providerPreferences: {
        openrouter: { assistantModel: 'vendor/openrouter-assistant' },
        [created.id]: { defaultImageModel: 'vendor/active-image' },
      },
    });
    credentialStore.setApiKey(created.id, TARGET_KEY);
    seedCaches(created.id);
    const before = storageBytes();

    await expect(deleteCustomProvider(created.id)).rejects.toMatchObject({
      code: 'provider_in_use',
      httpStatus: 409,
      retryable: false,
    });

    expect(storageBytes()).toEqual(before);
    expect(customProviderRepo.get(created.id)).toEqual(created);
    expect(credentialStore.getApiKey(created.id)).toBe(TARGET_KEY);
    expect(settingsRepo.get().providerPreferences[created.id]).toEqual({
      defaultImageModel: 'vendor/active-image',
    });
    expect(providerModelCacheRepo.get(created.id, 1)).not.toBeNull();
  });

  it.each(['queued', 'processing'] as const)(
    'rejects deletion while the custom provider has a %s job and performs no cleanup',
    async (status) => {
      const created = seedProvider('Busy AI');
      settingsRepo.update({
        activeProviderId: 'openrouter',
        providerPreferences: { [created.id]: { assistantModel: 'vendor/busy-assistant' } },
      });
      credentialStore.setApiKey(created.id, TARGET_KEY);
      seedCaches(created.id);
      seedJob(created.id, status);
      const before = storageBytes();

      await expect(deleteCustomProvider(created.id)).rejects.toMatchObject({
        code: 'provider_in_use',
        httpStatus: 409,
      });

      expect(storageBytes()).toEqual(before);
      expect(customProviderRepo.get(created.id)).toEqual(created);
      expect(credentialStore.getApiKey(created.id)).toBe(TARGET_KEY);
      expect(providerModelCacheRepo.get(created.id, 1)).not.toBeNull();
    },
  );

  it('deletes only the target provider state while preserving terminal jobs, media, history, and siblings', async () => {
    const target = seedProvider('Target AI');
    const sibling = seedProvider('Sibling AI', 'https://sibling.example.com/v1');
    settingsRepo.update({
      activeProviderId: 'openrouter',
      providerPreferences: {
        openrouter: { assistantModel: 'vendor/openrouter-assistant' },
        [target.id]: {
          defaultImageModel: 'vendor/target-image',
          assistantModel: 'vendor/target-assistant',
        },
        [sibling.id]: { defaultVideoModel: 'vendor/sibling-video' },
      },
    });
    credentialStore.setApiKey(target.id, TARGET_KEY);
    credentialStore.setApiKey(sibling.id, SIBLING_KEY);
    seedCaches(target.id);
    seedCaches(sibling.id);

    const targetJob = seedJob(target.id, 'completed');
    seedJob(target.id, 'failed');
    seedJob(target.id, 'cancelled');
    seedJob(target.id, 'expired');
    const siblingJob = seedJob(sibling.id, 'queued');
    const generation = generationRepo.create({
      type: 'text-to-image',
      mediaKind: 'image',
      model: `${target.id}/image`,
      provider: target.id,
      prompt: 'Task 4 fabricated generation',
      settings: {},
      status: 'completed',
      mediaIds: [],
    });
    const media = mediaRepo.create({
      kind: 'image',
      generationId: generation.id,
      jobId: targetJob.id,
      prompt: 'Task 4 fabricated media',
      model: `${target.id}/image`,
      provider: target.id,
      settings: {},
      url: `/api/media/fabricated/file`,
      filePath: 'fabricated/image.png',
    });
    usageRepo.add({
      generationId: generation.id,
      model: `${target.id}/image`,
      mediaKind: 'image',
      costEstimate: 0.01,
    });
    promptHistoryRepo.add('Task 4 fabricated prompt', `${target.id}/image`, 'text-to-image');

    const jobsBefore = jobRepo.list();
    const mediaBefore = mediaRepo.list();
    const generationsBefore = generationRepo.list();
    const usageBefore = usageRepo.list();
    const promptHistoryBefore = promptHistoryRepo.list();
    const siblingDefinition = getProviderDefinition(sibling.id);
    const siblingCache = providerModelCacheRepo.get(sibling.id, 1);
    const siblingSync = providerSyncRepo.get(sibling.id, 1);
    const siblingEndpoint = providerEndpointsCacheRepo.get(sibling.id, 1, `${sibling.id}/image`);

    await deleteCustomProvider(target.id);

    expect(getProviderDefinition(target.id)).toBeUndefined();
    expect(listProviderDefinitions().some((provider) => provider.id === target.id)).toBe(false);
    expect(credentialStore.getApiKey(target.id)).toBeNull();
    expect(credentialStore.getApiKey(sibling.id)).toBe(SIBLING_KEY);
    expect(Object.keys(readCredentials().providers)).toEqual([sibling.id]);
    expect(settingsRepo.get().activeProviderId).toBe('openrouter');
    expect(settingsRepo.get().providerPreferences).toEqual({
      openrouter: { assistantModel: 'vendor/openrouter-assistant' },
      [sibling.id]: { defaultVideoModel: 'vendor/sibling-video' },
    });
    expect(providerModelCacheRepo.get(target.id, 1)).toBeNull();
    expect(providerSyncRepo.get(target.id, 1)).toBeNull();
    expect(providerEndpointsCacheRepo.get(target.id, 1, `${target.id}/image`)).toBeNull();
    expect(getProviderDefinition(sibling.id)).toEqual(siblingDefinition);
    expect(providerModelCacheRepo.get(sibling.id, 1)).toEqual(siblingCache);
    expect(providerSyncRepo.get(sibling.id, 1)).toEqual(siblingSync);
    expect(providerEndpointsCacheRepo.get(sibling.id, 1, `${sibling.id}/image`)).toEqual(
      siblingEndpoint,
    );
    expect(jobRepo.list()).toEqual(jobsBefore);
    expect(jobRepo.get(siblingJob.id)).toEqual(siblingJob);
    expect(mediaRepo.list()).toEqual(mediaBefore);
    expect(mediaRepo.get(media.id)).toEqual(media);
    expect(generationRepo.list()).toEqual(generationsBefore);
    expect(usageRepo.list()).toEqual(usageBefore);
    expect(promptHistoryRepo.list()).toEqual(promptHistoryBefore);
    expect(readDb().customProviders.map((provider: CustomProviderRecord) => provider.id)).toEqual([
      sibling.id,
    ]);
    expect(readDb().providerModelCaches).not.toHaveProperty(target.id);
    expect(readDb().providerSync).not.toHaveProperty(target.id);
    expect(readDb().providerEndpointsCache).not.toHaveProperty(target.id);
    expect(JSON.stringify(readDb())).not.toContain(TARGET_KEY);
    expect(JSON.stringify(readDb())).not.toContain(SIBLING_KEY);
  });

  it('projects every provider definition without secret fields or plaintext credentials', async () => {
    const created = await createCustomProvider({
      name: 'Safe AI',
      baseUrl: 'https://api.example.com/v1',
    });
    credentialStore.setApiKey(created.id, TARGET_KEY);
    const updated = await updateCustomProvider(created.id, { name: 'Safe Renamed AI' });
    const definitions = listProviderDefinitions();
    const serialized = JSON.stringify([created, updated, ...definitions]);

    expect(serialized).not.toContain(TARGET_KEY);
    expect(serialized).not.toContain('"apiKey"');
    expect(serialized).not.toContain('"credentials"');
    for (const definition of [created, updated, ...definitions]) {
      expect(definition).not.toHaveProperty('apiKey');
      expect(definition).not.toHaveProperty('credentials');
    }
  });
});
