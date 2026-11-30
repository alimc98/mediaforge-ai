import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { api } from '@/lib/client/api';
import type {
  CustomProviderInput,
  CustomProviderPatch,
  ProviderDefinition,
  ProviderSummary,
} from '@/lib/providers/types';
import { makeCapability } from './helpers/provider-fixtures';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function catalogResponse(providerId: string) {
  return {
    providerId,
    mockMode: true,
    fetchedAt: '2026-11-29T00:00:00.000Z',
    lastSync: null,
    count: 1,
    capabilities: [makeCapability(`${providerId}/image`, `${providerId} image`)],
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('provider-bound model client transport', () => {
  it('sends refresh and expected provider as model query parameters', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(catalogResponse('apx24')), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await api.getModels(true, 'apx24');

    const [requestUrl] = fetchMock.mock.calls[0]!;
    const url = new URL(String(requestUrl), 'http://localhost');
    expect(url.pathname).toBe('/api/models');
    expect(url.searchParams.get('refresh')).toBe('1');
    expect(url.searchParams.get('providerId')).toBe('apx24');
  });

  it('sends the expected provider on manual sync', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          providerId: 'openrouter',
          sync: {
            syncedAt: '2026-11-29T00:00:00.000Z',
            imageCount: 1,
            videoCount: 0,
            chatCount: 0,
            durationMs: 1,
            trigger: 'manual',
          },
          previous: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await api.syncModels('openrouter');

    const [path, init] = fetchMock.mock.calls[0]!;
    const url = new URL(String(path), 'http://localhost');
    expect(url.pathname).toBe('/api/models/sync');
    expect(url.searchParams.get('providerId')).toBe('openrouter');
    expect(init.method).toBe('POST');
    expect(result.providerId).toBe('openrouter');
  });

  it('rejects a model response for a different provider before it can be cached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(catalogResponse('openrouter')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    await expect(api.getModels(false, 'apx24')).rejects.toMatchObject({
      name: 'ClientApiError',
      code: 'provider_changed',
      status: 409,
      retryable: false,
    });
  });

  it('rejects a sync response for a different expected provider', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            providerId: 'apx24',
            sync: {
              syncedAt: '2026-11-29T00:00:00.000Z',
              imageCount: 0,
              videoCount: 0,
              chatCount: 0,
              durationMs: 1,
              trigger: 'manual',
            },
            previous: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    await expect(api.syncModels('openrouter')).rejects.toMatchObject({
      code: 'provider_changed',
      status: 409,
      retryable: false,
    });
  });
});

describe('provider key client transport', () => {
  it('sends the provider first and the key second when setting a provider key', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ state: { status: 'configured', hint: 'sk-or-…abcd' } }, 201),
      );
    vi.stubGlobal('fetch', fetchMock);

    await api.setApiKey('apx24', 'client-test-key');

    const [path, init] = fetchMock.mock.calls[0]!;
    expect(path).toBe('/api/apikey');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      providerId: 'apx24',
      apiKey: 'client-test-key',
    });
  });

  it('keeps one-argument key writes compatible without serializing a provider ID', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ state: { status: 'configured', hint: 'sk-or-…abcd' } }, 201),
      );
    vi.stubGlobal('fetch', fetchMock);

    await api.setApiKey('legacy-client-key');

    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(String(init.body))).toEqual({ apiKey: 'legacy-client-key' });
  });

  it.each([undefined, ''])(
    'omits an absent or empty provider ID from key URLs (%s)',
    async (providerId) => {
      const fetchMock = vi
        .fn()
        .mockImplementation(async () => jsonResponse({ state: { status: 'not-configured' } }));
      vi.stubGlobal('fetch', fetchMock);
      const operations = [
        () => api.getApiKeyState(providerId),
        () => api.validateApiKey(providerId),
        () => api.removeApiKey(providerId),
      ];

      for (const operation of operations) {
        fetchMock.mockClear();
        await operation();
        const [path] = fetchMock.mock.calls[0]!;
        expect(path).toBe('/api/apikey');
      }
    },
  );

  it.each([
    ['GET', (providerId: string) => api.getApiKeyState(providerId)],
    ['PUT', (providerId: string) => api.validateApiKey(providerId)],
    ['DELETE', (providerId: string) => api.removeApiKey(providerId)],
  ] as const)('encodes the provider ID exactly once for %s key requests', async (method, call) => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => jsonResponse({ state: { status: 'not-configured' } }));
    vi.stubGlobal('fetch', fetchMock);
    const providerId = 'vendor/id?scope=one&x=two';

    await call(providerId);

    const [path, init] = fetchMock.mock.calls[0]!;
    const url = new URL(String(path), 'http://localhost');
    expect(url.pathname).toBe('/api/apikey');
    expect(url.searchParams.getAll('providerId')).toEqual([providerId]);
    expect(init.method ?? 'GET').toBe(method);
  });
});

