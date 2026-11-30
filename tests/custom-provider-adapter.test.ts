import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenRouterClient } from '@/lib/openrouter/client';
import { OpenAICompatibleAdapter } from '@/lib/providers/openai-compatible-adapter';
import type { FetchImplementation, ProviderDefinition } from '@/lib/providers/types';
import { AppError } from '@/lib/server/errors';
import { logger } from '@/lib/server/logger';

const BASE_URL = 'https://api.example.com/v1';
const API_KEY = 'sk-custom-test';
const REMOTE_IMAGE = 'https://media.example.com/generated.png';
const MAX_REMOTE_IMAGE_BYTES = 15 * 1024 * 1024;

const CUSTOM_PROVIDER: ProviderDefinition = {
  id: 'custom_example',
  name: 'Custom Example',
  kind: 'openai-compatible',
  baseUrl: BASE_URL,
  builtIn: false,
  logo: '/providers/custom.svg',
  videoContract: 'apx',
  configVersion: 1,
};

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0, 0, 0, 0]),
  Buffer.from('WEBP'),
  Buffer.from([0]),
]);

const fetchSpy = vi.fn();
const defaultFetch = vi.fn();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function adapter(fetchImpl: FetchImplementation = fetchSpy): OpenAICompatibleAdapter {
  return new OpenAICompatibleAdapter(
    new OpenRouterClient(API_KEY, BASE_URL, fetchImpl),
    CUSTOM_PROVIDER,
    fetchImpl,
  );
}

function providerImageResponse(url = REMOTE_IMAGE): Response {
  return json({ data: [{ url }] });
}

