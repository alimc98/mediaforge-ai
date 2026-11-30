import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { AppSettings, ModelCapabilities, ModelsSyncMeta } from '@/lib/types';

const providers = [
  {
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    builtIn: true,
    logo: '/providers/openrouter.svg',
    videoContract: 'openrouter',
    configVersion: 1,
  },
  {
    id: 'apx24',
    name: 'APX24',
    kind: 'apx24',
    baseUrl: 'https://api.apx24.ir/v1',
    builtIn: true,
    logo: '/providers/apx24.svg',
    videoContract: 'apx',
    configVersion: 1,
  },
];

vi.mock('@/lib/server/provider-registry', () => ({
  listProviderDefinitions: () => providers,
  getProviderDefinition: (id: string) => providers.find((provider) => provider.id === id),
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

vi.mock('@/lib/server/service', () => ({
  autoSyncIfStale: vi.fn(),
  getAllCapabilities: vi.fn(() => []),
  getLastSync: vi.fn(() => null),
  syncModels: vi.fn(),
}));

vi.mock('@/lib/server/paths', () => ({ isMockMode: vi.fn(() => true) }));

import { settingsRepo } from '@/lib/server/db';
import { autoSyncIfStale, getAllCapabilities, getLastSync, syncModels } from '@/lib/server/service';
import { GET as getModels } from '@/app/api/models/route';
import { GET as getSync, POST as postSync } from '@/app/api/models/sync/route';

const syncMeta: ModelsSyncMeta = {
  syncedAt: '2026-11-29T00:00:00.000Z',
  imageCount: 1,
  videoCount: 0,
  chatCount: 0,
  durationMs: 1,
  trigger: 'manual',
};

function activeSettings(activeProviderId: string): AppSettings {
  return { activeProviderId, providerPreferences: {} } as AppSettings;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(settingsRepo.get).mockReturnValue(activeSettings('openrouter'));
  vi.mocked(autoSyncIfStale).mockResolvedValue(undefined);
  vi.mocked(getAllCapabilities).mockResolvedValue([{ id: 'vendor/image' }] as ModelCapabilities[]);
  vi.mocked(getLastSync).mockReturnValue(syncMeta);
  vi.mocked(syncModels).mockResolvedValue(syncMeta);
});

describe('provider-bound model transport', () => {
  it('accepts the matching expected provider before fetching and returns it', async () => {
    const response = await getModels(
      new NextRequest('http://localhost/api/models?refresh=1&providerId=openrouter'),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(autoSyncIfStale).toHaveBeenCalledWith('openrouter');
    expect(getAllCapabilities).toHaveBeenCalledWith(true, 'openrouter');
    expect(body.providerId).toBe('openrouter');
  });

  it.each([
    ['malformed', 'OpenRouter'],
    ['unknown', 'retired-provider'],
  ])('rejects a %s expected provider before model work', async (_label, providerId) => {
    const response = await getModels(
      new NextRequest(`http://localhost/api/models?providerId=${providerId}`),
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('provider_unavailable');
    expect(body.error.retryable).toBe(false);
    expect(autoSyncIfStale).not.toHaveBeenCalled();
    expect(getAllCapabilities).not.toHaveBeenCalled();
  });

  it('rejects an expected provider that differs from the active provider with a safe 409', async () => {
    const response = await getModels(
      new NextRequest('http://localhost/api/models?providerId=apx24'),
    );
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error).toMatchObject({
      code: 'provider_changed',
      retryable: false,
    });
    expect(body.error.userMessage).toMatch(/Settings/i);
    expect(autoSyncIfStale).not.toHaveBeenCalled();
    expect(getAllCapabilities).not.toHaveBeenCalled();
  });

  it('keeps the legacy no-expected-provider request on the active provider', async () => {
    const response = await getModels(new NextRequest('http://localhost/api/models'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(getAllCapabilities).toHaveBeenCalledWith(false, 'openrouter');
    expect(body.providerId).toBe('openrouter');
  });
});

describe('provider-bound model sync transport', () => {
  it('declares required Request parameters for Next route validation', () => {
    expectTypeOf<Parameters<typeof postSync>>().toEqualTypeOf<[request: Request]>();
    expectTypeOf<Parameters<typeof getSync>>().toEqualTypeOf<[request: Request]>();
  });

  it('syncs the matching expected provider and includes providerId', async () => {
    const response = await postSync(
      new NextRequest('http://localhost/api/models/sync?providerId=openrouter', {
        method: 'POST',
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(syncModels).toHaveBeenCalledWith('manual', 'openrouter');
    expect(body.providerId).toBe('openrouter');
    expect(body.sync.trigger).toBe('manual');
  });

  it.each([
    ['malformed', 'OpenRouter'],
    ['unknown', 'retired-provider'],
  ])('rejects a %s sync provider before syncing', async (_label, providerId) => {
    const response = await postSync(
      new NextRequest(`http://localhost/api/models/sync?providerId=${providerId}`, {
        method: 'POST',
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('provider_unavailable');
    expect(syncModels).not.toHaveBeenCalled();
  });

  it('rejects a sync for a stale expected provider with provider_changed', async () => {
    const response = await postSync(
      new NextRequest('http://localhost/api/models/sync?providerId=apx24', {
        method: 'POST',
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error).toMatchObject({ code: 'provider_changed', retryable: false });
    expect(syncModels).not.toHaveBeenCalled();
  });

  it('includes providerId in last-sync responses and validates an expected provider', async () => {
    const response = await getSync(
      new NextRequest('http://localhost/api/models/sync?providerId=openrouter'),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.providerId).toBe('openrouter');
    expect(getLastSync).toHaveBeenCalledWith('openrouter');
  });
});
