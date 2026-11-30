import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenRouterClient } from '@/lib/openrouter/client';
import { OpenAICompatibleAdapter } from '@/lib/providers/openai-compatible-adapter';
import { APX24_PROVIDER } from '@/lib/providers/registry';
import { AppError } from '@/lib/server/errors';

const fetchMock = vi.fn();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const webp = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0, 0, 0, 0]),
  Buffer.from('WEBP'),
  Buffer.from([0]),
]);

function adapter() {
  return new OpenAICompatibleAdapter(
    new OpenRouterClient('sk-apx-test', APX24_PROVIDER.baseUrl),
    APX24_PROVIDER,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
});

describe('APX24 provider adapter', () => {
  it('validates credentials through authenticated /models without calling /key', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(json({ data: [] }));

    await expect(adapter().validateApiKey()).resolves.toEqual({ valid: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toBe('https://api.apx24.ir/v1/models');
    const init = fetchMock.mock.calls[0]![1];
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer sk-apx-test');
    expect(init.redirect).toBe('manual');
  });

  it('returns an invalid state for rejected APX24 credentials', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(json({ error: { message: 'bad key' } }, 401));

    await expect(adapter().validateApiKey()).resolves.toEqual({ valid: false });
    expect(String(fetchMock.mock.calls[0]![0])).toBe('https://api.apx24.ir/v1/models');
  });

  it('normalizes APX endpoints, durations, and image-input metadata without name heuristics', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(
      json({
        data: [
          {
            id: 'kling-3.0',
            name: 'Kling 3.0',
            architecture: { input_modalities: ['text'], output_modalities: ['video'] },
            apx: {
              endpoints: ['/v1/videos'],
              video_seconds_allowed: [5, 6, 7],
              video_seconds_default: 5,
              video_image_input: 'input_reference',
            },
          },
          {
            id: 'minimax-h3',
            name: 'MiniMax H3',
            architecture: { input_modalities: ['text'], output_modalities: ['video'] },
            apx: {
              endpoints: ['/v1/videos'],
              video_seconds_allowed: [6, 10],
              video_seconds_default: 6,
              video_image_input: false,
            },
          },
          {
            id: 'flux-image',
            name: 'Flux Image',
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['image'] },
            apx: { endpoints: ['/v1/images/generations'] },
          },
          {
            id: 'plain-chat',
            name: 'Plain Chat',
            architecture: { input_modalities: ['text'], output_modalities: ['text'] },
          },
          {
            id: 'video-in-name-only',
            name: 'Video In Name Only',
            architecture: { input_modalities: ['text'], output_modalities: ['text'] },
          },
        ],
      }),
    );

    const catalog = await adapter().loadCatalog();
    const kling = catalog.capabilities.find((model) => model.id === 'kling-3.0');
    const minimax = catalog.capabilities.find((model) => model.id === 'minimax-h3');
    const image = catalog.capabilities.find((model) => model.id === 'flux-image');
    const nameOnly = catalog.capabilities.find((model) => model.id === 'video-in-name-only');

    expect(catalog.counts).toEqual({ image: 1, video: 2, chat: 2 });
    expect(kling).toMatchObject({
      supportsVideoGeneration: true,
      supportsImageInput: true,
      supportsFirstFrame: true,
      supportsLastFrame: true,
      supportsReferenceImages: true,
      supportedDurations: [5, 6, 7],
      defaultDuration: 5,
      supportedGenerationTypes: ['text-to-video', 'image-to-video'],
    });
    expect(minimax).toMatchObject({
      supportsVideoGeneration: true,
      supportsImageInput: false,
      supportsFirstFrame: false,
      supportsLastFrame: false,
      supportsReferenceImages: false,
      supportedDurations: [6, 10],
      defaultDuration: 6,
      supportedGenerationTypes: ['text-to-video'],
    });
    expect(image).toMatchObject({
      supportsImageGeneration: true,
      supportsVideoGeneration: false,
      supportsReferenceImages: false,
      isDedicatedImageModel: true,
      supportedGenerationTypes: ['text-to-image'],
    });
    expect(nameOnly).toMatchObject({
      supportsImageGeneration: false,
      supportsVideoGeneration: false,
    });
  });

  it('ignores missing, non-positive, and non-integer default video durations', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(
      json({
        data: [
          { id: 'missing', apx: { video_seconds_allowed: [4, 8] } },
          { id: 'zero', apx: { video_seconds_default: 0 } },
          { id: 'negative', apx: { video_seconds_default: -2 } },
          { id: 'fractional', apx: { video_seconds_default: 2.5 } },
          { id: 'string', apx: { video_seconds_default: '5' } },
          { id: 'valid', apx: { video_seconds_default: 8 } },
        ],
      }),
    );

    const catalog = await adapter().loadCatalog();
    const durations = Object.fromEntries(
      catalog.capabilities.map((model) => [model.id, model.defaultDuration]),
    );

    expect(durations).toEqual({
      missing: undefined,
      zero: undefined,
      negative: undefined,
      fractional: undefined,
      string: undefined,
      valid: 8,
    });
  });

  it('detects PNG, JPEG, and WebP output bytes and preserves usage', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(
      json({
        data: [
          { b64_json: png.toString('base64') },
          { b64_json: jpeg.toString('base64') },
          { b64_json: webp.toString('base64') },
        ],
        usage: { total_tokens: 12, cost: 0.03 },
      }),
    );
    const body = { model: 'flux-image', prompt: 'a cat' };

    await expect(adapter().generateImage('flux-image', body, 'images')).resolves.toEqual({
      images: [
        { url: `data:image/png;base64,${png.toString('base64')}` },
        { url: `data:image/jpeg;base64,${jpeg.toString('base64')}` },
        { url: `data:image/webp;base64,${webp.toString('base64')}` },
      ],
      usage: { total_tokens: 12, cost: 0.03 },
    });
    expect(String(fetchMock.mock.calls[0]![0])).toBe('https://api.apx24.ir/v1/images/generations');
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual(body);
    expect(fetchMock.mock.calls[0]![1]?.redirect).toBe('manual');
  });

  it('rejects unrecognized base64 image bytes instead of labeling them PNG', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(
      json({ data: [{ b64_json: Buffer.from([1, 2, 3]).toString('base64') }] }),
    );

    await expect(
      adapter().generateImage('flux-image', { prompt: 'a cat' }, 'images'),
    ).rejects.toMatchObject({ code: 'unsupported_media_type' });
  });

  it('creates APX24 videos with seconds and exactly one inline first-frame input', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(json({ id: 'task_1', status: 'queued' }, 202));
    const firstFrame = { url: `data:image/png;base64,${png.toString('base64')}` };

    await expect(
      adapter().createVideoJob({
        model: 'kling-3.0',
        prompt: 'a cat',
        negativePrompt: 'blur',
        duration: 5,
        resolution: '1080p',
        size: '1920x1080',
        aspectRatio: '16:9',
        fps: 24,
        audio: true,
        seed: 42,
        firstFrame,
        lastFrame: { url: `data:image/jpeg;base64,${jpeg.toString('base64')}` },
        referenceImages: [{ url: `data:image/webp;base64,${webp.toString('base64')}` }],
        providerOptions: { quality: 'high' },
      }),
    ).resolves.toEqual({ jobId: 'task_1', status: 'queued' });

    const init = fetchMock.mock.calls[0]![1];
    expect(String(fetchMock.mock.calls[0]![0])).toBe('https://api.apx24.ir/v1/videos');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect(JSON.parse(String(init.body))).toEqual({
      model: 'kling-3.0',
      prompt: 'a cat',
      negative_prompt: 'blur',
      seconds: 5,
      resolution: '1080p',
      size: '1920x1080',
      aspect_ratio: '16:9',
      fps: 24,
      audio: true,
      seed: 42,
      input_reference: firstFrame.url,
      provider: { quality: 'high' },
    });
  });

  it('uses a last frame or first reference image when no first frame is supplied', async () => {
    vi.stubGlobal('fetch', fetchMock);
    const lastFrame = { url: `data:image/jpeg;base64,${jpeg.toString('base64')}` };
    const reference = { url: `data:image/webp;base64,${webp.toString('base64')}` };
    fetchMock
      .mockResolvedValueOnce(json({ id: 'task_last', status: 'queued' }, 202))
      .mockResolvedValueOnce(json({ id: 'task_ref', status: 'queued' }, 202));

    await adapter().createVideoJob({ model: 'kling-3.0', prompt: 'a cat', lastFrame });
    await adapter().createVideoJob({
      model: 'kling-3.0',
      prompt: 'a cat',
      referenceImages: [reference],
    });

    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)).input_reference).toBe(
      lastFrame.url,
    );
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1]?.body)).input_reference).toBe(
      reference.url,
    );
  });

  it('rejects non-inline video image input before making a paid request', async () => {
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      adapter().createVideoJob({
        model: 'kling-3.0',
        prompt: 'a cat',
        firstFrame: { url: 'https://media.example/frame.png' },
      }),
    ).rejects.toMatchObject({ code: 'unsupported_media_type', httpStatus: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['queued', 'queued'],
    ['in_progress', 'processing'],
    ['completed', 'completed'],
    ['failed', 'failed'],
    ['cancelled', 'cancelled'],
    ['expired', 'expired'],
    ['future_status', 'processing'],
  ])('polls with the model query and maps %s to %s', async (rawStatus, expectedStatus) => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(
      json({
        id: 'job/1',
        status: rawStatus,
        unsigned_urls: ['https://cdn.example/video.mp4'],
        usage: { cost: 0.12 },
      }),
    );

    await expect(adapter().getVideoJob('job/1', 'kling-3.0')).resolves.toMatchObject({
      status: expectedStatus,
      videoUrl: 'https://cdn.example/video.mp4',
      cost: 0.12,
    });
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'https://api.apx24.ir/v1/videos/job%2F1?model=kling-3.0',
    );
    expect(fetchMock.mock.calls[0]![1]?.redirect).toBe('manual');
  });

  it('downloads authenticated content with the model rather than the output index', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));

    const result = await adapter().downloadVideoContent('job/1', { index: 3, model: 'kling-3.0' });

    expect([...result]).toEqual([1, 2, 3]);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'https://api.apx24.ir/v1/videos/job%2F1/content?model=kling-3.0',
    );
    const init = fetchMock.mock.calls[0]![1];
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer sk-apx-test');
    expect(init.redirect).toBe('manual');
  });

  it('does not retry a failed authenticated content request without its model', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(json({ error: { message: 'insufficient balance' } }, 402));

    await expect(
      adapter().downloadVideoContent('job/1', { model: 'kling-3.0' }),
    ).rejects.toMatchObject({ code: 'insufficient_credits' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('requires the model for authenticated APX24 content downloads', async () => {
    vi.stubGlobal('fetch', fetchMock);

    await expect(adapter().downloadVideoContent('job/1')).rejects.toMatchObject({
      code: 'invalid_input',
      httpStatus: 400,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps credentials off direct URLs and threads the model into the 401 fallback', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock
      .mockResolvedValueOnce(json({ error: { message: 'unauthorized' } }, 401))
      .mockResolvedValueOnce(new Response(new Uint8Array([4, 5, 6]), { status: 200 }));

    const result = await adapter().downloadVideo('https://cdn.example/video.mp4', {
      providerJobId: 'job/1',
      index: 2,
      model: 'kling-3.0',
    });

    expect([...result]).toEqual([4, 5, 6]);
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      'https://cdn.example/video.mp4',
      'https://api.apx24.ir/v1/videos/job%2F1/content?model=kling-3.0',
    ]);
    expect(new Headers(fetchMock.mock.calls[0]![1]?.headers).has('Authorization')).toBe(false);
    expect(new Headers(fetchMock.mock.calls[1]![1]?.headers).get('Authorization')).toBe(
      'Bearer sk-apx-test',
    );
  });

  it('rejects authenticated redirects without forwarding credentials', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { Location: 'https://attacker.example/collect' },
      }),
    );

    await expect(adapter().validateApiKey()).rejects.toBeInstanceOf(AppError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![1]?.redirect).toBe('manual');
  });

  it('rejects redirects from authenticated content downloads without a fallback request', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { Location: 'https://attacker.example/collect' },
      }),
    );

    await expect(
      adapter().downloadVideoContent('job/1', { model: 'kling-3.0' }),
    ).rejects.toBeInstanceOf(AppError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![1]?.redirect).toBe('manual');
  });
});
