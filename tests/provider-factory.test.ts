import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenAICompatibleAdapter } from '@/lib/providers/openai-compatible-adapter';
import { createProviderClient } from '@/lib/providers/factory';
import { OpenRouterProviderAdapter } from '@/lib/providers/openrouter-adapter';
import { APX24_PROVIDER, HORMOUZ_PROVIDER, OPENROUTER_PROVIDER } from '@/lib/providers/registry';
import { HormouzAdapter } from '@/lib/providers/hormouz-adapter';
import type { ProviderDefinition } from '@/lib/providers/types';

const { safeFetch } = vi.hoisted(() => ({ safeFetch: vi.fn() }));

vi.mock('@/lib/server/ssrf', () => ({ ssrfSafeFetch: safeFetch }));

const defaultFetch = vi.fn();
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CUSTOM_PROVIDER: ProviderDefinition = {
  id: 'custom_example',
  name: 'Custom Example',
  kind: 'openai-compatible',
  baseUrl: 'https://api.example.com/v1',
  builtIn: false,
  logo: '/providers/custom.svg',
  videoContract: 'apx',
  configVersion: 1,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  safeFetch.mockReset();
  defaultFetch.mockReset();
  defaultFetch.mockRejectedValue(new Error('Unexpected default fetch'));
  vi.stubGlobal('fetch', defaultFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  safeFetch.mockReset();
  defaultFetch.mockReset();
});

describe('provider client factory transport selection', () => {
  it('constructs custom adapters that use only safe transport for provider API calls', async () => {
    safeFetch.mockResolvedValueOnce(json({ data: [] }));

    const client = createProviderClient(CUSTOM_PROVIDER, 'sk-custom-test');
    await expect(client.validateApiKey()).resolves.toEqual({ valid: true });

    expect(client).toBeInstanceOf(OpenAICompatibleAdapter);
    expect(client.definition).toBe(CUSTOM_PROVIDER);
    expect(String(safeFetch.mock.calls[0]![0])).toBe('https://api.example.com/v1/models');
    const init = safeFetch.mock.calls[0]![1];
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer sk-custom-test');
    expect(init.redirect).toBe('manual');
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('injects safe transport into both custom API and remote-image requests', async () => {
    safeFetch
      .mockResolvedValueOnce(json({ data: [{ url: 'https://media.example.com/generated.png' }] }))
      .mockResolvedValueOnce(new Response(PNG, { headers: { 'Content-Type': 'image/png' } }));

    const client = createProviderClient(CUSTOM_PROVIDER, 'sk-custom-test');
    await expect(
      client.generateImage('image-model', { prompt: 'a cat' }, 'images'),
    ).resolves.toMatchObject({
      images: [{ url: `data:image/png;base64,${PNG.toString('base64')}` }],
    });

    expect(safeFetch.mock.calls.map((call) => String(call[0]))).toEqual([
      'https://api.example.com/v1/images/generations',
      'https://media.example.com/generated.png',
    ]);
    expect(new Headers(safeFetch.mock.calls[1]![1].headers).has('Authorization')).toBe(false);
    expect(safeFetch.mock.calls[1]![1].redirect).toBe('manual');
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('injects safe transport into custom direct and authenticated video downloads', async () => {
    safeFetch
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])))
      .mockResolvedValueOnce(new Response(new Uint8Array([4, 5, 6])));
    const client = createProviderClient(CUSTOM_PROVIDER, 'sk-custom-test');

    await expect(client.downloadVideo('https://media.example.com/video.mp4')).resolves.toEqual(
      Buffer.from([1, 2, 3]),
    );
    await expect(client.downloadVideoContent('job-1', { model: 'video-model' })).resolves.toEqual(
      Buffer.from([4, 5, 6]),
    );

    expect(safeFetch.mock.calls.map((call) => String(call[0]))).toEqual([
      'https://media.example.com/video.mp4',
      'https://api.example.com/v1/videos/job-1/content?model=video-model',
    ]);
    expect(safeFetch.mock.calls[0]![1].redirect).toBe('manual');
    expect(new Headers(safeFetch.mock.calls[0]![1].headers).has('Authorization')).toBe(false);
    expect(safeFetch.mock.calls[1]![1].redirect).toBe('manual');
    expect(new Headers(safeFetch.mock.calls[1]![1].headers).get('Authorization')).toBe(
      'Bearer sk-custom-test',
    );
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('keeps OpenRouter on default fetch', async () => {
    defaultFetch.mockResolvedValueOnce(json({ data: { label: 'openrouter-key' } }));

    const client = createProviderClient(OPENROUTER_PROVIDER, 'sk-or-test');
    await expect(client.validateApiKey()).resolves.toMatchObject({
      valid: true,
      label: 'openrouter-key',
    });

    expect(client).toBeInstanceOf(OpenRouterProviderAdapter);
    expect(String(defaultFetch.mock.calls[0]![0])).toBe('https://openrouter.ai/api/v1/key');
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it('keeps APX24 on default fetch for API and content requests', async () => {
    defaultFetch
      .mockResolvedValueOnce(json({ data: [] }))
      .mockResolvedValueOnce(new Response(new Uint8Array([7])));
    const client = createProviderClient(APX24_PROVIDER, 'sk-apx-test');

    await expect(client.validateApiKey()).resolves.toEqual({ valid: true });
    await expect(client.downloadVideoContent('job-1', { model: 'video-model' })).resolves.toEqual(
      Buffer.from([7]),
    );

    expect(defaultFetch.mock.calls.map((call) => String(call[0]))).toEqual([
      'https://api.apx24.ir/v1/models',
      'https://api.apx24.ir/v1/videos/job-1/content?model=video-model',
    ]);
    expect(defaultFetch.mock.calls[1]![1].redirect).toBe('manual');
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it('keeps Hormouz on default fetch and selects its predictions adapter', async () => {
    defaultFetch.mockResolvedValueOnce(json({ object: 'list', data: [] }));

    const client = createProviderClient(HORMOUZ_PROVIDER, 'ng-hormouz-test');
    await expect(client.validateApiKey()).resolves.toEqual({ valid: true });

    expect(client).toBeInstanceOf(HormouzAdapter);
    expect(String(defaultFetch.mock.calls[0]![0])).toBe(
      'https://api.hormouz.net/v1/models?api_shape=chat_completions',
    );
    expect(new Headers(defaultFetch.mock.calls[0]![1].headers).get('Authorization')).toBe(
      'Bearer ng-hormouz-test',
    );
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it('does not safe-inject a built-in openai-compatible definition', () => {
    const definition: ProviderDefinition = {
      ...OPENROUTER_PROVIDER,
      id: 'builtin-openai-compatible',
      kind: 'openai-compatible',
    };

    expect(() => createProviderClient(definition, '')).toThrowError(
      expect.objectContaining({ code: 'provider_unavailable', httpStatus: 503 }),
    );
    expect(safeFetch).not.toHaveBeenCalled();
    expect(defaultFetch).not.toHaveBeenCalled();
  });
});
