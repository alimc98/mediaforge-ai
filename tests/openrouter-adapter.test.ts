import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenRouterClient } from '@/lib/openrouter/client';
import { mockProvider } from '@/lib/openrouter/mock';
import { createProviderClient } from '@/lib/providers/factory';
import { MockProviderAdapter } from '@/lib/providers/mock-adapter';
import { OpenRouterProviderAdapter } from '@/lib/providers/openrouter-adapter';
import { OPENROUTER_PROVIDER } from '@/lib/providers/registry';
import type { ProviderDefinition } from '@/lib/providers/types';
import { AppError } from '@/lib/server/errors';

const fetchMock = vi.fn();
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
  const jobs = (globalThis as unknown as { __mediaforgeMockJobs?: Map<string, unknown> })
    .__mediaforgeMockJobs;
  jobs?.clear();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const imageModel = (id: string, name = id) => ({
  id,
  name,
  architecture: { input_modalities: ['text'], output_modalities: ['image'] },
  supported_parameters: { seed: { type: 'boolean' as const } },
  endpoints: 'mock',
});

const videoModel = (id: string, name = id) => ({
  id,
  name,
  supported_resolutions: ['720p'],
  supported_aspect_ratios: ['16:9'],
  supported_durations: [4],
});

const chatModel = (id: string, name = id) => ({
  id,
  name,
  architecture: { input_modalities: ['text'], output_modalities: ['image'] },
  supported_parameters: [],
});

