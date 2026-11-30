import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BananaAiAdapter } from '@/lib/providers/bananaai-adapter';
import { BANANAAI_PROVIDER } from '@/lib/providers/registry';
import { AppError } from '@/lib/server/errors';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const fetchMock = vi.fn();

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function binary(bytes: Buffer): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { 'Content-Type': 'image/png' },
  });
}

function adapter(): BananaAiAdapter {
  return new BananaAiAdapter('bn-test-key', BANANAAI_PROVIDER, fetchMock);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('BananaAiAdapter key validation', () => {
  it('validates the key against the read-only account endpoint with Bearer auth', async () => {
    fetchMock.mockResolvedValueOnce(json({ credits: 10, plan: 'creator' }));

    await expect(adapter().validateApiKey()).resolves.toEqual({ valid: true });

    expect(String(fetchMock.mock.calls[0]![0])).toBe('https://api.bananaai.ir/api/v1/account');
    expect(fetchMock.mock.calls[0]![1].headers.Authorization).toBe('Bearer bn-test-key');
  });

  it('sends the key only to the current API host when downloading media', async () => {
    fetchMock.mockResolvedValueOnce(binary(PNG));

    expect(BANANAAI_PROVIDER.baseUrl).toBe('https://api.bananaai.ir/api/v1');
    await adapter().downloadVideo('https://evil.example.com/v.mp4');

    expect(fetchMock.mock.calls[0]![1].headers).toBeUndefined();
  });

  it('reports an invalid key when the API rejects it', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: 'invalid_api_key' } }, 401));

    await expect(adapter().validateApiKey()).resolves.toEqual({ valid: false });
  });
});

