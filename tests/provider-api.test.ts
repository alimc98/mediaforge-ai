import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderDefinition } from '@/lib/providers/types';
import type { AppSettings, ModelCapabilities, ModelsSyncMeta } from '@/lib/types';
import { NextRequest } from 'next/server';

const openRouterProvider: ProviderDefinition = {
  id: 'openrouter',
  name: 'OpenRouter',
  kind: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  builtIn: true,
  logo: '/providers/openrouter.svg',
  videoContract: 'openrouter',
  configVersion: 1,
};

const apx24Provider: ProviderDefinition = {
  id: 'apx24',
  name: 'APX24',
  kind: 'apx24',
  baseUrl: 'https://api.apx24.ir/v1',
  builtIn: true,
  logo: '/providers/apx24.svg',
  videoContract: 'apx',
  configVersion: 1,
};

vi.mock('@/lib/server/provider-registry', () => ({
  listProviderDefinitions: () => [openRouterProvider, apx24Provider],
  getProviderDefinition: (id: string) =>
    id === 'openrouter' ? openRouterProvider : id === 'apx24' ? apx24Provider : undefined,
}));

vi.mock('@/lib/server/db', () => ({
  settingsRepo: {
    get: vi.fn(() => ({ activeProviderId: 'openrouter', providerPreferences: {} })),
    update: vi.fn((settings: unknown) => settings),
  },
  providerModelCacheRepo: { get: vi.fn(), set: vi.fn(), clear: vi.fn() },
  providerSyncRepo: { get: vi.fn(), set: vi.fn() },
  providerEndpointsCacheRepo: { get: vi.fn(), set: vi.fn() },
  modelsCacheRepo: { get: vi.fn(), set: vi.fn() },
  imagesModelsCacheRepo: { get: vi.fn(), set: vi.fn() },
  videoModelsCacheRepo: { get: vi.fn(), set: vi.fn() },
  endpointsCacheRepo: { get: vi.fn(), set: vi.fn() },
  modelsSyncRepo: { get: vi.fn(), set: vi.fn() },
}));

vi.mock('@/lib/server/credentials', () => ({
  credentialStore: {
    getState: vi.fn(() => ({ status: 'configured' as const, hint: 'sk-or-…abcd' })),
    setApiKey: vi.fn(() => 'sk-or-…abcd'),
    removeApiKey: vi.fn(() => undefined),
  },
}));

vi.mock('@/lib/server/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@/lib/server/service', () => ({
  autoSyncIfStale: vi.fn(),
  getAllCapabilities: vi.fn(() => []),
  getLastSync: vi.fn(() => null),
  syncModels: vi.fn(),
  validateApiKey: vi.fn(),
}));

vi.mock('@/lib/server/paths', () => ({
  isMockMode: vi.fn(() => false),
}));

import { isMockMode } from '@/lib/server/paths';
import { GET as getProviders } from '@/app/api/providers/route';
import { GET as getHealth } from '@/app/api/health/route';
import { GET as getApiKey } from '@/app/api/apikey/route';
import { POST as postApiKey } from '@/app/api/apikey/route';
import { PUT as putApiKey } from '@/app/api/apikey/route';
import { DELETE as deleteApiKey } from '@/app/api/apikey/route';
import { PATCH as patchSettings } from '@/app/api/settings/route';
import { GET as getModels } from '@/app/api/models/route';
import { POST as syncModelsRoute, GET as getModelsSync } from '@/app/api/models/sync/route';
import {
  autoSyncIfStale,
  getAllCapabilities,
  getLastSync,
  syncModels,
  validateApiKey,
} from '@/lib/server/service';
import { settingsRepo } from '@/lib/server/db';
import { credentialStore } from '@/lib/server/credentials';
import { logger } from '@/lib/server/logger';