describe('OpenRouter provider adapter', () => {
  it('loads and normalizes all three catalogs without changing endpoint paths', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock
      .mockResolvedValueOnce(
        json({
          data: [
            {
              id: 'vendor/chat-image',
              name: 'Chat Image',
              architecture: { input_modalities: ['text'], output_modalities: ['image'] },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(json({ data: [] }))
      .mockResolvedValueOnce(
        json({
          data: [
            {
              id: 'vendor/image',
              name: 'Dedicated Image',
              architecture: { output_modalities: ['image'] },
              supported_parameters: {},
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        json({
          endpoints: [
            {
              pricing: [{ billable: 'output_image', unit: 'image', cost_usd: 0.04 }],
              allowed_passthrough_parameters: ['steps', 'guidance'],
            },
          ],
        }),
      );

    const adapter = new OpenRouterProviderAdapter(new OpenRouterClient('sk-or-test'));
    const catalog = await adapter.loadCatalog();

    expect(catalog.capabilities.map((model) => model.id).sort()).toEqual([
      'vendor/chat-image',
      'vendor/image',
    ]);
    expect(catalog.counts).toEqual({ image: 1, video: 0, chat: 1 });
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      'https://openrouter.ai/api/v1/models',
      'https://openrouter.ai/api/v1/videos/models',
      'https://openrouter.ai/api/v1/images/models',
      'https://openrouter.ai/api/v1/images/models/vendor%2Fimage/endpoints',
    ]);
    expect(new Headers(fetchMock.mock.calls[0]![1]?.headers).get('Authorization')).toBe(
      'Bearer sk-or-test',
    );
    const image = catalog.capabilities.find((model) => model.id === 'vendor/image');
    expect(image).toMatchObject({
      pricingScheme: [{ billable: 'output_image', unit: 'image', costPerUnit: 0.04 }],
      allowedPassthroughParameters: ['steps', 'guidance'],
    });
    expect(image?.parameters.map((parameter) => parameter.key)).toEqual(['steps', 'guidance']);
  });

  it('deduplicates catalogs in dedicated-image, video, then chat order while counting source rows', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock
      .mockResolvedValueOnce(
        json({
          data: [
            chatModel('vendor/shared', 'Chat Shared'),
            chatModel('vendor/chat-only', 'Chat Only'),
          ],
        }),
      )
      .mockResolvedValueOnce(
        json({
          data: [
            videoModel('vendor/shared', 'Video Shared'),
            videoModel('vendor/video-only', 'Video Only'),
          ],
        }),
      )
      .mockResolvedValueOnce(
        json({
          data: [
            imageModel('vendor/shared', 'Image Shared'),
            imageModel('vendor/image-only', 'Image Only'),
          ],
        }),
      )
      .mockResolvedValueOnce(json({ endpoints: [] }))
      .mockResolvedValueOnce(json({ endpoints: [] }));

    const adapter = new OpenRouterProviderAdapter(new OpenRouterClient('sk-or-test'));
    const catalog = await adapter.loadCatalog();

    expect(catalog.capabilities.map((model) => ({ id: model.id, name: model.name }))).toEqual([
      { id: 'vendor/shared', name: 'Image Shared' },
      { id: 'vendor/image-only', name: 'Image Only' },
      { id: 'vendor/video-only', name: 'Video Only' },
      { id: 'vendor/chat-only', name: 'Chat Only' },
    ]);
    expect(catalog.counts).toEqual({ image: 2, video: 2, chat: 2 });
  });

  it('enriches only the first 80 image models, eight at a time, and degrades failed endpoints', async () => {
    vi.stubGlobal('fetch', fetchMock);
    const imageModels = Array.from({ length: 81 }, (_, index) =>
      imageModel(`vendor/image-${String(index).padStart(2, '0')}`),
    );
    const endpointIds: string[] = [];
    let activeEndpoints = 0;
    let maxActiveEndpoints = 0;

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://openrouter.ai/api/v1/models') return json({ data: [] });
      if (url === 'https://openrouter.ai/api/v1/videos/models') return json({ data: [] });
      if (url === 'https://openrouter.ai/api/v1/images/models') return json({ data: imageModels });

      const match = url.match(/\/images\/models\/([^/]+)\/endpoints$/);
      if (!match) throw new Error(`Unexpected URL: ${url}`);
      const modelId = decodeURIComponent(match[1]!);
      endpointIds.push(modelId);
      activeEndpoints += 1;
      maxActiveEndpoints = Math.max(maxActiveEndpoints, activeEndpoints);
      await new Promise((resolve) => setTimeout(resolve, 0));
      activeEndpoints -= 1;

      if (modelId === imageModels[7]!.id) return json({ error: { message: 'unavailable' } }, 500);
      if (modelId === imageModels[0]!.id) {
        return json({
          endpoints: [
            {
              pricing: [{ billable: 'output_image', unit: 'image', cost_usd: 0.04 }],
              allowed_passthrough_parameters: ['steps', 'seed'],
            },
          ],
        });
      }
      return json({ endpoints: [] });
    });

    const adapter = new OpenRouterProviderAdapter(new OpenRouterClient('sk-or-test'));
    const catalog = await adapter.loadCatalog();
    const first = catalog.capabilities[0]!;
    const failedEnrichment = catalog.capabilities[7]!;

    expect(maxActiveEndpoints).toBe(8);
    expect(endpointIds).toEqual(imageModels.slice(0, 80).map((model) => model.id));
    expect(fetchMock.mock.calls.slice(3).map((call) => String(call[0]))).toEqual(
      imageModels
        .slice(0, 80)
        .map(
          (model) =>
            `https://openrouter.ai/api/v1/images/models/${encodeURIComponent(model.id)}/endpoints`,
        ),
    );
    expect(endpointIds).not.toContain(imageModels[80]!.id);
    expect(first.pricingScheme).toEqual([
      { billable: 'output_image', unit: 'image', costPerUnit: 0.04 },
    ]);
    expect(first.allowedPassthroughParameters).toEqual(['steps', 'seed']);
    expect(first.parameters.map((parameter) => parameter.key)).toEqual(['seed', 'steps']);
    expect(failedEnrichment.pricingScheme).toBeUndefined();
    expect(failedEnrichment.allowedPassthroughParameters).toBeUndefined();
    expect(failedEnrichment.parameters.map((parameter) => parameter.key)).toEqual(['seed']);
    expect(catalog.counts).toEqual({ image: 81, video: 0, chat: 0 });
    expect(catalog.capabilities).toHaveLength(81);
  });

  it('delegates key validation and text completion with the existing request and response shapes', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock
      .mockResolvedValueOnce(json({ data: { label: 'test-key', usage: 12, limit: 100 } }))
      .mockResolvedValueOnce(
        json({
          choices: [{ message: { content: 'enhanced prompt' } }],
          usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6, cost: 0.001 },
        }),
      );
    const messages = [{ role: 'user' as const, content: 'a cat' }];

    const adapter = new OpenRouterProviderAdapter(new OpenRouterClient('sk-or-test'));
    await expect(adapter.validateApiKey()).resolves.toEqual({
      valid: true,
      label: 'test-key',
      usage: 12,
      limit: 100,
    });
    await expect(
      adapter.completeText(messages, {
        model: 'vendor/assistant',
        temperature: 0.2,
        maxTokens: 64,
      }),
    ).resolves.toEqual({
      text: 'enhanced prompt',
      usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6, cost: 0.001 },
    });

    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      'https://openrouter.ai/api/v1/key',
      'https://openrouter.ai/api/v1/chat/completions',
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1]?.body))).toEqual({
      model: 'vendor/assistant',
      messages,
      temperature: 0.2,
      max_tokens: 64,
    });
  });

  it('rejects text completion without an explicit model before making a request', async () => {
    vi.stubGlobal('fetch', fetchMock);
    const client = new OpenRouterClient('sk-or-test');

    await expect(client.completeText([{ role: 'user', content: 'a cat' }])).rejects.toMatchObject({
      code: 'assistant_model_required',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('delegates images mode to the dedicated Images API and preserves its output normalization', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(
      json({
        data: [{ url: 'https://images.example/one.png' }, { b64_json: 'aGVsbG8=' }],
        usage: { total_tokens: 3, cost: 0.02 },
      }),
    );
    const body = { prompt: 'a cat', n: 2, aspect_ratio: '16:9' };

    const adapter = new OpenRouterProviderAdapter(new OpenRouterClient('sk-or-test'));
    await expect(adapter.generateImage('vendor/image', body, 'images')).resolves.toEqual({
      images: [
        { url: 'https://images.example/one.png' },
        { url: 'data:image/png;base64,aGVsbG8=' },
      ],
      usage: { total_tokens: 3, cost: 0.02 },
    });
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'https://openrouter.ai/api/v1/images/generations',
    );
    expect(fetchMock.mock.calls[0]![1]?.method).toBe('POST');
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual(body);
  });

  it('delegates chat mode to chat completions and preserves provider metadata', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(
      json({
        choices: [
          {
            message: {
              images: [
                { type: 'image_url', image_url: { url: 'https://images.example/chat.png' } },
              ],
            },
          },
        ],
        usage: { total_tokens: 8 },
        provider: 'vendor',
      }),
    );
    const body = {
      model: 'vendor/chat-image',
      messages: [{ role: 'user', content: 'a cat' }],
      modalities: ['image', 'text'],
    };

    const adapter = new OpenRouterProviderAdapter(new OpenRouterClient('sk-or-test'));
    await expect(adapter.generateImage('vendor/chat-image', body, 'chat')).resolves.toEqual({
      images: [{ url: 'https://images.example/chat.png' }],
      usage: { total_tokens: 8 },
      provider: 'vendor',
    });
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual(body);
  });

  it('preserves video create and poll mappings', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock
      .mockResolvedValueOnce(
        json({ id: 'job-1', polling_url: '/api/v1/videos/job-1', status: 'pending' }, 202),
      )
      .mockResolvedValueOnce(
        json({
          id: 'job-1',
          status: 'completed',
          unsigned_urls: ['https://storage.example/video.mp4'],
        }),
      );

    const adapter = new OpenRouterProviderAdapter(new OpenRouterClient('sk-or-test'));
    await expect(
      adapter.createVideoJob({ model: 'vendor/video', prompt: 'a cat' }),
    ).resolves.toEqual({ jobId: 'job-1', status: 'queued' });
    await expect(adapter.getVideoJob('job-1')).resolves.toMatchObject({
      status: 'completed',
      videoUrl: 'https://storage.example/video.mp4',
    });
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      'https://openrouter.ai/api/v1/videos',
      'https://openrouter.ai/api/v1/videos/job-1',
    ]);
  });

  it.each([
    ['pending', 'queued'],
    ['in_progress', 'processing'],
    ['failed', 'failed'],
    ['cancelled', 'cancelled'],
    ['expired', 'expired'],
    ['future_status', 'processing'],
  ])(
    'maps poll status %s to %s without adding a model query parameter',
    async (rawStatus, expectedStatus) => {
      vi.stubGlobal('fetch', fetchMock);
      fetchMock.mockResolvedValueOnce(
        json({ id: 'job/1', status: rawStatus, error: { message: 'provider error' } }),
      );

      const adapter = new OpenRouterProviderAdapter(new OpenRouterClient('sk-or-test'));
      await expect(adapter.getVideoJob('job/1', 'vendor/video')).resolves.toMatchObject({
        status: expectedStatus,
        error: 'provider error',
      });
      expect(String(fetchMock.mock.calls[0]![0])).toBe(
        'https://openrouter.ai/api/v1/videos/job%2F1',
      );
    },
  );

  it('preserves direct-download 401 fallback to authenticated video content at the requested index', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock
      .mockResolvedValueOnce(json({ error: { message: 'unauthorized' } }, 401))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }));

    const adapter = new OpenRouterProviderAdapter(new OpenRouterClient('sk-or-test'));
    const result = await adapter.downloadVideo('https://storage.example/video.mp4', {
      providerJobId: 'job/1',
      index: 2,
    });

    expect([...result]).toEqual([1, 2, 3, 4]);
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      'https://storage.example/video.mp4',
      'https://openrouter.ai/api/v1/videos/job%2F1/content?index=2',
    ]);
    expect(new Headers(fetchMock.mock.calls[0]![1]?.headers).has('Authorization')).toBe(false);
    expect(new Headers(fetchMock.mock.calls[1]![1]?.headers).get('Authorization')).toBe(
      'Bearer sk-or-test',
    );
  });

  it('defaults explicit content downloads to index zero and ignores the OpenRouter-irrelevant model option', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([9]), { status: 200 }));

    const adapter = new OpenRouterProviderAdapter(new OpenRouterClient('sk-or-test'));
    const result = await adapter.downloadVideoContent('job-1', { model: 'vendor/video' });

    expect([...result]).toEqual([9]);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'https://openrouter.ai/api/v1/videos/job-1/content?index=0',
    );
  });
});

