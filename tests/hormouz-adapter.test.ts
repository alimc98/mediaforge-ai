import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HormouzAdapter } from '@/lib/providers/hormouz-adapter';
import { HORMOUZ_PROVIDER } from '@/lib/providers/registry';
import { AppError } from '@/lib/server/errors';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const fetchMock = vi.fn();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function chatModels(): unknown {
  return {
    object: 'list',
    data: [
      {
        object: 'model',
        id: 'openai/gpt-4o',
        created: 1704067200,
        owned_by: 'hormouz',
        name: 'GPT-4o',
        provider: 'hormouz',
        api_shape: 'chat_completions',
        tasks: ['chat'],
        apis: ['chat'],
        modality: ['text'],
        context_length: 128000,
      },
    ],
  };
}

function adapter(): HormouzAdapter {
  return new HormouzAdapter('ng-test', HORMOUZ_PROVIDER, fetchMock);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('HormouzAdapter catalog', () => {
  it('merges public chat models with the curated image and video catalog', async () => {
    fetchMock.mockResolvedValueOnce(json(chatModels()));

    const catalog = await adapter().loadCatalog();

    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'https://api.hormouz.net/v1/models?api_shape=chat_completions',
    );
    expect(fetchMock.mock.calls[0]![1].headers.Authorization).toBe('Bearer ng-test');
    expect(catalog.counts).toEqual({ image: 24, video: 2, chat: 1 });
    // Utility/editing models (upscalers, background remover) are excluded:
    // their required inputs are not publicly documented, so exposing them
    // as text-to-image would produce failing paid requests.
    expect(
      catalog.capabilities.find((c) => c.id === '851-labs/background-remover'),
    ).toBeUndefined();

    const chat = catalog.capabilities.find((c) => c.id === 'openai/gpt-4o');
    expect(chat).toMatchObject({
      supportsImageGeneration: false,
      supportsVideoGeneration: false,
      provider: 'hormouz',
    });

    const image = catalog.capabilities.find((c) => c.id === 'black-forest-labs/flux-schnell');
    expect(image).toMatchObject({
      supportsImageGeneration: true,
      supportsVideoGeneration: false,
      isDedicatedImageModel: true,
      provider: 'hormouz',
      supportedGenerationTypes: ['text-to-image'],
    });

    const video = catalog.capabilities.find((c) => c.id === 'bytedance/seedance-2.0');
    expect(video).toMatchObject({
      supportsVideoGeneration: true,
      supportsTextInput: true,
      supportsImageInput: false,
      supportedGenerationTypes: ['text-to-video'],
    });
  });
});

describe('HormouzAdapter key validation', () => {
  it('reports an invalid key on 401 without throwing', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }, 401),
    );
    await expect(adapter().validateApiKey()).resolves.toEqual({ valid: false });
  });
});

describe('HormouzAdapter image generation', () => {
  it('creates a prediction, polls to succeeded, and returns the mirrored asset as a data URL', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({ id: 'pred-1', version: 'black-forest-labs/flux-schnell', status: 'starting' }),
      )
      .mockResolvedValueOnce(json({ id: 'pred-1', status: 'processing' }))
      .mockResolvedValueOnce(
        json({
          id: 'pred-1',
          status: 'succeeded',
          assets: [
            {
              id: 'asset-1',
              url: 'https://api.hormouz.net/v1/assets/asset-1',
              mime_type: 'image/png',
              size: PNG.length,
            },
          ],
        }),
      )
      .mockResolvedValueOnce(new Response(PNG, { headers: { 'Content-Type': 'image/png' } }));

    const pending = adapter().generateImage(
      'black-forest-labs/flux-schnell',
      { model: 'black-forest-labs/flux-schnell', prompt: 'a sunset' },
      'images',
    );
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(result).toMatchObject({
      provider: 'hormouz',
      images: [{ url: `data:image/png;base64,${PNG.toString('base64')}` }],
    });

    const createCall = fetchMock.mock.calls[0]!;
    expect(String(createCall[0])).toBe('https://api.hormouz.net/v1/predictions');
    expect(createCall[1].method).toBe('POST');
    const sent = JSON.parse(String(createCall[1].body));
    expect(sent.version).toBe('black-forest-labs/flux-schnell');
    expect(sent.input).toEqual({ prompt: 'a sunset' });
    expect(sent.input.model).toBeUndefined();

    const assetCall = fetchMock.mock.calls[3]!;
    expect(String(assetCall[0])).toBe('https://api.hormouz.net/v1/assets/asset-1');
    expect(assetCall[1].headers.Authorization).toBe('Bearer ng-test');
  });

  it('fails with a provider error when the prediction fails', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: 'pred-2', status: 'starting' }))
      .mockResolvedValueOnce(
        json({
          id: 'pred-2',
          status: 'failed',
          error: 'content policy',
          error_code: 'content_policy_violation',
        }),
      );

    const pending = adapter().generateImage(
      'black-forest-labs/flux-schnell',
      { prompt: 'x' },
      'images',
    );
    const assertion = expect(pending).rejects.toBeInstanceOf(AppError);
    await vi.runAllTimersAsync();
    await assertion;
  });
});