describe('GET /api/providers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isMockMode).mockReturnValue(false);
    vi.mocked(settingsRepo.get).mockReturnValue({
      activeProviderId: 'openrouter',
      providerPreferences: {},
    } as AppSettings);
  });

  it('returns all and only registered providers with masked state and one active entry', async () => {
    const response = await getProviders();
    const body = await response.json();

    expect(body.providers.map((provider: { id: string }) => provider.id)).toEqual([
      'openrouter',
      'apx24',
    ]);
    expect(body.providers.filter((provider: { active: boolean }) => provider.active)).toEqual([
      expect.objectContaining({ id: 'openrouter', active: true }),
    ]);
    expect(
      body.providers.find((provider: { id: string }) => provider.id === 'apx24'),
    ).toMatchObject({
      active: false,
      keyState: { status: 'configured', hint: 'sk-or-…abcd' },
    });
    for (const provider of body.providers) {
      expect(provider.keyState).not.toHaveProperty('apiKey');
    }
    expect(body.activeProviderId).toBe('openrouter');
    expect(body.mockMode).toBe(false);
    expect(JSON.stringify(body)).not.toContain('sk-or-valid-key');
  });

  it('marks APX24 as the only active provider when selected', async () => {
    vi.mocked(settingsRepo.get).mockReturnValue({
      activeProviderId: 'apx24',
      providerPreferences: {},
    } as AppSettings);

    const response = await getProviders();
    const body = await response.json();

    expect(body.activeProviderId).toBe('apx24');
    expect(body.providers.filter((provider: { active: boolean }) => provider.active)).toEqual([
      expect.objectContaining({ id: 'apx24', active: true }),
    ]);
  });

  it('does not read credentials while listing providers in mock mode', async () => {
    vi.mocked(isMockMode).mockReturnValue(true);

    const response = await getProviders();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.mockMode).toBe(true);
    expect(
      body.providers.every(
        (provider: { keyState: { hint: string } }) => provider.keyState.hint === 'mock',
      ),
    ).toBe(true);
    expect(credentialStore.getState).not.toHaveBeenCalled();
  });
});

describe('GET /api/health', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isMockMode).mockReturnValue(false);
    vi.mocked(settingsRepo.get).mockReturnValue({
      activeProviderId: 'apx24',
      providerPreferences: {},
    } as AppSettings);
    vi.mocked(credentialStore.getState).mockReturnValue({
      status: 'configured',
      hint: 'sk-or-…abcd',
    });
  });

  it('reports the active provider and configured credential state', async () => {
    const response = await getHealth();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      mockMode: false,
      providerId: 'apx24',
      apiKeyConfigured: true,
    });
    expect(credentialStore.getState).toHaveBeenCalledWith('apx24');
  });

  it.each(['not-configured', 'invalid'] as const)(
    'reports apiKeyConfigured false for %s credentials',
    async (status) => {
      vi.mocked(credentialStore.getState).mockReturnValue({ status });

      const response = await getHealth();
      const body = await response.json();

      expect(body.apiKeyConfigured).toBe(false);
      expect(credentialStore.getState).toHaveBeenCalledWith('apx24');
    },
  );

  it('reports an unknown active provider as unconfigured without reading credentials', async () => {
    vi.mocked(settingsRepo.get).mockReturnValue({
      activeProviderId: 'retired-provider',
      providerPreferences: {},
    } as AppSettings);

    const response = await getHealth();
    const body = await response.json();

    expect(body.providerId).toBe('retired-provider');
    expect(body.apiKeyConfigured).toBe(false);
    expect(credentialStore.getState).not.toHaveBeenCalled();
  });

  it('reports mock mode as configured without reading credentials', async () => {
    vi.mocked(isMockMode).mockReturnValue(true);

    const response = await getHealth();
    const body = await response.json();

    expect(body).toMatchObject({ mockMode: true, apiKeyConfigured: true });
    expect(credentialStore.getState).not.toHaveBeenCalled();
  });

  it.each(['settings', 'credentials'] as const)(
    'returns the standard error envelope when %s storage fails',
    async (source) => {
      const failure = new Error('store unavailable');
      if (source === 'settings') {
        vi.mocked(settingsRepo.get).mockImplementation(() => {
          throw failure;
        });
      } else {
        vi.mocked(credentialStore.getState).mockImplementation(() => {
          throw failure;
        });
      }

      const response = await getHealth();
      const body = await response.json();

      expect(response.status).toBe(500);
      expect(body.error).toMatchObject({
        code: 'internal_error',
        message: 'store unavailable',
        retryable: false,
      });
    },
  );
});