describe('mock provider adapter', () => {
  it('uses the supplied provider definition without credentials or network calls and merges mock catalogs in order', async () => {
    vi.stubGlobal('fetch', fetchMock);
    const definition: ProviderDefinition = {
      ...OPENROUTER_PROVIDER,
      id: 'apx24',
      name: 'APX24',
      kind: 'apx24',
      baseUrl: 'https://api.apx24.ir/v1',
      videoContract: 'apx',
    };
    const adapter = new MockProviderAdapter(definition);

    expect(adapter.definition).toBe(definition);
    await expect(adapter.validateApiKey()).resolves.toEqual({ valid: true, label: 'mock' });
    const catalog = await adapter.loadCatalog();

    expect(catalog.capabilities.map((model) => model.id)).toEqual([
      'mock/flux-studio',
      'mock/gpt-studio',
      'mock/style-refs',
      'mock/video-motion-1',
      'mock/avatar-lite',
      'mock/image-studio-xl',
      'mock/image-reflux',
      'mock/glm-assistant',
    ]);
    expect(catalog.counts).toEqual({ image: 3, video: 2, chat: 3 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('enhances the last message with the existing image prompt behavior', async () => {
    const adapter = new MockProviderAdapter(OPENROUTER_PROVIDER);

    await expect(
      adapter.completeText(
        [
          { role: 'system', content: 'ignored' },
          { role: 'user', content: '  a cat  ' },
        ],
        { model: 'vendor/assistant', temperature: 0 },
      ),
    ).resolves.toEqual({
      text: 'a cat — highly detailed, professional composition, dramatic lighting, 8k, sharp focus, rich color grading, atmospheric depth, award-winning quality',
    });
  });

  it('delegates both image modes to the matching mock transport without network calls', async () => {
    vi.stubGlobal('fetch', fetchMock);
    const adapter = new MockProviderAdapter(OPENROUTER_PROVIDER);

    const dedicated = await adapter.generateImage(
      'mock/flux-studio',
      {
        prompt: 'dedicated prompt',
        aspect_ratio: '16:9',
        n: 2,
      },
      'images',
    );
    const chat = await adapter.generateImage(
      'mock/image-studio-xl',
      {
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'chat prompt' },
              { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } },
            ],
          },
        ],
      },
      'chat',
    );

    expect(dedicated.images).toHaveLength(2);
    expect(dedicated.images.every((image) => image.url.startsWith('data:image/png;base64,'))).toBe(
      true,
    );
    expect(chat.images).toHaveLength(1);
    expect(chat.images[0]!.url.startsWith('data:image/png;base64,')).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('delegates video jobs and returns a data URL on completion without content downloads', async () => {
    vi.stubGlobal('fetch', fetchMock);
    const adapter = new MockProviderAdapter(OPENROUTER_PROVIDER);
    const handle = await adapter.createVideoJob({ model: 'mock/video-motion-1', prompt: 'a cat' });

    expect(handle.status).toBe('queued');
    await expect(adapter.getVideoJob(handle.jobId, 'mock/video-motion-1')).resolves.toEqual({
      status: 'queued',
    });

    const jobs = (
      globalThis as unknown as { __mediaforgeMockJobs?: Map<string, { createdAt: number }> }
    ).__mediaforgeMockJobs;
    const job = jobs?.get(handle.jobId);
    expect(job).toBeDefined();
    job!.createdAt = Date.now() - 10_000;
    const completed = await adapter.getVideoJob(handle.jobId);

    expect(completed).toMatchObject({ status: 'completed', progress: 1 });
    expect(completed.videoUrl).toMatch(/^data:image\/svg\+xml;base64,/);
    await expect(adapter.downloadVideoContent(handle.jobId)).rejects.toMatchObject({
      code: 'mock_mode',
    });
    await expect(adapter.downloadVideo(completed.videoUrl!)).rejects.toMatchObject({
      code: 'mock_mode',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('provider client factory', () => {
  it('constructs an OpenRouter adapter for the Phase 1 OpenRouter kind', () => {
    const client = createProviderClient(OPENROUTER_PROVIDER, 'sk-or-test');

    expect(client).toBeInstanceOf(OpenRouterProviderAdapter);
    expect(client.definition).toBe(OPENROUTER_PROVIDER);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the pinned definition base URL for validation and content downloads', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock
      .mockResolvedValueOnce(json({ data: { label: 'pinned-key' } }))
      .mockResolvedValueOnce(new Response(new Uint8Array([7]), { status: 200 }));
    const definition: ProviderDefinition = {
      ...OPENROUTER_PROVIDER,
      baseUrl: 'https://pinned.openrouter.example/api/v1',
    };
    const client = createProviderClient(definition, 'sk-or-test');

    await expect(client.validateApiKey()).resolves.toMatchObject({
      valid: true,
      label: 'pinned-key',
    });
    await expect(client.downloadVideoContent('job-1')).resolves.toEqual(Buffer.from([7]));
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      'https://pinned.openrouter.example/api/v1/key',
      'https://pinned.openrouter.example/api/v1/videos/job-1/content?index=0',
    ]);
  });

  it('rejects unsupported openai-compatible providers before constructing a client', () => {
    const kind = 'openai-compatible' as const;
    const definition: ProviderDefinition = { ...OPENROUTER_PROVIDER, id: kind, kind };
    let thrown: unknown;

    try {
      createProviderClient(definition, '');
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AppError);
    expect(thrown).toMatchObject({
      code: 'provider_unavailable',
      message: `Provider ${kind} is not available yet`,
      httpStatus: 503,
      userMessage: 'This provider is not available in the current build.',
      retryable: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves the OpenRouter client missing-key error for supported providers', () => {
    let thrown: unknown;
    try {
      createProviderClient(OPENROUTER_PROVIDER, '');
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AppError);
    expect(thrown).toMatchObject({ code: 'missing_api_key', httpStatus: 401 });
  });
});