describe('HormouzAdapter video jobs', () => {
  it('creates a video prediction with prompt-only input', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: 'pred-v1', status: 'starting' }));

    const handle = await adapter().createVideoJob({
      model: 'bytedance/seedance-2.0',
      prompt: 'waves at dusk',
    });

    expect(handle).toEqual({ jobId: 'pred-v1', status: 'queued' });
    const sent = JSON.parse(String(fetchMock.mock.calls[0]![1].body));
    expect(sent).toEqual({ version: 'bytedance/seedance-2.0', input: { prompt: 'waves at dusk' } });
  });

  it('maps a single poll: processing, completed with asset URLs, and failed', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: 'p', status: 'processing' }))
      .mockResolvedValueOnce(
        json({
          id: 'p',
          status: 'succeeded',
          assets: [{ id: 'a', url: 'https://api.hormouz.net/v1/assets/a' }],
        }),
      )
      .mockResolvedValueOnce(json({ id: 'p', status: 'succeeded', assets: [] }))
      .mockResolvedValueOnce(json({ id: 'p', status: 'canceled' }))
      .mockResolvedValueOnce(json({ id: 'p', status: 'failed', error: 'boom' }));

    const client = adapter();
    await expect(client.getVideoJob('p')).resolves.toMatchObject({ status: 'processing' });
    await expect(client.getVideoJob('p')).resolves.toEqual({
      status: 'completed',
      videoUrl: 'https://api.hormouz.net/v1/assets/a',
      videoUrls: ['https://api.hormouz.net/v1/assets/a'],
    });
    // succeeded but the mirror has not populated assets yet → keep processing
    await expect(client.getVideoJob('p')).resolves.toMatchObject({ status: 'processing' });
    await expect(client.getVideoJob('p')).resolves.toMatchObject({ status: 'cancelled' });
    await expect(client.getVideoJob('p')).resolves.toMatchObject({
      status: 'failed',
      error: 'boom',
    });

    // one HTTP GET per poll — no internal blocking loop
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('downloads an asset for video content without an internal polling loop', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({
          id: 'p',
          status: 'succeeded',
          assets: [{ id: 'asset-9', url: 'https://api.hormouz.net/v1/assets/asset-9' }],
        }),
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([7, 8, 9])));

    await expect(adapter().downloadVideoContent('p', { index: 0 })).resolves.toEqual(
      Buffer.from([7, 8, 9]),
    );
    expect(String(fetchMock.mock.calls[1]![0])).toBe('https://api.hormouz.net/v1/assets/asset-9');
  });

  it('never sends the Bearer key to a provider-returned asset on a foreign host', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({
          id: 'p',
          status: 'succeeded',
          assets: [{ id: 'asset-x', url: 'https://attacker.example/steal.mp4' }],
        }),
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([5])));

    await adapter().downloadVideoContent('p', { index: 0 });

    expect(String(fetchMock.mock.calls[1]![0])).toBe('https://attacker.example/steal.mp4');
    expect(fetchMock.mock.calls[1]![1].headers?.Authorization).toBeUndefined();
  });

  it('sends the Bearer key only to Hormouz hosts when downloading a returned URL', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(new Uint8Array([1])))
      .mockResolvedValueOnce(new Response(new Uint8Array([2])));

    const client = adapter();
    await client.downloadVideo('https://cdn.other-host.example/video.mp4');
    await client.downloadVideo('https://api.hormouz.net/v1/assets/a1');

    expect(fetchMock.mock.calls[0]![1].headers?.Authorization).toBeUndefined();
    expect(fetchMock.mock.calls[0]![1].redirect).toBe('manual');
    expect(fetchMock.mock.calls[1]![1].headers.Authorization).toBe('Bearer ng-test');
  });
});