beforeEach(() => {
  fetchSpy.mockReset();
  defaultFetch.mockReset();
  defaultFetch.mockRejectedValue(new Error('Unexpected default fetch'));
  vi.stubGlobal('fetch', defaultFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchSpy.mockReset();
  defaultFetch.mockReset();
});

describe('custom OpenAI-compatible API transport', () => {
  it('keeps AppError codes from the injected transport instead of mapping them to network_error', async () => {
    fetchSpy.mockRejectedValueOnce(AppError.timeout('Provider request was aborted.'));

    await expect(
      new OpenRouterClient(API_KEY, BASE_URL, fetchSpy).validateApiKey(),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('validates /models through the injected transport with auth and manual redirects', async () => {
    fetchSpy.mockResolvedValueOnce(json({ data: [] }));

    await expect(adapter().validateApiKey()).resolves.toEqual({ valid: true });

    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(String(fetchSpy.mock.calls[0]![0])).toBe(`${BASE_URL}/models`);
    const init = fetchSpy.mock.calls[0]![1];
    expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${API_KEY}`);
    expect(init.redirect).toBe('manual');
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('posts chat completions through the injected transport with auth and manual redirects', async () => {
    fetchSpy.mockResolvedValueOnce(
      json({ choices: [{ message: { content: 'enhanced prompt' } }] }),
    );

    await expect(
      adapter().completeText([{ role: 'user', content: 'a cat' }], { model: 'chat-model' }),
    ).resolves.toMatchObject({ text: 'enhanced prompt' });

    expect(String(fetchSpy.mock.calls[0]![0])).toBe(`${BASE_URL}/chat/completions`);
    const init = fetchSpy.mock.calls[0]![1];
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${API_KEY}`);
    expect(init.redirect).toBe('manual');
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('caps JSON response bodies so a hostile provider cannot exhaust memory', async () => {
    fetchSpy.mockResolvedValueOnce(json({ data: [] }));

    await adapter().validateApiKey();

    const init = fetchSpy.mock.calls[0]![1];
    expect(init.maxBytes).toBeGreaterThan(0);
    expect(init.maxBytes).toBeLessThanOrEqual(16 * 1024 * 1024);
  });

  it('posts dedicated images through the injected transport with auth and manual redirects', async () => {
    fetchSpy.mockResolvedValueOnce(json({ data: [{ b64_json: PNG.toString('base64') }] }));

    await expect(
      adapter().generateImage('image-model', { prompt: 'a cat' }, 'images'),
    ).resolves.toMatchObject({
      images: [{ url: `data:image/png;base64,${PNG.toString('base64')}` }],
    });

    expect(String(fetchSpy.mock.calls[0]![0])).toBe(`${BASE_URL}/images/generations`);
    const init = fetchSpy.mock.calls[0]![1];
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${API_KEY}`);
    expect(init.redirect).toBe('manual');
    expect(defaultFetch).not.toHaveBeenCalled();
  });
});

describe('custom OpenAI-compatible capability gating', () => {
  it('defaults missing metadata and video name/modality-only models to chat-only', async () => {
    fetchSpy.mockResolvedValueOnce(
      json({
        data: [
          { id: 'plain-chat', name: 'Plain Chat' },
          {
            id: 'video',
            name: 'video',
            architecture: { input_modalities: ['text'], output_modalities: ['video'] },
          },
          {
            id: 'video-input-without-endpoint',
            name: 'Video Input Without Endpoint',
            architecture: { input_modalities: ['text'], output_modalities: ['video'] },
            apx: { video_image_input: 'input_reference' },
          },
        ],
      }),
    );

    const catalog = await adapter().loadCatalog();

    expect(catalog.counts).toEqual({ image: 0, video: 0, chat: 3 });
    expect(catalog.capabilities[0]).toMatchObject({
      supportsImageGeneration: false,
      supportsVideoGeneration: false,
      supportsTextInput: true,
      supportedGenerationTypes: [],
    });
    expect(catalog.capabilities[1]).toMatchObject({
      supportsImageGeneration: false,
      supportsVideoGeneration: false,
      isVideoModel: false,
    });
    expect(catalog.capabilities[2]).toMatchObject({
      supportsVideoGeneration: false,
      supportsImageInput: false,
      supportsReferenceImages: false,
      supportedDurations: [],
    });
  });

  it('enables image generation only from explicit image output metadata', async () => {
    fetchSpy.mockResolvedValueOnce(
      json({
        data: [
          {
            id: 'image-model',
            name: 'Image Model',
            architecture: { input_modalities: ['text'], output_modalities: ['image'] },
          },
        ],
      }),
    );

    const catalog = await adapter().loadCatalog();

    expect(catalog.counts).toEqual({ image: 1, video: 0, chat: 0 });
    expect(catalog.capabilities[0]).toMatchObject({
      supportsImageGeneration: true,
      supportsVideoGeneration: false,
      isDedicatedImageModel: true,
      supportedGenerationTypes: ['text-to-image'],
    });
  });

  it('enables APX-compatible video only from an explicit video endpoint', async () => {
    fetchSpy.mockResolvedValueOnce(
      json({
        data: [
          {
            id: 'video-model',
            name: 'Video Model',
            architecture: { input_modalities: ['text'], output_modalities: ['video'] },
            apx: {
              endpoints: ['/v1/videos'],
              video_seconds_allowed: [5, 10],
              video_seconds_default: 5,
              video_image_input: 'input_reference',
            },
          },
        ],
      }),
    );

    const catalog = await adapter().loadCatalog();

    expect(catalog.counts).toEqual({ image: 0, video: 1, chat: 0 });
    expect(catalog.capabilities[0]).toMatchObject({
      supportsVideoGeneration: true,
      supportsImageInput: true,
      supportsReferenceImages: true,
      supportsFirstFrame: true,
      supportsLastFrame: true,
      supportedDurations: [5, 10],
      defaultDuration: 5,
      supportedGenerationTypes: ['text-to-video', 'image-to-video'],
    });
  });
});

describe('custom OpenAI-compatible image media security', () => {
  it.each([
    ['PNG', 'image/png', PNG],
    ['JPEG', 'image/jpeg', JPEG],
    ['WebP', 'image/webp', WEBP],
  ])('detects %s b64_json bytes instead of assuming PNG', async (_label, mime, bytes) => {
    fetchSpy.mockResolvedValueOnce(json({ data: [{ b64_json: bytes.toString('base64') }] }));

    await expect(
      adapter().generateImage('image-model', { prompt: 'a cat' }, 'images'),
    ).resolves.toMatchObject({
      images: [{ url: `data:${mime};base64,${bytes.toString('base64')}` }],
    });
  });

  it('converts a dedicated-image remote URL through the injected transport without credentials', async () => {
    fetchSpy
      .mockResolvedValueOnce(providerImageResponse())
      .mockResolvedValueOnce(new Response(PNG, { headers: { 'Content-Type': 'image/png' } }));

    await expect(
      adapter().generateImage('image-model', { prompt: 'a cat' }, 'images'),
    ).resolves.toMatchObject({
      images: [{ url: `data:image/png;base64,${PNG.toString('base64')}` }],
    });

    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual([
      `${BASE_URL}/images/generations`,
      REMOTE_IMAGE,
    ]);
    const mediaInit = fetchSpy.mock.calls[1]![1];
    expect(mediaInit.redirect).toBe('manual');
    expect(new Headers(mediaInit.headers).has('Authorization')).toBe(false);
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('also converts chat-completions remote images through the injected transport without credentials', async () => {
    fetchSpy
      .mockResolvedValueOnce(
        json({
          choices: [
            {
              message: {
                images: [{ type: 'image_url', image_url: { url: REMOTE_IMAGE } }],
              },
            },
          ],
          provider: 'custom-upstream',
        }),
      )
      .mockResolvedValueOnce(
        new Response(JPEG, { headers: { 'Content-Type': 'image/jpeg; charset=binary' } }),
      );

    await expect(
      adapter().generateImage('chat-image-model', { messages: [] }, 'chat'),
    ).resolves.toEqual({
      images: [{ url: `data:image/jpeg;base64,${JPEG.toString('base64')}` }],
      usage: undefined,
      provider: 'custom-upstream',
    });

    expect(fetchSpy.mock.calls.map((call) => String(call[0]))).toEqual([
      `${BASE_URL}/chat/completions`,
      REMOTE_IMAGE,
    ]);
    const mediaInit = fetchSpy.mock.calls[1]![1];
    expect(mediaInit.redirect).toBe('manual');
    expect(new Headers(mediaInit.headers).has('Authorization')).toBe(false);
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it.each(['image/gif', 'image/svg+xml', 'text/html', 'application/octet-stream', ''])(
    'rejects a remote image with disallowed content type %j',
    async (contentType) => {
      fetchSpy
        .mockResolvedValueOnce(providerImageResponse())
        .mockResolvedValueOnce(new Response(PNG, { headers: { 'Content-Type': contentType } }));

      await expect(
        adapter().generateImage('image-model', { prompt: 'a cat' }, 'images'),
      ).rejects.toMatchObject({ code: 'unsupported_media_type' });
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(defaultFetch).not.toHaveBeenCalled();
    },
  );

  it('rejects allowed content-type headers when the downloaded bytes are not PNG/JPEG/WebP', async () => {
    fetchSpy
      .mockResolvedValueOnce(providerImageResponse())
      .mockResolvedValueOnce(
        new Response(Buffer.from('GIF89a'), { headers: { 'Content-Type': 'image/png' } }),
      );

    await expect(
      adapter().generateImage('image-model', { prompt: 'a cat' }, 'images'),
    ).rejects.toMatchObject({ code: 'unsupported_media_type' });
  });

  it('accepts a remote image exactly at the 15 MB limit', async () => {
    const bytes = Buffer.alloc(MAX_REMOTE_IMAGE_BYTES);
    PNG.copy(bytes);
    fetchSpy.mockResolvedValueOnce(providerImageResponse()).mockResolvedValueOnce(
      new Response(bytes, {
        headers: {
          'Content-Type': 'image/png',
          'Content-Length': String(MAX_REMOTE_IMAGE_BYTES),
        },
      }),
    );

    const result = await adapter().generateImage('image-model', { prompt: 'a cat' }, 'images');
    const dataPrefix = 'data:image/png;base64,';

    expect(result.images[0]!.url.startsWith(dataPrefix)).toBe(true);
    expect(result.images[0]!.url.length).toBe(
      dataPrefix.length + Math.ceil(MAX_REMOTE_IMAGE_BYTES / 3) * 4,
    );
  });

  it('stops reading and cancels a body that exceeds 15 MB despite a false Content-Length', async () => {
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls += 1;
          if (pulls === 1) controller.enqueue(Buffer.alloc(MAX_REMOTE_IMAGE_BYTES + 1));
          else controller.enqueue(PNG);
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    fetchSpy.mockResolvedValueOnce(providerImageResponse()).mockResolvedValueOnce(
      new Response(body, {
        headers: { 'Content-Type': 'image/png', 'Content-Length': '1' },
      }),
    );

    await expect(
      adapter().generateImage('image-model', { prompt: 'a cat' }, 'images'),
    ).rejects.toMatchObject({ code: 'media_too_large' });
    expect(pulls).toBe(1);
    expect(cancelled).toBe(true);
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('aborts a stalled remote image download after 60 seconds', async () => {
    vi.useFakeTimers();
    try {
      fetchSpy.mockResolvedValueOnce(providerImageResponse()).mockImplementationOnce(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
            );
          }),
      );

      const pending = adapter()
        .generateImage('image-model', { prompt: 'a cat' }, 'images')
        .catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(60_000);

      await expect(pending).resolves.toMatchObject({ code: 'timeout' });
      expect(defaultFetch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects a remote-image redirect without fetching its destination', async () => {
    fetchSpy.mockResolvedValueOnce(providerImageResponse()).mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: 'https://127.0.0.1/internal.png' },
      }),
    );

    await expect(
      adapter().generateImage('image-model', { prompt: 'a cat' }, 'images'),
    ).rejects.toMatchObject({ code: 'provider_redirect_blocked' });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('fails closed when safe transport rejects the returned destination without a fallback fetch', async () => {
    const unsafe = new AppError('unsafe_provider_url', 'Blocked destination', 400);
    fetchSpy
      .mockResolvedValueOnce(providerImageResponse('https://127.0.0.1/image.png'))
      .mockRejectedValueOnce(unsafe);

    await expect(
      adapter().generateImage('image-model', { prompt: 'a cat' }, 'images'),
    ).rejects.toBe(unsafe);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('uses generic custom errors and log labels for invalid image bytes', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    fetchSpy.mockResolvedValueOnce(
      json({ data: [{ b64_json: Buffer.from([1, 2, 3]).toString('base64') }] }),
    );

    await expect(
      adapter().generateImage('image-model', { prompt: 'a cat' }, 'images'),
    ).rejects.toMatchObject({
      code: 'unsupported_media_type',
      message: expect.stringContaining('openai-compatible'),
    });
    expect(info).toHaveBeenCalledWith('openai-compatible.images_generation', {
      model: 'image-model',
    });
  });
});

describe('custom OpenAI-compatible video media security', () => {
  it.each(['ftp://media.example.com/generated.png', 'file:///etc/passwd'])(
    'rejects non-http image URL %s without fetching it',
    async (url) => {
      fetchSpy.mockResolvedValueOnce(providerImageResponse(url));

      await expect(
        adapter().generateImage('image-model', { prompt: 'a cat' }, 'images'),
      ).rejects.toMatchObject({ code: 'unsupported_media_type' });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    },
  );

  it('uses generic wording when a custom video create response has no job id', async () => {
    fetchSpy.mockResolvedValueOnce(json({ status: 'queued' }, 202));

    await expect(
      adapter().createVideoJob({ model: 'video-model', prompt: 'a cat', duration: 5 }),
    ).rejects.toMatchObject({
      code: 'no_job_id',
      message: 'openai-compatible accepted the video request but returned no job id',
    });
  });

  it('keeps APX request mapping while using generic custom video logs', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    fetchSpy.mockResolvedValueOnce(json({ id: 'job-1', status: 'queued' }, 202));
    const inputReference = { url: `data:image/png;base64,${PNG.toString('base64')}` };

    await expect(
      adapter().createVideoJob({
        model: 'video-model',
        prompt: 'a cat',
        duration: 5,
        firstFrame: inputReference,
      }),
    ).resolves.toEqual({ jobId: 'job-1', status: 'queued' });

    const init = fetchSpy.mock.calls[0]![1];
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: 'video-model',
      seconds: 5,
      input_reference: inputReference.url,
    });
    expect(info).toHaveBeenCalledWith('openai-compatible.createVideoJob', {
      model: 'video-model',
    });
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('downloads provider-returned video URLs through injected transport without credentials', async () => {
    fetchSpy.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])));

    await expect(adapter().downloadVideo('https://media.example.com/video.mp4')).resolves.toEqual(
      Buffer.from([1, 2, 3]),
    );

    const init = fetchSpy.mock.calls[0]![1];
    expect(init.redirect).toBe('manual');
    expect(new Headers(init.headers).has('Authorization')).toBe(false);
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('caps provider-returned video downloads at the transport size limit', async () => {
    fetchSpy.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])));

    await adapter().downloadVideo('https://media.example.com/video.mp4');

    const init = fetchSpy.mock.calls[0]![1];
    expect(init.maxBytes).toBeGreaterThan(0);
  });

  it('downloads authenticated content through injected transport with the model and credentials', async () => {
    fetchSpy.mockResolvedValueOnce(new Response(new Uint8Array([4, 5, 6])));

    await expect(
      adapter().downloadVideoContent('job/1', { index: 2, model: 'video-model' }),
    ).resolves.toEqual(Buffer.from([4, 5, 6]));

    expect(String(fetchSpy.mock.calls[0]![0])).toBe(
      `${BASE_URL}/videos/job%2F1/content?model=video-model`,
    );
    const init = fetchSpy.mock.calls[0]![1];
    expect(init.redirect).toBe('manual');
    expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${API_KEY}`);
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('rejects direct video redirects without a second fetch', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(null, {
        status: 307,
        headers: { Location: 'https://127.0.0.1/video.mp4' },
      }),
    );

    await expect(
      adapter().downloadVideo('https://media.example.com/video.mp4'),
    ).rejects.toMatchObject({ code: 'provider_redirect_blocked' });
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(defaultFetch).not.toHaveBeenCalled();
  });

  it('rejects authenticated content redirects without forwarding credentials or retrying', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: 'https://attacker.example/collect' },
      }),
    );

    await expect(
      adapter().downloadVideoContent('job-1', { model: 'video-model' }),
    ).rejects.toMatchObject({ code: 'provider_redirect_blocked' });
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(defaultFetch).not.toHaveBeenCalled();
  });
});