describe('typed provider summaries', () => {
  it('returns ProviderSummary entries without widening provider contract fields', async () => {
    const providers: ProviderSummary[] = [
      {
        id: 'apx24',
        name: 'APX24',
        kind: 'apx24',
        baseUrl: 'https://api.apx24.ir/v1',
        builtIn: true,
        logo: '/providers/apx24.svg',
        videoContract: 'apx',
        configVersion: 1,
        active: true,
        keyState: { status: 'configured', hint: 'mock' },
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(jsonResponse({ providers, activeProviderId: 'apx24', mockMode: true })),
    );

    const result = await api.getProviders();

    expectTypeOf(result.providers).toEqualTypeOf<ProviderSummary[]>();
    expect(result.providers).toEqual(providers);
  });
});

describe('custom provider lifecycle client transport', () => {
  const provider: ProviderDefinition = {
    id: 'custom_11111111-1111-4111-8111-111111111111',
    name: 'Custom AI',
    kind: 'openai-compatible',
    baseUrl: 'https://api.example.com/v1',
    builtIn: false,
    logo: '/providers/custom.svg',
    videoContract: 'apx',
    configVersion: 1,
    createdAt: '2026-11-29T00:00:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z',
  };

  it('creates a custom provider with the exact path, method, and JSON body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ provider }, 201));
    vi.stubGlobal('fetch', fetchMock);
    const input: CustomProviderInput = {
      name: 'Custom AI',
      baseUrl: 'https://api.example.com',
    };

    const result = await api.createCustomProvider(input);

    const [path, init] = fetchMock.mock.calls[0]!;
    expect(path).toBe('/api/providers');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual(input);
    expectTypeOf(result.provider).toEqualTypeOf<ProviderDefinition>();
    expect(result.provider).toEqual(provider);
  });

  it('updates a custom provider with an encoded ID and typed patch body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ provider }));
    vi.stubGlobal('fetch', fetchMock);
    const providerId = 'custom/id?scope=one&x=two';
    const patch: CustomProviderPatch = {
      name: 'Renamed AI',
      baseUrl: 'https://new.example.com/v1',
    };

    const result = await api.updateCustomProvider(providerId, patch);

    const [path, init] = fetchMock.mock.calls[0]!;
    expect(path).toBe('/api/providers/custom%2Fid%3Fscope%3Done%26x%3Dtwo');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual(patch);
    expectTypeOf(result.provider).toEqualTypeOf<ProviderDefinition>();
  });

  it('deletes a custom provider with an encoded ID and no request body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const providerId = 'custom/id?scope=one&x=two';

    const result = await api.deleteCustomProvider(providerId);

    const [path, init] = fetchMock.mock.calls[0]!;
    expect(path).toBe('/api/providers/custom%2Fid%3Fscope%3Done%26x%3Dtwo');
    expect(init.method).toBe('DELETE');
    expect(init.body).toBeUndefined();
    expect(result).toEqual({ ok: true });
  });
});