describe('provider-scoped API key routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isMockMode).mockReturnValue(false);
    vi.mocked(settingsRepo.get).mockReturnValue({
      activeProviderId: 'openrouter',
      providerPreferences: {},
    } as AppSettings);
    vi.mocked(credentialStore.getState).mockReturnValue({
      status: 'configured',
      hint: 'sk-or-…abcd',
    });
    vi.mocked(credentialStore.setApiKey).mockReturnValue('sk-or-…abcd');
    vi.mocked(credentialStore.removeApiKey).mockReturnValue(undefined);
  });

  it.each([
    { label: 'malformed', providerId: 'OpenRouter', postCode: 'invalid_input' },
    { label: 'unregistered', providerId: 'retired-provider', postCode: 'provider_unavailable' },
  ])(
    'rejects $label provider IDs for every key method before credential or service access',
    async ({ providerId, postCode }) => {
      const url = `http://localhost/api/apikey?providerId=${encodeURIComponent(providerId)}`;
      const responses = [
        await getApiKey(new Request(url)),
        await postApiKey(
          new Request(url, {
            method: 'POST',
            body: JSON.stringify({ providerId, apiKey: 'sk-or-valid-key-1234567890' }),
          }),
        ),
        await putApiKey(new Request(url, { method: 'PUT' })),
        await deleteApiKey(new Request(url, { method: 'DELETE' })),
      ];

      for (const [index, response] of responses.entries()) {
        const body = await response.json();
        expect(response.status).toBe(400);
        expect(body.error.code).toBe(index === 1 ? postCode : 'provider_unavailable');
        expect(body.error.userMessage).toEqual(expect.any(String));
      }
      expect(credentialStore.getState).not.toHaveBeenCalled();
      expect(credentialStore.setApiKey).not.toHaveBeenCalled();
      expect(credentialStore.removeApiKey).not.toHaveBeenCalled();
      expect(validateApiKey).not.toHaveBeenCalled();
    },
  );

  it('GET returns configured mock state without reading credentials in mock mode', async () => {
    vi.mocked(isMockMode).mockReturnValue(true);
    const response = await getApiKey(
      new Request('http://localhost/api/apikey?providerId=openrouter'),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.state).toEqual({ status: 'configured', hint: 'mock' });
    expect(credentialStore.getState).not.toHaveBeenCalled();
  });

  it.each(['openrouter', 'apx24'])(
    'POST stores the %s key without exposing the raw secret in responses or logs',
    async (providerId) => {
      const rawKey = 'sk-or-valid-key-1234567890';
      const request = new Request(`http://localhost/api/apikey?providerId=${providerId}`, {
        method: 'POST',
        body: JSON.stringify({ providerId, apiKey: rawKey }),
      });
      const response = await postApiKey(request);
      const responseText = await response.text();
      const body = JSON.parse(responseText);

      expect(response.status).toBe(201);
      expect(credentialStore.setApiKey).toHaveBeenCalledWith(providerId, rawKey);
      expect(body.state).toEqual({ status: 'configured', hint: 'sk-or-…abcd' });
      expect(responseText).not.toContain(rawKey);
      expect(responseText).toContain('sk-or-…abcd');
      expect(logger.info).toHaveBeenCalledWith('apikey.set', { providerId });
      expect(JSON.stringify(vi.mocked(logger.info).mock.calls)).not.toContain(rawKey);
    },
  );

  it('PUT validates the requested provider key', async () => {
    vi.mocked(validateApiKey).mockResolvedValue({ valid: true, label: 'pinned-key' });

    const response = await putApiKey(
      new Request('http://localhost/api/apikey?providerId=openrouter'),
    );
    const body = await response.json();

    expect(validateApiKey).toHaveBeenCalledWith('openrouter');
    expect(body).toEqual({ valid: true, label: 'pinned-key' });
  });

  it('DELETE removes the requested provider key', async () => {
    vi.mocked(credentialStore.getState).mockReturnValue({ status: 'not-configured' });
    const response = await deleteApiKey(
      new Request('http://localhost/api/apikey?providerId=openrouter'),
    );
    const body = await response.json();

    expect(credentialStore.removeApiKey).toHaveBeenCalledWith('openrouter');
    expect(body.state).toEqual({ status: 'not-configured' });
  });
});

describe('provider-aware settings PATCH', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET returns settings and mockMode without secrets', async () => {
    vi.mocked(settingsRepo.get).mockReturnValue({
      activeProviderId: 'openrouter',
      providerPreferences: {},
    } as AppSettings);

    const { GET: getSettings } = await import('@/app/api/settings/route');
    const response = await getSettings();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.settings.activeProviderId).toBe('openrouter');
    expect(body.mockMode).toBe(false);
  });

  it('rejects an unknown active provider', async () => {
    const request = new Request('http://localhost/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ activeProviderId: 'OpenRouter' }),
    });

    const response = await patchSettings(request);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('invalid_input');
  });

  it('rejects a well-formed but unregistered active provider', async () => {
    const request = new Request('http://localhost/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ activeProviderId: 'retired-provider' }),
    });

    const response = await patchSettings(request);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('invalid_provider_id');
  });

  it('deep-merges per-provider preferences without erasing sibling selections', async () => {
    vi.mocked(settingsRepo.get).mockReturnValue({
      activeProviderId: 'openrouter',
      providerPreferences: {
        openrouter: { defaultImageModel: 'vendor/image', assistantModel: 'vendor/old-assistant' },
      },
    } as unknown as AppSettings);

    const request = new Request('http://localhost/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        providerPreferences: { openrouter: { assistantModel: 'vendor/new-assistant' } },
      }),
    });

    const response = await patchSettings(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(settingsRepo.update).toHaveBeenCalledWith(
      expect.objectContaining({
        providerPreferences: {
          openrouter: {
            defaultImageModel: 'vendor/image',
            assistantModel: 'vendor/new-assistant',
          },
        },
      }),
    );
    expect(body.settings.providerPreferences.openrouter.defaultImageModel).toBe('vendor/image');
  });
});

