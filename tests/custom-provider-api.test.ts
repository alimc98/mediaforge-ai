import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetDbCacheForTests, customProviderRepo, settingsRepo } from '@/lib/server/db';
import { credentialStore } from '@/lib/server/credentials';
import { logger } from '@/lib/server/logger';
import { GET as getProviders, POST as postProvider } from '@/app/api/providers/route';
import { DELETE as deleteProvider, PATCH as patchProvider } from '@/app/api/providers/[id]/route';
import { PATCH as patchSettings } from '@/app/api/settings/route';
import { POST as postApiKey } from '@/app/api/apikey/route';
import { GET as getHealth } from '@/app/api/health/route';

vi.mock('@/lib/server/ssrf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/server/ssrf')>();
  return {
    ...actual,
    validateCustomBaseUrl: vi.fn(async (raw: string) => actual.normalizeCustomBaseUrl(raw)),
  };
});

vi.mock('@/lib/server/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const UNKNOWN_ID = 'custom_22222222-2222-4222-8222-222222222222';
const FABRICATED_KEY = 'sk-task4-api-fabricated-1234';

let tempDir: string;
let dataDir: string;
let mediaDir: string;

function dbFile(): string {
  return path.join(dataDir, 'mediaforge.json');
}

function postRaw(body: string): Request {
  return new Request('http://localhost/api/providers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
}

function patchRequest(id: string, body: unknown): Request {
  return new Request(`http://localhost/api/providers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function deleteRequest(id: string): Request {
  return new Request(`http://localhost/api/providers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

function routeContext(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediaforge-custom-provider-api-'));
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

describe('custom provider CRUD API', () => {
  it('POST returns 201 without activating the provider and GET includes it with exactly one active entry', async () => {
    const createResponse = await postProvider(
      postRaw(JSON.stringify({ name: '  Custom AI  ', baseUrl: 'https://api.example.com/v1/v1/' })),
    );
    const createText = await createResponse.text();
    const createBody = JSON.parse(createText);

    expect(createResponse.status).toBe(201);
    expect(createBody.provider).toMatchObject({
      name: 'Custom AI',
      baseUrl: 'https://api.example.com/v1',
      kind: 'openai-compatible',
      builtIn: false,
      configVersion: 1,
    });
    expect(createBody.provider.id).toMatch(/^custom_[0-9a-f-]{36}$/);
    expect(createBody.provider).not.toHaveProperty('apiKey');
    expect(settingsRepo.get().activeProviderId).toBe('openrouter');

    const providerId = createBody.provider.id as string;
    credentialStore.setApiKey(providerId, FABRICATED_KEY);
    settingsRepo.update({ activeProviderId: providerId });

    const listResponse = await getProviders();
    const listText = await listResponse.text();
    const listBody = JSON.parse(listText);

    expect(listResponse.status).toBe(200);
    expect(listBody.activeProviderId).toBe(providerId);
    expect(listBody.providers.map((provider: { id: string }) => provider.id)).toEqual([
      'openrouter',
      'apx24',
      'hormouz',
      'bananaai',
      providerId,
    ]);
    expect(listBody.providers.filter((provider: { active: boolean }) => provider.active)).toEqual([
      expect.objectContaining({ id: providerId, active: true }),
    ]);
    expect(
      listBody.providers.find((provider: { id: string }) => provider.id === providerId),
    ).toMatchObject({
      builtIn: false,
      keyState: { status: 'configured' },
    });
    for (const provider of listBody.providers) {
      expect(provider).not.toHaveProperty('apiKey');
      expect(provider).not.toHaveProperty('credentials');
    }
    expect(createText).not.toContain(FABRICATED_KEY);
    expect(listText).not.toContain(FABRICATED_KEY);
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(FABRICATED_KEY);
  });

  it.each([
    ['malformed JSON', '{'],
    ['missing fields', '{}'],
    ['blank name', JSON.stringify({ name: '   ', baseUrl: 'https://api.example.com/v1' })],
    ['blank Base URL', JSON.stringify({ name: 'AI', baseUrl: '   ' })],
    [
      'secret fields',
      JSON.stringify({ name: 'AI', baseUrl: 'https://api.example.com/v1', apiKey: FABRICATED_KEY }),
    ],
    [
      'overlong name',
      JSON.stringify({ name: 'x'.repeat(81), baseUrl: 'https://api.example.com/v1' }),
    ],
  ])('rejects %s with the standard invalid_input envelope', async (_label, body) => {
    const response = await postProvider(postRaw(body));
    const responseBody = await response.json();

    expect(response.status).toBe(400);
    expect(responseBody.error).toEqual(
      expect.objectContaining({
        code: 'invalid_input',
        message: expect.any(String),
        userMessage: expect.any(String),
        retryable: false,
      }),
    );
    expect(customProviderRepo.list()).toEqual([]);
    expect(JSON.stringify(responseBody)).not.toContain(FABRICATED_KEY);
  });

  it('returns unsafe_provider_url for a syntactically valid but disallowed Base URL', async () => {
    const response = await postProvider(
      postRaw(JSON.stringify({ name: 'Unsafe AI', baseUrl: 'http://127.0.0.1:8080/v1' })),
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toMatchObject({ code: 'unsafe_provider_url', retryable: false });
    expect(customProviderRepo.list()).toEqual([]);
  });

  it.each(['openrouter', 'apx24', 'hormouz', 'bananaai'])(
    'PATCH and DELETE reject built-in %s without changing persisted state',
    async (providerId) => {
      settingsRepo.update({ activeProviderId: providerId });
      const before = fs.readFileSync(dbFile());

      const patchResponse = await patchProvider(
        patchRequest(providerId, { name: 'Changed' }),
        routeContext(providerId),
      );
      const patchBody = await patchResponse.json();
      const deleteResponse = await deleteProvider(
        deleteRequest(providerId),
        routeContext(providerId),
      );
      const deleteBody = await deleteResponse.json();

      expect(patchResponse.status).toBe(400);
      expect(patchBody.error.code).toBe('immutable_provider');
      expect(deleteResponse.status).toBe(400);
      expect(deleteBody.error.code).toBe('immutable_provider');
      expect(fs.readFileSync(dbFile())).toEqual(before);
    },
  );

  it('rejects malformed route IDs before body handling', async () => {
    const patchResponse = await patchProvider(
      patchRequest('OpenRouter', { name: 'Changed' }),
      routeContext('OpenRouter'),
    );
    const deleteResponse = await deleteProvider(
      deleteRequest('OpenRouter'),
      routeContext('OpenRouter'),
    );

    for (const response of [patchResponse, deleteResponse]) {
      const body = await response.json();
      expect(response.status).toBe(400);
      expect(body.error.code).toBe('invalid_input');
    }
  });

  it('returns not_found for unknown custom provider PATCH and DELETE', async () => {
    const patchResponse = await patchProvider(
      patchRequest(UNKNOWN_ID, { name: 'Missing' }),
      routeContext(UNKNOWN_ID),
    );
    const deleteResponse = await deleteProvider(
      deleteRequest(UNKNOWN_ID),
      routeContext(UNKNOWN_ID),
    );

    expect(patchResponse.status).toBe(404);
    expect((await patchResponse.json()).error.code).toBe('not_found');
    expect(deleteResponse.status).toBe(404);
    expect((await deleteResponse.json()).error.code).toBe('not_found');
  });

  it('PATCH updates safe definitions and DELETE removes the custom provider and credential', async () => {
    const createResponse = await postProvider(
      postRaw(JSON.stringify({ name: 'Original AI', baseUrl: 'https://api.example.com/v1' })),
    );
    const created = (await createResponse.json()).provider as { id: string; configVersion: number };
    credentialStore.setApiKey(created.id, FABRICATED_KEY);

    const nameResponse = await patchProvider(
      patchRequest(created.id, { name: 'Renamed AI' }),
      routeContext(created.id),
    );
    const nameText = await nameResponse.text();
    const nameBody = JSON.parse(nameText);
    expect(nameResponse.status).toBe(200);
    expect(nameBody.provider).toMatchObject({ name: 'Renamed AI', configVersion: 1 });
    expect(nameBody.provider).not.toHaveProperty('apiKey');

    const urlResponse = await patchProvider(
      patchRequest(created.id, { baseUrl: 'https://new.example.com/' }),
      routeContext(created.id),
    );
    const urlBody = await urlResponse.json();
    expect(urlResponse.status).toBe(200);
    expect(urlBody.provider).toMatchObject({
      baseUrl: 'https://new.example.com/v1',
      configVersion: 2,
    });

    const deleteResponse = await deleteProvider(
      deleteRequest(created.id),
      routeContext(created.id),
    );
    expect(deleteResponse.status).toBe(200);
    expect(await deleteResponse.json()).toEqual({ ok: true });
    expect(credentialStore.getApiKey(created.id)).toBeNull();
    expect(customProviderRepo.get(created.id)).toBeUndefined();
    expect(nameText).not.toContain(FABRICATED_KEY);

    const listBody = await (await getProviders()).json();
    expect(listBody.providers.some((provider: { id: string }) => provider.id === created.id)).toBe(
      false,
    );
  });

  it('allows selecting and keying a custom provider through provider-aware APIs', async () => {
    const createResponse = await postProvider(
      postRaw(JSON.stringify({ name: 'Selectable AI', baseUrl: 'https://api.example.com/v1' })),
    );
    const created = (await createResponse.json()).provider as { id: string };

    const settingsResponse = await patchSettings(
      new Request('http://localhost/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          activeProviderId: created.id,
          providerPreferences: { [created.id]: { assistantModel: 'vendor/custom-assistant' } },
        }),
      }),
    );
    const settingsBody = await settingsResponse.json();
    expect(settingsResponse.status).toBe(200);
    expect(settingsBody.settings.activeProviderId).toBe(created.id);
    expect(settingsBody.settings.providerPreferences[created.id]).toEqual({
      assistantModel: 'vendor/custom-assistant',
    });

    const keyResponse = await postApiKey(
      new Request('http://localhost/api/apikey', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId: created.id, apiKey: FABRICATED_KEY }),
      }),
    );
    const keyText = await keyResponse.text();
    const keyBody = JSON.parse(keyText);
    expect(keyResponse.status).toBe(201);
    expect(keyBody.state.status).toBe('configured');
    expect(keyText).not.toContain(FABRICATED_KEY);
    expect(credentialStore.getApiKey(created.id)).toBe(FABRICATED_KEY);
    expect(JSON.stringify(vi.mocked(logger.info).mock.calls)).not.toContain(FABRICATED_KEY);

    const healthResponse = await getHealth();
    const healthBody = await healthResponse.json();
    expect(healthResponse.status).toBe(200);
    expect(healthBody).toMatchObject({
      providerId: created.id,
      apiKeyConfigured: true,
      mockMode: false,
    });
  });

  it('DELETE returns provider_in_use while the custom provider is active', async () => {
    const createResponse = await postProvider(
      postRaw(JSON.stringify({ name: 'Active AI', baseUrl: 'https://api.example.com/v1' })),
    );
    const created = (await createResponse.json()).provider as { id: string };
    settingsRepo.update({ activeProviderId: created.id });

    const response = await deleteProvider(deleteRequest(created.id), routeContext(created.id));
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error).toMatchObject({ code: 'provider_in_use', retryable: false });
    expect(customProviderRepo.get(created.id)).toBeDefined();
    expect(settingsRepo.get().activeProviderId).toBe(created.id);
  });
});
