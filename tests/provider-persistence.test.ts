import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetDbCacheForTests,
  endpointsCacheRepo,
  jobRepo,
  modelsCacheRepo,
  modelsSyncRepo,
  providerEndpointsCacheRepo,
  providerModelCacheRepo,
  providerSyncRepo,
  settingsRepo,
} from '@/lib/server/db';
import type { ProviderSnapshot } from '@/lib/providers/types';
import type { ModelCapabilities } from '@/lib/types';
import { GET as getProviders } from '@/app/api/providers/route';

let dataDir: string;

function dbFile(): string {
  return path.join(dataDir, 'mediaforge.json');
}

function writeDb(value: unknown): void {
  fs.writeFileSync(dbFile(), JSON.stringify(value));
}

function readDb(): any {
  return JSON.parse(fs.readFileSync(dbFile(), 'utf8'));
}

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediaforge-provider-db-'));
  vi.stubEnv('DATA_DIR', dataDir);
  vi.stubEnv('MEDIAFORGE_DATA_DIR', dataDir);
  _resetDbCacheForTests();
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  _resetDbCacheForTests();
});

const caps = (id: string): ModelCapabilities => ({
  id,
  name: id,
  provider: 'vendor',
  inputModalities: ['text'],
  outputModalities: ['image'],
  supportsImageGeneration: true,
  supportsVideoGeneration: false,
  supportsTextInput: true,
  supportsImageInput: false,
  supportsReferenceImages: false,
  supportsFirstFrame: false,
  supportsLastFrame: false,
  supportsAudio: false,
  supportsNegativePrompt: false,
  supportsSeed: false,
  supportsMultipleOutputs: false,
  maxOutputs: 1,
  supportedAspectRatios: [],
  supportedResolutions: [],
  supportedSizes: [],
  supportedDurations: [],
  supportedQualities: [],
  supportedParameters: [],
  isVideoModel: false,
  isDedicatedImageModel: false,
  isVariant: false,
  parameters: [],
  supportedGenerationTypes: ['text-to-image'],
});