describe('provider-aware model APIs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isMockMode).mockReturnValue(false);
    vi.mocked(settingsRepo.get).mockReturnValue({
      activeProviderId: 'openrouter',
      providerPreferences: {},
    } as AppSettings);
    vi.mocked(autoSyncIfStale).mockResolvedValue(undefined);
    vi.mocked(getAllCapabilities).mockResolvedValue([
      { id: 'vendor/image' },
    ] as ModelCapabilities[]);
    vi.mocked(getLastSync).mockReturnValue({
      syncedAt: new Date().toISOString(),
      imageCount: 1,
      videoCount: 0,
      chatCount: 0,
      durationMs: 1,
      trigger: 'manual',
    } as ModelsSyncMeta);
  });

  it('GET /api/models resolves the active provider and returns providerId', async () => {
    const response = await getModels(new NextRequest('http://localhost/api/models?refresh=1'));
    const body = await response.json();

    expect(autoSyncIfStale).toHaveBeenCalledWith('openrouter');
    expect(getAllCapabilities).toHaveBeenCalledWith(true, 'openrouter');
    expect(getLastSync).toHaveBeenCalledWith('openrouter');
    expect(body.providerId).toBe('openrouter');
    expect(body.capabilities).toHaveLength(1);
  });

  it('POST /api/models/sync syncs and returns last sync for the active provider', async () => {
    const meta = {
      syncedAt: new Date().toISOString(),
      imageCount: 1,
      videoCount: 0,
      chatCount: 0,
      durationMs: 1,
      trigger: 'manual',
    } as ModelsSyncMeta;
    vi.mocked(syncModels).mockResolvedValue(meta);
    vi.mocked(getLastSync).mockReturnValue(meta);

    const response = await syncModelsRoute(
      new NextRequest('http://localhost/api/models/sync', { method: 'POST' }),
    );
    const body = await response.json();

    expect(syncModels).toHaveBeenCalledWith('manual', 'openrouter');
    expect(getLastSync).toHaveBeenCalledWith('openrouter');
    expect(body.providerId).toBe('openrouter');
    expect(body.sync.trigger).toBe('manual');
    expect(body.previous.trigger).toBe('manual');
  });

  it('POST /api/models/sync returns APX24 identity for the non-default active provider', async () => {
    vi.mocked(settingsRepo.get).mockReturnValue({
      activeProviderId: 'apx24',
      providerPreferences: {},
    } as AppSettings);
    const meta = {
      syncedAt: '2026-11-29T00:00:00.000Z',
      imageCount: 7,
      videoCount: 1,
      chatCount: 0,
      durationMs: 1,
      trigger: 'manual',
    } as ModelsSyncMeta;
    vi.mocked(syncModels).mockResolvedValue(meta);
    vi.mocked(getLastSync).mockReturnValue(meta);

    const response = await syncModelsRoute(
      new NextRequest('http://localhost/api/models/sync', { method: 'POST' }),
    );
    const body = await response.json();

    expect(syncModels).toHaveBeenCalledWith('manual', 'apx24');
    expect(getLastSync).toHaveBeenCalledWith('apx24');
    expect(body.providerId).toBe('apx24');
    expect(body.sync).toEqual(meta);
  });

  it('GET /api/models/sync returns APX24 identity and its scoped sync metadata', async () => {
    vi.mocked(settingsRepo.get).mockReturnValue({
      activeProviderId: 'apx24',
      providerPreferences: {},
    } as AppSettings);

    const response = await getModelsSync(new NextRequest('http://localhost/api/models/sync'));
    const body = await response.json();

    expect(getLastSync).toHaveBeenCalledWith('apx24');
    expect(syncModels).not.toHaveBeenCalled();
    expect(body.providerId).toBe('apx24');
    expect(body.sync).toEqual(expect.objectContaining({ imageCount: 1, trigger: 'manual' }));
  });
});