describe('BananaAiAdapter catalog', () => {
  it('lists the documented image and video models and no chat models', async () => {
    const catalog = await adapter().loadCatalog();

    expect(catalog.counts).toEqual({ image: 21, video: 17, chat: 0 });
    const ids = catalog.capabilities.map((c) => c.id);
    expect(ids).toContain('nano-banana-2');
    expect(ids).toContain('veo-3.1');
    // Image-to-video-only and reference-based models are excluded in this phase.
    expect(ids).not.toContain('kling-3.0');
    expect(ids).not.toContain('gemini-omni-video');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('marks image models as dedicated image models with documented resolution tiers', async () => {
    const catalog = await adapter().loadCatalog();
    const farsi = catalog.capabilities.find((c) => c.id === 'nano-banana-2');

    expect(farsi).toMatchObject({
      provider: 'bananaai',
      supportsImageGeneration: true,
      supportsVideoGeneration: false,
      isDedicatedImageModel: true,
      supportsReferenceImages: true,
      supportedGenerationTypes: ['text-to-image', 'image-to-image'],
      supportedResolutions: ['1K', '2K', '4K'],
    });
  });

  it('exposes video durations from the documented ranges', async () => {
    const catalog = await adapter().loadCatalog();
    const wan = catalog.capabilities.find((c) => c.id === 'wan-3');

    expect(wan).toMatchObject({
      supportsVideoGeneration: true,
      supportsImageInput: false,
      supportsFirstFrame: false,
      supportedGenerationTypes: ['text-to-video'],
      supportedDurations: expect.arrayContaining([2, 30]),
    });
    expect(wan!.supportedDurations).toHaveLength(29);
  });
});

describe('BananaAiAdapter image generation', () => {
  it('posts the documented body, polls the task, and returns the image as a data URL', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: 'task_1', status: 'pending', credits_reserved: 12 }))
      .mockResolvedValueOnce(json({ id: 'task_1', status: 'processing' }))
      .mockResolvedValueOnce(
        json({ id: 'task_1', status: 'completed', images: ['https://api.bananaai.ir/out/a.png'] }),
      )
      .mockResolvedValueOnce(binary(PNG));

    const pending = adapter().generateImage(
      'nano-banana-2',
      { model: 'nano-banana-2', prompt: 'a red fox', aspect_ratio: '9:16', resolution: '2K' },
      'images',
    );
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'https://api.bananaai.ir/api/v1/images/generations',
    );
    expect(fetchMock.mock.calls[0]![1].method).toBe('POST');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({
      model: 'nano-banana-2',
      prompt: 'a red fox',
      image_size: '9:16',
      resolution: '2K',
    });
    expect(String(fetchMock.mock.calls[1]![0])).toBe('https://api.bananaai.ir/api/v1/tasks/task_1');
    expect(result.images).toHaveLength(1);
    expect(result.images[0]!.url).toBe(`data:image/png;base64,${PNG.toString('base64')}`);
    expect(result.provider).toBe('bananaai');
  });

  it('routes requests with reference URLs to /images/edits with image_urls', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: 'task_edit', status: 'pending' }))
      .mockResolvedValueOnce(
        json({
          id: 'task_edit',
          status: 'completed',
          images: ['https://api.bananaai.ir/out/e.png'],
        }),
      )
      .mockResolvedValueOnce(binary(PNG));

    const pending = adapter().generateImage(
      'nano-banana-2',
      {
        model: 'nano-banana-2',
        prompt: 'watercolor',
        aspect_ratio: '1:1',
        resolution: '2K',
        image_urls: ['https://storage.example.com/references/run/a.png'],
      },
      'images',
    );
    await vi.runAllTimersAsync();
    await pending;

    expect(String(fetchMock.mock.calls[0]![0])).toBe('https://api.bananaai.ir/api/v1/images/edits');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({
      model: 'nano-banana-2',
      prompt: 'watercolor',
      image_urls: ['https://storage.example.com/references/run/a.png'],
      image_size: '1:1',
      resolution: '2K',
    });
  });

  it('rejects chat-mode requests and unknown image models before any network call', async () => {
    await expect(adapter().generateImage('nano-banana-2', {}, 'chat')).rejects.toBeInstanceOf(
      AppError,
    );
    await expect(adapter().generateImage('nope', {}, 'images')).rejects.toMatchObject({
      code: 'unsupported_parameter',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails clearly when a completed task contains no image', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: 'task_2', status: 'pending' }))
      .mockResolvedValueOnce(json({ id: 'task_2', status: 'completed', images: [] }));

    const pending = adapter().generateImage('nano-banana-2', { prompt: 'x' }, 'images');
    const assertion = expect(pending).rejects.toMatchObject({ code: 'no_image_output' });
    await vi.runAllTimersAsync();
    await assertion;
  });

  it('surfaces a failed task with its provider error and no image download', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: 'task_3', status: 'pending' }))
      .mockResolvedValueOnce(json({ id: 'task_3', status: 'failed', error: 'nsfw' }));

    const pending = adapter().generateImage('nano-banana-2', { prompt: 'x' }, 'images');
    const assertion = expect(pending).rejects.toMatchObject({ code: 'provider_error' });
    await vi.runAllTimersAsync();
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('BananaAiAdapter video generation', () => {
  it('routes image-to-video requests to /videos/image-to-video with image_urls', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: 'vid_i2v', status: 'pending' }));

    await adapter().createVideoJob({
      model: 'grok-imagine-video',
      prompt: 'orbit the product',
      duration: 8,
      resolution: '720p',
      aspectRatio: 'auto',
      firstFrame: { url: 'https://storage.example.com/references/run/f.png' },
    } as never);

    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'https://api.bananaai.ir/api/v1/videos/image-to-video',
    );
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toMatchObject({
      model: 'grok-imagine-video',
      image_urls: ['https://storage.example.com/references/run/f.png'],
    });
  });

  it('creates a video task and maps a pending task to queued', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: 'vid_1', status: 'pending' }));

    const handle = await adapter().createVideoJob({
      model: 'grok-imagine-video',
      prompt: 'waves',
      duration: 8,
      resolution: '720p',
      aspectRatio: '9:16',
    });

    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'https://api.bananaai.ir/api/v1/videos/generations',
    );
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({
      model: 'grok-imagine-video',
      prompt: 'waves',
      duration: 8,
      resolution: '720p',
      aspect_ratio: '9:16',
    });
    expect(handle).toEqual({ jobId: 'vid_1', status: 'queued' });
  });

  it('maps a completed task to a completed video status with its URLs', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ id: 'vid_1', status: 'completed', videos: ['https://api.bananaai.ir/out/v.mp4'] }),
    );

    await expect(adapter().getVideoJob('vid_1')).resolves.toEqual({
      status: 'completed',
      videoUrl: 'https://api.bananaai.ir/out/v.mp4',
      videoUrls: ['https://api.bananaai.ir/out/v.mp4'],
    });
  });

  it('maps a failed task to a failed video status with the provider error', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: 'vid_2', status: 'failed', error: 'timeout' }));

    await expect(adapter().getVideoJob('vid_2')).resolves.toEqual({
      status: 'failed',
      error: 'timeout',
    });
  });

  it('forwards generate_audio only for Seedance 2.0', async () => {
    fetchMock.mockResolvedValueOnce(json({ id: 'vid_3', status: 'pending' }));

    await adapter().createVideoJob({
      model: 'wan-3',
      prompt: 'x',
      audio: true,
    });

    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).not.toHaveProperty('generate_audio');
  });
});

describe('BananaAiAdapter HTTP errors', () => {
  it('maps a 429 response to a retryable rate-limit error without sending a second request', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ error: { code: 'rate_limit_exceeded' } }, 429, { 'Retry-After': '12' }),
    );

    await expect(adapter().getVideoJob('vid_4')).rejects.toBeInstanceOf(AppError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps a 403 response to the auth error taxonomy used by the shared error handler', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: 'revoked_api_key' } }, 403));

    await expect(adapter().createVideoJob({ model: 'wan-3', prompt: 'x' })).rejects.toMatchObject({
      code: 'invalid_api_key',
    });
  });
});