describe('provider persistence', () => {
  it('refuses to overwrite a corrupt database file with an empty one', () => {
    const corrupt = '{"settings": {"activeProviderId": "openrouter"';
    fs.writeFileSync(dbFile(), corrupt);

    expect(() => settingsRepo.update({ activeProviderId: 'apx24' })).toThrow();

    expect(fs.readFileSync(dbFile(), 'utf8')).toBe(corrupt);
  });

  it('migrates flat OpenRouter preferences and persists them without deleting legacy fields', () => {
    writeDb({
      settings: {
        theme: 'dark',
        defaultImageModel: 'openrouter/image',
        defaultVideoModel: 'openrouter/video',
        assistantModel: 'openrouter/assistant',
      },
    });

    const settings = settingsRepo.get();

    expect(settings.activeProviderId).toBe('openrouter');
    expect(settings.providerPreferences).toEqual({
      openrouter: {
        defaultImageModel: 'openrouter/image',
        defaultVideoModel: 'openrouter/video',
        assistantModel: 'openrouter/assistant',
      },
    });
    expect(settings.theme).toBe('dark');
    expect(settings.defaultImageModel).toBe('openrouter/image');
    expect(settings.defaultVideoModel).toBe('openrouter/video');
    expect(settings.assistantModel).toBe('openrouter/assistant');

    const persisted = readDb();
    expect(persisted.settings.activeProviderId).toBe('openrouter');
    expect(persisted.settings.providerPreferences.openrouter).toEqual({
      defaultImageModel: 'openrouter/image',
      defaultVideoModel: 'openrouter/video',
      assistantModel: 'openrouter/assistant',
    });
    expect(persisted.settings.defaultImageModel).toBe('openrouter/image');
    expect(persisted.settings.defaultVideoModel).toBe('openrouter/video');
    expect(persisted.settings.assistantModel).toBe('openrouter/assistant');
  });

  it('preserves existing provider preferences and the single active provider', () => {
    writeDb({
      settings: {
        activeProviderId: 'apx24',
        defaultImageModel: 'legacy/image',
        defaultVideoModel: 'legacy/video',
        assistantModel: 'legacy/assistant',
        providerPreferences: {
          openrouter: { defaultImageModel: 'openrouter/image' },
          apx24: { defaultVideoModel: 'apx24/video', assistantModel: 'apx24/assistant' },
        },
      },
    });

    const settings = settingsRepo.get();

    expect(settings.activeProviderId).toBe('apx24');
    expect(settings.providerPreferences).toEqual({
      openrouter: { defaultImageModel: 'openrouter/image' },
      apx24: { defaultVideoModel: 'apx24/video', assistantModel: 'apx24/assistant' },
    });
    expect(settings.defaultImageModel).toBe('legacy/image');
    expect(settings.defaultVideoModel).toBe('legacy/video');
    expect(settings.assistantModel).toBe('legacy/assistant');
  });

  it('keeps legacy caches readable and makes migration idempotent', () => {
    const legacyModelsCache = {
      fetchedAt: '2026-01-01T00:00:00.000Z',
      models: [{ id: 'legacy/model', name: 'Legacy Model' }],
    };
    const legacySync = {
      syncedAt: '2026-01-02T00:00:00.000Z',
      imageCount: 1,
      videoCount: 2,
      chatCount: 3,
      durationMs: 4,
      trigger: 'manual',
    };
    const legacyEndpoint = {
      pricingScheme: [{ billable: 'output_image', unit: 'image', costPerUnit: 0.1 }],
      passthrough: ['steps'],
      fetchedAt: '2026-01-03T00:00:00.000Z',
    };
    writeDb({
      settings: { defaultImageModel: 'openrouter/image' },
      modelsCache: legacyModelsCache,
      modelsSync: legacySync,
      endpointsCache: { 'shared-model': legacyEndpoint },
    });

    const settings = settingsRepo.get();
    expect(settings.activeProviderId).toBe('openrouter');
    expect(settings.providerPreferences.openrouter).toEqual({
      defaultImageModel: 'openrouter/image',
      defaultVideoModel: undefined,
      assistantModel: 'z-ai/glm-5.3-flash',
    });
    expect(modelsCacheRepo.get()).toEqual(legacyModelsCache);
    expect(modelsSyncRepo.get()).toEqual(legacySync);
    expect(endpointsCacheRepo.get('shared-model')).toEqual(legacyEndpoint);

    const migratedBytes = fs.readFileSync(dbFile());
    expect(readDb().modelsCache).toEqual(legacyModelsCache);
    expect(readDb().modelsSync).toEqual(legacySync);
    expect(readDb().endpointsCache).toEqual({ 'shared-model': legacyEndpoint });

    _resetDbCacheForTests();
    expect(settingsRepo.get()).toEqual(settings);
    expect(fs.readFileSync(dbFile())).toEqual(migratedBytes);
  });

  it('defaults new installations to one active OpenRouter provider', () => {
    const settings = settingsRepo.get();

    expect(settings.activeProviderId).toBe('openrouter');
    expect(settings.providerPreferences).toEqual({
      openrouter: { assistantModel: 'z-ai/glm-5.3-flash' },
    });
  });

  it.each(['retired-provider', 'OpenRouter', ''])(
    'repairs a stale or malformed active provider (%s) and exposes one valid active provider',
    async (persistedActiveProviderId) => {
      writeDb({
        settings: {
          activeProviderId: persistedActiveProviderId,
          providerPreferences: {},
        },
        providerModelCaches: {},
        providerSync: {},
        providerEndpointsCache: {},
      });
      vi.stubEnv('MOCK_AI', 'true');

      const settings = settingsRepo.get();
      expect(settings.activeProviderId).toBe('openrouter');
      expect(readDb().settings.activeProviderId).toBe('openrouter');

      const response = await getProviders();
      const body = await response.json();
      expect(body.activeProviderId).toBe('openrouter');
      expect(body.providers.filter((provider: { active: boolean }) => provider.active)).toEqual([
        expect.objectContaining({ id: 'openrouter', active: true }),
      ]);
    },
  );

  it('keeps identical model IDs isolated by provider and config version', () => {
    const first = providerModelCacheRepo.set('openrouter', 1, {
      capabilities: [caps('shared-model')],
      counts: { image: 1, video: 0, chat: 0 },
    });
    const second = providerModelCacheRepo.set('openrouter', 2, {
      capabilities: [caps('shared-model')],
      counts: { image: 99, video: 0, chat: 0 },
    });
    providerModelCacheRepo.set('apx24', 1, {
      capabilities: [caps('shared-model')],
      counts: { image: 7, video: 0, chat: 0 },
    });

    expect(first).toEqual({
      configVersion: 1,
      fetchedAt: expect.any(String),
      capabilities: [caps('shared-model')],
      counts: { image: 1, video: 0, chat: 0 },
    });
    expect(second.configVersion).toBe(2);
    expect(providerModelCacheRepo.get('openrouter', 1)?.counts.image).toBe(1);
    expect(providerModelCacheRepo.get('openrouter', 2)?.counts.image).toBe(99);
    expect(providerModelCacheRepo.get('apx24', 1)?.counts.image).toBe(7);
    expect(providerModelCacheRepo.get('apx24', 2)).toBeNull();
    expect(providerModelCacheRepo.get('missing-provider', 1)).toBeNull();

    _resetDbCacheForTests();
    expect(providerModelCacheRepo.get('openrouter', 1)?.counts.image).toBe(1);
    expect(providerModelCacheRepo.get('openrouter', 2)?.counts.image).toBe(99);
    expect(providerModelCacheRepo.get('apx24', 1)?.counts.image).toBe(7);

    const persisted = readDb();
    expect(Object.keys(persisted.providerModelCaches.openrouter)).toEqual(['1', '2']);
    expect(persisted.providerModelCaches.openrouter['1'].counts.image).toBe(1);
    expect(persisted.providerModelCaches.openrouter['2'].counts.image).toBe(99);
    expect(persisted.providerModelCaches.apx24['1'].counts.image).toBe(7);
  });

  it('scopes sync metadata by provider and config version', () => {
    const openRouterV1 = {
      syncedAt: '2026-02-01T00:00:00.000Z',
      imageCount: 1,
      videoCount: 2,
      chatCount: 3,
      durationMs: 4,
      trigger: 'manual' as const,
    };
    const openRouterV2 = { ...openRouterV1, syncedAt: '2026-02-02T00:00:00.000Z', imageCount: 99 };
    const apx24V1 = { ...openRouterV1, syncedAt: '2026-02-03T00:00:00.000Z', imageCount: 7 };

    providerSyncRepo.set('openrouter', 1, openRouterV1);
    providerSyncRepo.set('openrouter', 2, openRouterV2);
    providerSyncRepo.set('apx24', 1, apx24V1);

    expect(providerSyncRepo.get('openrouter', 1)).toEqual(openRouterV1);
    expect(providerSyncRepo.get('openrouter', 2)).toEqual(openRouterV2);
    expect(providerSyncRepo.get('apx24', 1)).toEqual(apx24V1);
    expect(providerSyncRepo.get('apx24', 2)).toBeNull();
    expect(providerSyncRepo.get('missing-provider', 1)).toBeNull();

    _resetDbCacheForTests();
    expect(providerSyncRepo.get('openrouter', 1)).toEqual(openRouterV1);
    expect(providerSyncRepo.get('openrouter', 2)).toEqual(openRouterV2);
    expect(providerSyncRepo.get('apx24', 1)).toEqual(apx24V1);
    expect(readDb().providerSync.openrouter['2']).toEqual(openRouterV2);
  });

  it('scopes endpoint metadata by provider, config version, and model', () => {
    providerEndpointsCacheRepo.set('openrouter', 1, 'shared-model', {
      pricingScheme: [{ billable: 'output_image', unit: 'image', costPerUnit: 0.1 }],
      passthrough: ['steps'],
    });
    providerEndpointsCacheRepo.set('openrouter', 2, 'shared-model', {
      pricingScheme: [{ billable: 'output_image', unit: 'image', costPerUnit: 0.2 }],
      passthrough: ['guidance'],
    });
    providerEndpointsCacheRepo.set('apx24', 1, 'shared-model', {
      pricingScheme: [{ billable: 'output_image', unit: 'image', costPerUnit: 0.3 }],
    });
    providerEndpointsCacheRepo.set('openrouter', 1, 'other-model', {
      passthrough: ['seed'],
    });

    expect(providerEndpointsCacheRepo.get('openrouter', 1, 'shared-model')).toEqual({
      pricingScheme: [{ billable: 'output_image', unit: 'image', costPerUnit: 0.1 }],
      passthrough: ['steps'],
      fetchedAt: expect.any(String),
    });
    expect(
      providerEndpointsCacheRepo.get('openrouter', 2, 'shared-model')?.pricingScheme?.[0]
        ?.costPerUnit,
    ).toBe(0.2);
    expect(
      providerEndpointsCacheRepo.get('apx24', 1, 'shared-model')?.pricingScheme?.[0]?.costPerUnit,
    ).toBe(0.3);
    expect(providerEndpointsCacheRepo.get('openrouter', 1, 'other-model')?.passthrough).toEqual([
      'seed',
    ]);
    expect(providerEndpointsCacheRepo.get('apx24', 2, 'shared-model')).toBeNull();
    expect(providerEndpointsCacheRepo.get('openrouter', 1, 'missing-model')).toBeNull();
    expect(providerEndpointsCacheRepo.get('missing-provider', 1, 'shared-model')).toBeNull();

    _resetDbCacheForTests();
    expect(
      providerEndpointsCacheRepo.get('openrouter', 1, 'shared-model')?.pricingScheme?.[0]
        ?.costPerUnit,
    ).toBe(0.1);
    expect(
      providerEndpointsCacheRepo.get('openrouter', 2, 'shared-model')?.pricingScheme?.[0]
        ?.costPerUnit,
    ).toBe(0.2);
    expect(
      providerEndpointsCacheRepo.get('apx24', 1, 'shared-model')?.pricingScheme?.[0]?.costPerUnit,
    ).toBe(0.3);
    expect(providerEndpointsCacheRepo.get('openrouter', 1, 'other-model')?.passthrough).toEqual([
      'seed',
    ]);
  });

  it('clears every config version for one provider without touching another provider or legacy caches', () => {
    const catalog = {
      capabilities: [caps('shared-model')],
      counts: { image: 1, video: 0, chat: 0 },
    };
    const meta = {
      syncedAt: '2026-03-01T00:00:00.000Z',
      imageCount: 1,
      videoCount: 0,
      chatCount: 0,
      durationMs: 1,
      trigger: 'auto' as const,
    };
    for (const providerId of ['openrouter', 'apx24']) {
      for (const configVersion of [1, 2]) {
        providerModelCacheRepo.set(providerId, configVersion, catalog);
        providerSyncRepo.set(providerId, configVersion, meta);
        providerEndpointsCacheRepo.set(providerId, configVersion, 'shared-model', {
          passthrough: ['steps'],
        });
      }
    }
    const legacyModels = [{ id: 'legacy/model', name: 'Legacy Model' }];
    modelsCacheRepo.set(legacyModels);

    providerModelCacheRepo.clear('openrouter');

    expect(providerModelCacheRepo.get('openrouter', 1)).toBeNull();
    expect(providerModelCacheRepo.get('openrouter', 2)).toBeNull();
    expect(providerSyncRepo.get('openrouter', 1)).toBeNull();
    expect(providerSyncRepo.get('openrouter', 2)).toBeNull();
    expect(providerEndpointsCacheRepo.get('openrouter', 1, 'shared-model')).toBeNull();
    expect(providerEndpointsCacheRepo.get('openrouter', 2, 'shared-model')).toBeNull();

    expect(providerModelCacheRepo.get('apx24', 1)?.counts.image).toBe(1);
    expect(providerModelCacheRepo.get('apx24', 2)?.counts.image).toBe(1);
    expect(providerSyncRepo.get('apx24', 1)).toEqual(meta);
    expect(providerSyncRepo.get('apx24', 2)).toEqual(meta);
    expect(providerEndpointsCacheRepo.get('apx24', 1, 'shared-model')?.passthrough).toEqual([
      'steps',
    ]);
    expect(providerEndpointsCacheRepo.get('apx24', 2, 'shared-model')?.passthrough).toEqual([
      'steps',
    ]);
    expect(modelsCacheRepo.get()?.models).toEqual(legacyModels);

    _resetDbCacheForTests();
    expect(providerModelCacheRepo.get('openrouter', 1)).toBeNull();
    expect(providerModelCacheRepo.get('openrouter', 2)).toBeNull();
    expect(providerSyncRepo.get('apx24', 2)).toEqual(meta);
    expect(providerEndpointsCacheRepo.get('apx24', 2, 'shared-model')?.passthrough).toEqual([
      'steps',
    ]);
    const persisted = readDb();
    expect(persisted.providerModelCaches.openrouter).toBeUndefined();
    expect(persisted.providerSync.openrouter).toBeUndefined();
    expect(persisted.providerEndpointsCache.openrouter).toBeUndefined();
    expect(Object.keys(persisted.providerModelCaches.apx24)).toEqual(['1', '2']);
  });

  it('persists provider identity and configuration snapshots on new jobs', () => {
    const snapshot: ProviderSnapshot = {
      providerId: 'apx24',
      kind: 'openai-compatible',
      baseUrl: 'https://apx24.example/v1',
      configVersion: 7,
      videoContract: 'none',
      model: 'shared-model',
    };

    const job = jobRepo.create({
      type: 'text-to-video',
      mediaKind: 'video',
      model: 'shared-model',
      prompt: 'persist this provider snapshot',
      settings: {},
      status: 'queued',
      providerId: 'apx24',
      providerSnapshot: snapshot,
    });

    expect(job.providerId).toBe('apx24');
    expect(job.providerSnapshot).toEqual(snapshot);
    _resetDbCacheForTests();
    expect(jobRepo.get(job.id)?.providerId).toBe('apx24');
    expect(jobRepo.get(job.id)?.providerSnapshot).toEqual(snapshot);
  });

  it('keeps legacy jobs without provider metadata readable for the OpenRouter fallback', () => {
    const legacyJob = {
      id: 'legacy-job',
      type: 'text-to-image',
      mediaKind: 'image',
      model: 'openrouter/image',
      prompt: 'legacy job',
      settings: {},
      status: 'completed',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      retryCount: 0,
    };
    writeDb({ jobs: [legacyJob] });

    const loaded = jobRepo.get('legacy-job');

    expect(loaded).toEqual(legacyJob);
    expect(loaded?.providerId).toBeUndefined();
    expect(loaded?.providerSnapshot).toBeUndefined();
    settingsRepo.get();
    expect(readDb().jobs).toEqual([legacyJob]);
  });
});
