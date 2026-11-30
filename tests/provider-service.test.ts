import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const makeClient = () => ({
    definition: undefined as unknown,
    validateApiKey: vi.fn(),
    loadCatalog: vi.fn(),
    completeText: vi.fn(),
    generateImage: vi.fn(),
    createVideoJob: vi.fn(),
    getVideoJob: vi.fn(),
    downloadVideo: vi.fn(),
    downloadVideoContent: vi.fn(),
  });

  const makeRepo = () => {
    const rows = new Map<string, Record<string, any>>();
    let sequence = 0;
    return {
      rows,
      create: (data: Record<string, unknown>) => {
        const id = `row-${++sequence}`;
        const row: Record<string, any> = {
          ...data,
          id,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          retryCount: 0,
        };
        rows.set(id, row);
        return row;
      },
      get: (id: string) => rows.get(id),
      update: (id: string, patch: Record<string, unknown>) => {
        const row = rows.get(id);
        if (!row) return undefined;
        Object.assign(row, patch);
        return row;
      },
      list: () => [...rows.values()],
      active: () =>
        [...rows.values()].filter((row) => row.status === 'queued' || row.status === 'processing'),
    };
  };

  const openRouterProvider = {
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    builtIn: true,
    logo: '/providers/openrouter.svg',
    videoContract: 'openrouter',
    configVersion: 1,
  };
  const apx24Provider = {
    id: 'apx24',
    name: 'APX24',
    kind: 'apx24',
    baseUrl: 'https://api.apx24.ir/v1',
    builtIn: true,
    logo: '/providers/apx24.webp',
    videoContract: 'apx',
    configVersion: 1,
  };

  return {
    activeProviderId: 'openrouter',
    assistantModel: 'legacy/global-assistant',
    providerPreferences: {
      openrouter: { assistantModel: 'vendor/openrouter-assistant' },
      apx24: { assistantModel: 'vendor/apx-assistant' },
    } as Record<string, { assistantModel?: string }>,
    settings: {
      activeProviderId: 'openrouter',
      providerPreferences: {
        openrouter: { assistantModel: 'vendor/openrouter-assistant' },
        apx24: { assistantModel: 'vendor/apx-assistant' },
      } as Record<string, { assistantModel?: string }>,
      theme: 'system',
      language: 'en',
      defaultGenerationType: 'text-to-image',
      defaultResolution: 'auto',
      defaultAspectRatio: '1:1',
      defaultQuality: 'auto',
      autoEnhancePrompts: false,
      saveGenerationsAutomatically: true,
      autoDownloadCompletedMedia: false,
      maxConcurrentJobs: 3,
      pollingIntervalMs: 1000,
      autoRetryTransientFailures: true,
      localOnlyHistory: false,
      assistantModel: 'legacy/global-assistant',
    },
    definitions: { openrouter: openRouterProvider, apx24: apx24Provider } as Record<
      string,
      typeof openRouterProvider | typeof apx24Provider | undefined
    >,
    openRouterProvider,
    apx24Provider,
    getProviderDefinition: vi.fn(),
    createProviderClient: vi.fn(),
    openRouterClient: makeClient(),
    apxClient: makeClient(),
    customClient: makeClient(),
    jobRepo: makeRepo(),
    generationRepo: makeRepo(),
    mediaRepo: makeRepo(),
    providerModelCacheRepo: { get: vi.fn(), set: vi.fn(), clear: vi.fn() },
    providerSyncRepo: { get: vi.fn(), set: vi.fn() },
    providerEndpointsCacheRepo: { get: vi.fn(), set: vi.fn() },
    modelsCacheRepo: { get: vi.fn(), set: vi.fn() },
    imagesModelsCacheRepo: { get: vi.fn(), set: vi.fn() },
    videoModelsCacheRepo: { get: vi.fn(), set: vi.fn() },
    endpointsCacheRepo: { get: vi.fn(), set: vi.fn() },
    modelsSyncRepo: { get: vi.fn(), set: vi.fn() },
    usageRepo: { add: vi.fn() },
    promptHistoryRepo: { add: vi.fn() },
    settingsRepo: { get: vi.fn(), update: vi.fn() },
    getApiKey: vi.fn(),
    getState: vi.fn(),
    markValidated: vi.fn(),
    saveFromDataUrl: vi.fn(),
    saveVideo: vi.fn(),
    loggerInfo: vi.fn(),
    loggerWarn: vi.fn(),
    fetch: vi.fn(),
  };
});

vi.mock('@/lib/providers/registry', () => ({
  OPENROUTER_PROVIDER: mocks.openRouterProvider,
}));

vi.mock('@/lib/server/provider-registry', () => ({
  getProviderDefinition: mocks.getProviderDefinition,
  listProviderDefinitions: () => Object.values(mocks.definitions).filter(Boolean),
}));

vi.mock('@/lib/providers/factory', () => ({
  createProviderClient: mocks.createProviderClient,
}));

vi.mock('@/lib/server/db', () => ({
  jobRepo: mocks.jobRepo,
  generationRepo: mocks.generationRepo,
  mediaRepo: mocks.mediaRepo,
  usageRepo: mocks.usageRepo,
  promptHistoryRepo: mocks.promptHistoryRepo,
  settingsRepo: mocks.settingsRepo,
  providerModelCacheRepo: mocks.providerModelCacheRepo,
  providerSyncRepo: mocks.providerSyncRepo,
  providerEndpointsCacheRepo: mocks.providerEndpointsCacheRepo,
  modelsCacheRepo: mocks.modelsCacheRepo,
  imagesModelsCacheRepo: mocks.imagesModelsCacheRepo,
  videoModelsCacheRepo: mocks.videoModelsCacheRepo,
  endpointsCacheRepo: mocks.endpointsCacheRepo,
  modelsSyncRepo: mocks.modelsSyncRepo,
}));

vi.mock('@/lib/server/credentials', () => ({
  credentialStore: {
    getApiKey: mocks.getApiKey,
    getState: mocks.getState,
    markValidated: mocks.markValidated,
  },
}));

vi.mock('@/lib/server/media-storage', () => ({
  mediaStorage: {
    saveFromDataUrl: mocks.saveFromDataUrl,
    saveVideo: mocks.saveVideo,
  },
}));

vi.mock('@/lib/server/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: mocks.loggerInfo,
    warn: mocks.loggerWarn,
    error: vi.fn(),
  },
}));

import { mockProvider } from '@/lib/openrouter/mock';
import { OpenRouterClient } from '@/lib/openrouter/client';
import { OpenAICompatibleAdapter } from '@/lib/providers/openai-compatible-adapter';
import { AppError } from '@/lib/server/errors';
import {
  autoSyncIfStale,
  createVideoJob,
  enhancePrompt,
  generateImage,
  getAllCapabilities,
  getLastSync,
  pollVideoJob,
  retryVideoJob,
  syncModels,
  validateApiKey,
} from '@/lib/server/service';

import type {
  ModelCapabilities,
  OpenRouterImageModel,
  OpenRouterModel,
  OpenRouterVideoModel,
} from '@/lib/types';
import type { ProviderCatalog, ProviderDefinition, ProviderSnapshot } from '@/lib/providers/types';

const MODELS_CACHE_TTL_MS = 10 * 60 * 1000;
const IMAGE_URL = 'data:image/png;base64,aGVsbG8=';

function capabilities(id: string, overrides: Partial<ModelCapabilities> = {}): ModelCapabilities {
  return {
    id,
    name: id,
    provider: id.split('/')[0] ?? 'openrouter',
    inputModalities: ['text'],
    outputModalities: ['image'],
    supportsImageGeneration: true,
    supportsVideoGeneration: false,
    supportsTextInput: true,
    supportsImageInput: true,
    supportsReferenceImages: true,
    supportsFirstFrame: false,
    supportsLastFrame: false,
    supportsAudio: false,
    supportsNegativePrompt: false,
    supportsSeed: true,
    supportsMultipleOutputs: false,
    maxOutputs: 1,
    supportedAspectRatios: ['1:1', '16:9'],
    supportedResolutions: [],
    supportedSizes: [],
    supportedDurations: [],
    supportedQualities: [],
    supportedParameters: ['seed'],
    isVideoModel: false,
    isDedicatedImageModel: false,
    isVariant: false,
    parameters: [
      {
        key: 'seed',
        label: 'Seed',
        type: 'boolean',
        group: 'standard',
        scope: 'image',
      },
    ],
    supportedGenerationTypes: ['text-to-image', 'image-to-image'],
    ...overrides,
  };
}

function catalog(
  items: ModelCapabilities[],
  counts = { image: 0, video: 0, chat: items.length },
): ProviderCatalog {
  return { capabilities: items, counts };
}

function cachedCatalog(
  items: ModelCapabilities[],
  fetchedAt = new Date().toISOString(),
  counts = { image: 0, video: 0, chat: items.length },
) {
  return { configVersion: 1, fetchedAt, capabilities: items, counts };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeVideoJob(providerSnapshot?: ProviderSnapshot, providerId?: string) {
  return mocks.jobRepo.create({
    providerId: providerId ?? providerSnapshot?.providerId,
    providerSnapshot,
    providerJobId: 'provider-job-1',
    type: 'text-to-video',
    mediaKind: 'video',
    model: providerSnapshot?.model ?? 'vendor/video',
    prompt: 'a cat',
    settings: {},
    status: 'processing',
    generationId: mocks.generationRepo.create({
      type: 'text-to-video',
      mediaKind: 'video',
      model: providerSnapshot?.model ?? 'vendor/video',
      provider: providerSnapshot?.providerId ?? providerId ?? 'openrouter',
      prompt: 'a cat',
      settings: {},
      status: 'processing',
      mediaIds: [],
    }).id,
  });
}

function unavailableError(jobId: string, providerId: string) {
  return {
    code: 'job_provider_unavailable',
    message: `Provider ${providerId} is unavailable for job ${jobId}`,
    userMessage:
      'This job’s original API provider or key is no longer available. Reconnect that provider in Settings → API before retrying.',
    retryable: false,
  };
}

const apxSnapshot: ProviderSnapshot = {
  providerId: 'apx24',
  kind: 'apx24',
  baseUrl: 'https://snapshot.apx24.example/v1',
  configVersion: 7,
  videoContract: 'apx',
  model: 'kling-3.0',
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('MOCK_AI', 'false');
  vi.stubGlobal('fetch', mocks.fetch);

  mocks.jobRepo.rows.clear();
  mocks.generationRepo.rows.clear();
  mocks.mediaRepo.rows.clear();
  mocks.settings.activeProviderId = 'openrouter';
  mocks.settings.assistantModel = 'legacy/global-assistant';
  mocks.settings.providerPreferences = {
    openrouter: { assistantModel: 'vendor/openrouter-assistant' },
    apx24: { assistantModel: 'vendor/apx-assistant' },
  };
  mocks.definitions = {
    openrouter: { ...mocks.openRouterProvider },
    apx24: { ...mocks.apx24Provider },
  };
  mocks.settingsRepo.get.mockImplementation(() => mocks.settings);
  mocks.getProviderDefinition.mockImplementation((id: string) => mocks.definitions[id]);
  mocks.createProviderClient.mockImplementation((definition: { id: string }) =>
    definition.id === 'apx24' ? mocks.apxClient : mocks.openRouterClient,
  );

  const defaultCatalog = catalog([
    capabilities('vendor/image', { isDedicatedImageModel: true }),
    capabilities('vendor/chat'),
    capabilities('vendor/video', {
      outputModalities: ['video'],
      supportsImageGeneration: false,
      supportsVideoGeneration: true,
      supportsImageInput: false,
      supportsReferenceImages: false,
      supportedGenerationTypes: ['text-to-video'],
      isVideoModel: true,
      parameters: [],
    }),
  ]);
  for (const client of [mocks.openRouterClient, mocks.apxClient]) {
    client.loadCatalog.mockResolvedValue(defaultCatalog);
    client.validateApiKey.mockResolvedValue({ valid: true, label: 'test-key' });
    client.completeText.mockResolvedValue({ text: 'enhanced prompt' });
    client.generateImage.mockResolvedValue({
      images: [{ url: IMAGE_URL }],
      usage: { cost: 0.02 },
    });
    client.createVideoJob.mockResolvedValue({ jobId: 'remote-job', status: 'queued' });
    client.getVideoJob.mockResolvedValue({ status: 'processing', progress: 0.5 });
    client.downloadVideo.mockResolvedValue(Buffer.from([1, 2, 3]));
    client.downloadVideoContent.mockResolvedValue(Buffer.from([4, 5, 6]));
  }

  mocks.getApiKey.mockImplementation((providerId: string) =>
    providerId === 'apx24' ? 'sk-apx-test' : 'sk-or-test',
  );
  mocks.getState.mockReturnValue({ status: 'configured' });
  mocks.providerModelCacheRepo.get.mockReturnValue(null);
  mocks.providerSyncRepo.get.mockReturnValue(null);
  mocks.providerEndpointsCacheRepo.get.mockReturnValue(null);
  mocks.modelsCacheRepo.get.mockReturnValue(null);
  mocks.imagesModelsCacheRepo.get.mockReturnValue(null);
  mocks.videoModelsCacheRepo.get.mockReturnValue(null);
  mocks.endpointsCacheRepo.get.mockReturnValue(null);
  mocks.modelsSyncRepo.get.mockReturnValue(null);
  mocks.saveFromDataUrl.mockResolvedValue({ filePath: 'generated/image.png', size: 5 });
  mocks.saveVideo.mockResolvedValue({ filePath: 'generated/video.mp4', size: 3 });
  mocks.fetch.mockResolvedValue(jsonResponse({ id: 'remote-job', status: 'pending' }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const CUSTOM_ID = 'custom_11111111-1111-4111-8111-111111111111';

function customDefinition(overrides: Partial<ProviderDefinition> = {}): ProviderDefinition {
  return {
    id: CUSTOM_ID,
    name: 'Custom Example',
    kind: 'openai-compatible',
    baseUrl: 'https://custom.example.com/v1',
    builtIn: false,
    logo: '/providers/custom.svg',
    videoContract: 'apx',
    configVersion: 3,
    ...overrides,
  };
}

describe('custom provider pinning', () => {
  beforeEach(() => {
    mocks.definitions[CUSTOM_ID] = customDefinition();
    mocks.getApiKey.mockImplementation((providerId: string) =>
      providerId === CUSTOM_ID ? 'sk-custom-test' : 'sk-or-test',
    );
    mocks.customClient.createVideoJob.mockResolvedValue({ jobId: 'remote-job', status: 'queued' });
    mocks.customClient.getVideoJob.mockResolvedValue({ status: 'processing', progress: 0.5 });
    mocks.createProviderClient.mockImplementation((definition: { id: string }) => {
      if (definition.id === CUSTOM_ID) return mocks.customClient;
      return definition.id === 'apx24' ? mocks.apxClient : mocks.openRouterClient;
    });
  });

  it('stores a custom snapshot on new video jobs without the key', async () => {
    mocks.settings.activeProviderId = CUSTOM_ID;
    mocks.providerModelCacheRepo.get.mockReturnValue(
      cachedCatalog([capabilities('vendor/video', { supportsVideoGeneration: true })]),
    );

    const job = await createVideoJob({ model: 'vendor/video', prompt: 'a cat', duration: 4 });

    expect(job.providerSnapshot).toEqual({
      providerId: CUSTOM_ID,
      kind: 'openai-compatible',
      baseUrl: 'https://custom.example.com/v1',
      configVersion: 3,
      videoContract: 'apx',
      model: 'vendor/video',
    });
    expect(JSON.stringify(job)).not.toContain('sk-custom-test');
  });

  it('polls with the snapshot Base URL after the custom Base URL is edited', async () => {
    const job = makeVideoJob({
      providerId: CUSTOM_ID,
      kind: 'openai-compatible',
      baseUrl: 'https://old.example.com/v1',
      configVersion: 2,
      videoContract: 'apx',
      model: 'vendor/video',
    });
    mocks.definitions[CUSTOM_ID] = customDefinition({
      baseUrl: 'https://new.example.com/v1',
      configVersion: 3,
    });

    await pollVideoJob(job.id);

    expect(mocks.createProviderClient).toHaveBeenCalledWith(
      expect.objectContaining({
        id: CUSTOM_ID,
        baseUrl: 'https://old.example.com/v1',
        configVersion: 2,
      }),
      'sk-custom-test',
    );
    expect(mocks.getApiKey).toHaveBeenCalledWith(CUSTOM_ID);
  });

  it('keeps an in-flight custom job on its provider when the active provider changes', async () => {
    const job = makeVideoJob({
      providerId: CUSTOM_ID,
      kind: 'openai-compatible',
      baseUrl: 'https://custom.example.com/v1',
      configVersion: 3,
      videoContract: 'apx',
      model: 'vendor/video',
    });
    mocks.settings.activeProviderId = 'openrouter';
    mocks.customClient.getVideoJob.mockResolvedValue({ status: 'processing', progress: 0.5 });

    await pollVideoJob(job.id);

    expect(mocks.getApiKey).toHaveBeenCalledWith(CUSTOM_ID);
    expect(mocks.customClient.getVideoJob).toHaveBeenCalledWith('provider-job-1', 'vendor/video');
    expect(mocks.openRouterClient.getVideoJob).not.toHaveBeenCalled();
  });

  it('returns only the custom catalog and keys its cache by custom ID and configVersion', async () => {
    mocks.settings.activeProviderId = CUSTOM_ID;
    mocks.providerModelCacheRepo.get.mockReturnValue(null);
    const customCaps = catalog([capabilities('custom/only')]);
    mocks.customClient.loadCatalog.mockResolvedValue(customCaps);

    await expect(getAllCapabilities(true)).resolves.toEqual(customCaps.capabilities);
    expect(mocks.providerModelCacheRepo.get).toHaveBeenCalledWith(CUSTOM_ID, 3);
    expect(mocks.providerModelCacheRepo.set).toHaveBeenCalledWith(CUSTOM_ID, 3, customCaps);
    expect(mocks.openRouterClient.loadCatalog).not.toHaveBeenCalled();
    expect(mocks.apxClient.loadCatalog).not.toHaveBeenCalled();
  });

  it('saves only the adapter-normalized data URL from a custom image result', async () => {
    const normalized = 'data:image/png;base64,Y3VzdG9t';
    mocks.customClient.generateImage.mockResolvedValue({ images: [{ url: normalized }] });
    mocks.openRouterClient.generateImage.mockResolvedValue({
      images: [{ url: 'data:image/png;base64,b3BlbnJvdXRlcg==' }],
    });
    mocks.settings.activeProviderId = CUSTOM_ID;
    mocks.providerModelCacheRepo.get.mockReturnValue(
      cachedCatalog([capabilities('vendor/image', { isDedicatedImageModel: true })]),
    );

    await generateImage({ model: 'vendor/image', prompt: 'a cat' });

    expect(mocks.customClient.generateImage).toHaveBeenCalledTimes(1);
    expect(mocks.openRouterClient.generateImage).not.toHaveBeenCalled();
    expect(mocks.saveFromDataUrl).toHaveBeenCalledTimes(1);
    expect(mocks.saveFromDataUrl).toHaveBeenCalledWith(normalized);
  });

  it('persists job_provider_unavailable and never falls back when a custom definition is deleted', async () => {
    const job = makeVideoJob({
      providerId: CUSTOM_ID,
      kind: 'openai-compatible',
      baseUrl: 'https://custom.example.com/v1',
      configVersion: 3,
      videoContract: 'apx',
      model: 'vendor/video',
    });
    mocks.jobRepo.update(job.id, { status: 'failed' });
    delete mocks.definitions[CUSTOM_ID];
    mocks.settings.activeProviderId = 'openrouter';

    await expect(retryVideoJob(job.id)).rejects.toMatchObject({
      code: 'provider_unavailable',
    });
    expect(mocks.jobRepo.get(job.id)?.error).toMatchObject({
      code: 'job_provider_unavailable',
    });
    expect(mocks.openRouterClient.createVideoJob).not.toHaveBeenCalled();
    expect(mocks.apxClient.createVideoJob).not.toHaveBeenCalled();
  });
});

describe('video job provider pinning', () => {
  it('polls a legacy job as OpenRouter even when another provider is active', async () => {
    mocks.settings.activeProviderId = 'apx24';
    const job = mocks.jobRepo.create({
      providerJobId: 'provider-job-1',
      type: 'text-to-video',
      mediaKind: 'video',
      model: 'vendor/video',
      prompt: 'a cat',
      settings: {},
      status: 'processing',
    });

    const polled = await pollVideoJob(job.id);

    expect(polled.progress).toBe(0.5);
    expect(mocks.getApiKey).toHaveBeenCalledWith('openrouter');
    expect(mocks.openRouterClient.getVideoJob).toHaveBeenCalledWith(
      'provider-job-1',
      'vendor/video',
    );
    expect(mocks.apxClient.getVideoJob).not.toHaveBeenCalled();
  });

  it('uses the snapshot provider and configuration instead of the active provider', async () => {
    const job = makeVideoJob(apxSnapshot);

    await pollVideoJob(job.id);

    expect(mocks.getApiKey).toHaveBeenCalledWith('apx24');
    expect(mocks.createProviderClient).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'apx24',
        kind: 'apx24',
        baseUrl: apxSnapshot.baseUrl,
        configVersion: 7,
        videoContract: 'apx',
      }),
      'sk-apx-test',
    );
    expect(mocks.apxClient.getVideoJob).toHaveBeenCalledWith('provider-job-1', 'kling-3.0');
    expect(mocks.openRouterClient.getVideoJob).not.toHaveBeenCalled();
  });

  it('stores the active provider and an immutable configuration snapshot on new jobs', async () => {
    mocks.settings.activeProviderId = 'apx24';
    mocks.providerModelCacheRepo.get.mockReturnValue(
      cachedCatalog([
        capabilities('vendor/video', {
          supportsVideoGeneration: true,
          supportsImageGeneration: false,
        }),
      ]),
    );
    const input = {
      model: 'vendor/video',
      prompt: 'a cat',
      duration: 4,
      resolution: '720p',
      aspectRatio: '16:9',
    };

    const job = await createVideoJob(input);

    expect(job.providerId).toBe('apx24');
    expect(job.providerSnapshot).toEqual({
      providerId: 'apx24',
      kind: 'apx24',
      baseUrl: 'https://api.apx24.ir/v1',
      configVersion: 1,
      videoContract: 'apx',
      model: 'vendor/video',
    });
    expect(JSON.stringify(job)).not.toContain('sk-apx-test');
    expect(mocks.getApiKey).toHaveBeenCalledTimes(1);
    expect(mocks.createProviderClient).toHaveBeenCalledTimes(1);
    expect(mocks.apxClient.createVideoJob).toHaveBeenCalledWith(expect.objectContaining(input));
    expect(mocks.openRouterClient.createVideoJob).not.toHaveBeenCalled();
  });

  it('downloads completed content through the pinned client and records its provider', async () => {
    const job = makeVideoJob(apxSnapshot);
    mocks.apxClient.getVideoJob.mockResolvedValue({
      status: 'completed',
      videoUrl: 'https://cdn.example/video.mp4?X-Amz-Signature=abc',
      videoUrls: ['https://cdn.example/video.mp4?X-Amz-Signature=abc'],
    });

    const polled = await pollVideoJob(job.id);

    expect(polled.status).toBe('completed');
    expect(mocks.apxClient.downloadVideo).toHaveBeenCalledWith(
      'https://cdn.example/video.mp4?X-Amz-Signature=abc',
      { providerJobId: 'provider-job-1', index: 0, model: 'kling-3.0' },
    );
    expect(mocks.apxClient.downloadVideoContent).not.toHaveBeenCalled();
    expect(mocks.openRouterClient.downloadVideo).not.toHaveBeenCalled();
    expect([...mocks.mediaRepo.rows.values()][0]?.provider).toBe('apx24');
  });

  it('passes the snapshot model to authenticated content downloads', async () => {
    const job = makeVideoJob(apxSnapshot);
    mocks.apxClient.getVideoJob.mockResolvedValue({ status: 'completed' });

    const polled = await pollVideoJob(job.id);

    expect(polled.status).toBe('completed');
    expect(mocks.apxClient.downloadVideoContent).toHaveBeenCalledWith('provider-job-1', {
      index: 0,
      model: 'kling-3.0',
    });
  });

  it('threads the pinned snapshot model into real APX24 poll and content URLs', async () => {
    const job = makeVideoJob(apxSnapshot);
    mocks.createProviderClient.mockImplementation(
      (definition: { baseUrl: string }, apiKey: string) =>
        new OpenAICompatibleAdapter(new OpenRouterClient(apiKey, definition.baseUrl), {
          ...mocks.apx24Provider,
          baseUrl: definition.baseUrl,
          configVersion: apxSnapshot.configVersion,
        } as ProviderDefinition),
    );
    mocks.fetch
      .mockResolvedValueOnce(jsonResponse({ id: 'provider-job-1', status: 'completed' }))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));

    const polled = await pollVideoJob(job.id);

    expect(polled.status).toBe('completed');
    expect(mocks.fetch.mock.calls.map((call) => String(call[0]))).toEqual([
      'https://snapshot.apx24.example/v1/videos/provider-job-1?model=kling-3.0',
      'https://snapshot.apx24.example/v1/videos/provider-job-1/content?model=kling-3.0',
    ]);
  });

  it('persists completed video cost once on the generation, asset, and usage record', async () => {
    const job = makeVideoJob(apxSnapshot);
    mocks.apxClient.getVideoJob.mockResolvedValue({
      status: 'completed',
      videoUrl: 'data:video/mp4;base64,AQID',
      cost: 0.07,
    });

    await pollVideoJob(job.id);
    await pollVideoJob(job.id);

    expect(mocks.generationRepo.get(job.generationId)?.costEstimate).toBe(0.07);
    expect([...mocks.mediaRepo.rows.values()][0]?.costEstimate).toBe(0.07);
    expect(mocks.usageRepo.add).toHaveBeenCalledTimes(1);
    expect(mocks.usageRepo.add).toHaveBeenCalledWith({
      generationId: job.generationId,
      model: 'kling-3.0',
      mediaKind: 'video',
      costEstimate: 0.07,
    });
  });

  it('coalesces overlapping completion polls into one finalization', async () => {
    const job = makeVideoJob(apxSnapshot);
    let release!: (value: { status: 'completed'; videoUrl: string; cost: number }) => void;
    const providerResponse = new Promise<{ status: 'completed'; videoUrl: string; cost: number }>(
      (resolve) => {
        release = resolve;
      },
    );
    mocks.apxClient.getVideoJob.mockReturnValue(providerResponse);

    const firstPoll = pollVideoJob(job.id);
    const secondPoll = pollVideoJob(job.id);
    await vi.waitFor(() => expect(mocks.apxClient.getVideoJob).toHaveBeenCalled());
    release({ status: 'completed', videoUrl: 'data:video/mp4;base64,AQID', cost: 0.07 });
    const [first, second] = await Promise.all([firstPoll, secondPoll]);

    expect(second).toBe(first);
    expect(first.status).toBe('completed');
    expect(mocks.apxClient.getVideoJob).toHaveBeenCalledTimes(1);
    expect(mocks.saveVideo).toHaveBeenCalledTimes(1);
    expect(mocks.mediaRepo.rows.size).toBe(1);
    expect(mocks.generationRepo.get(job.generationId)?.mediaIds).toHaveLength(1);
    expect(mocks.usageRepo.add).toHaveBeenCalledTimes(1);
  });

  it('clears the in-flight poll after a transient provider failure so a later poll can retry', async () => {
    const job = makeVideoJob(apxSnapshot);
    mocks.apxClient.getVideoJob
      .mockRejectedValueOnce(AppError.timeout('provider timed out'))
      .mockResolvedValueOnce({ status: 'processing', progress: 0.25 });

    const unchanged = await pollVideoJob(job.id);
    expect(unchanged.status).toBe('processing');
    const retried = await pollVideoJob(job.id);

    expect(retried.progress).toBe(0.25);
    expect(mocks.apxClient.getVideoJob).toHaveBeenCalledTimes(2);
  });

  it('retries with the pinned provider, snapshot model, and unchanged snapshot', async () => {
    const job = makeVideoJob(apxSnapshot);
    mocks.jobRepo.update(job.id, { status: 'failed' });
    mocks.settings.activeProviderId = 'openrouter';

    const retried = await retryVideoJob(job.id);

    expect(mocks.apxClient.createVideoJob).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'kling-3.0', prompt: 'a cat' }),
    );
    expect(mocks.openRouterClient.createVideoJob).not.toHaveBeenCalled();
    expect(retried.providerId).toBe('apx24');
    expect(retried.providerSnapshot).toEqual(apxSnapshot);
  });

  it('fails polling on job and generation when the pinned key is missing without falling back', async () => {
    const job = makeVideoJob(apxSnapshot);
    mocks.getApiKey.mockImplementation((providerId: string) =>
      providerId === 'apx24' ? null : 'sk-or-test',
    );

    const polled = await pollVideoJob(job.id);

    expect(polled.status).toBe('failed');
    expect(polled.error).toEqual(unavailableError(job.id, 'apx24'));
    expect(mocks.generationRepo.get(job.generationId)?.error).toEqual(
      unavailableError(job.id, 'apx24'),
    );
    expect(mocks.apxClient.getVideoJob).not.toHaveBeenCalled();
    expect(mocks.openRouterClient.getVideoJob).not.toHaveBeenCalled();
    expect(mocks.createProviderClient).not.toHaveBeenCalled();
  });

  it('fails polling when the pinned provider is unknown without using the active provider', async () => {
    const job = makeVideoJob(
      { ...apxSnapshot, providerId: 'retired-provider' },
      'retired-provider',
    );

    const polled = await pollVideoJob(job.id);

    expect(polled.status).toBe('failed');
    expect(polled.error).toEqual(unavailableError(job.id, 'retired-provider'));
    expect(mocks.generationRepo.get(job.generationId)?.error).toEqual(
      unavailableError(job.id, 'retired-provider'),
    );
    expect(mocks.getApiKey).not.toHaveBeenCalled();
    expect(mocks.openRouterClient.getVideoJob).not.toHaveBeenCalled();
  });

  it('persists the actionable failure before rethrowing a pinned-key retry error', async () => {
    const job = makeVideoJob(apxSnapshot);
    mocks.jobRepo.update(job.id, { status: 'failed' });
    mocks.getApiKey.mockImplementation((providerId: string) =>
      providerId === 'apx24' ? null : 'sk-or-test',
    );

    await expect(retryVideoJob(job.id)).rejects.toMatchObject({ code: 'missing_api_key' });

    expect(mocks.jobRepo.get(job.id)?.error).toEqual(unavailableError(job.id, 'apx24'));
    expect(mocks.generationRepo.get(job.generationId)?.error).toEqual(
      unavailableError(job.id, 'apx24'),
    );
    expect(mocks.apxClient.createVideoJob).not.toHaveBeenCalled();
    expect(mocks.openRouterClient.createVideoJob).not.toHaveBeenCalled();
  });
});

describe('provider-scoped catalogs and sync', () => {
  it('keeps provider and configuration-version catalogs isolated', async () => {
    const openRouterCaps = capabilities('openrouter/chat');
    const apxCaps = capabilities('apx/chat');
    mocks.providerModelCacheRepo.get.mockImplementation(
      (providerId: string, configVersion: number) => {
        if (providerId === 'openrouter' && configVersion === 1) {
          return cachedCatalog([openRouterCaps]);
        }
        if (providerId === 'apx24' && configVersion === 1) {
          return cachedCatalog([apxCaps]);
        }
        return null;
      },
    );

    await expect(getAllCapabilities(false, 'openrouter')).resolves.toEqual([openRouterCaps]);
    await expect(getAllCapabilities(false, 'apx24')).resolves.toEqual([apxCaps]);
    expect(mocks.openRouterClient.loadCatalog).not.toHaveBeenCalled();
    expect(mocks.apxClient.loadCatalog).not.toHaveBeenCalled();

    mocks.definitions.apx24!.configVersion = 2;
    const fresh = catalog([capabilities('apx/v2')]);
    mocks.apxClient.loadCatalog.mockResolvedValue(fresh);

    await expect(getAllCapabilities(false, 'apx24')).resolves.toEqual(fresh.capabilities);
    expect(mocks.providerModelCacheRepo.get).toHaveBeenCalledWith('apx24', 2);
    expect(mocks.providerModelCacheRepo.set).toHaveBeenCalledWith('apx24', 2, fresh);
  });

  it('reloads one complete catalog when the provider-scoped cache is stale', async () => {
    mocks.providerModelCacheRepo.get.mockReturnValue(
      cachedCatalog(
        [capabilities('stale/model')],
        new Date(Date.now() - MODELS_CACHE_TTL_MS - 1).toISOString(),
      ),
    );
    const fresh = catalog([capabilities('fresh/model')]);
    mocks.openRouterClient.loadCatalog.mockResolvedValue(fresh);

    await expect(getAllCapabilities()).resolves.toEqual(fresh.capabilities);
    expect(mocks.openRouterClient.loadCatalog).toHaveBeenCalledTimes(1);
    expect(mocks.providerModelCacheRepo.set).toHaveBeenCalledWith('openrouter', 1, fresh);
  });

  it('persists dedicated-image endpoint metadata after an adapter catalog load', async () => {
    const pricingScheme = [{ billable: 'output_image', unit: 'image', costPerUnit: 0.25 }];
    const fresh = catalog([
      capabilities('vendor/image', {
        isDedicatedImageModel: true,
        pricingScheme,
        allowedPassthroughParameters: ['steps'],
      }),
      capabilities('vendor/chat', {
        pricingScheme,
        allowedPassthroughParameters: ['steps'],
      }),
    ]);
    mocks.openRouterClient.loadCatalog.mockResolvedValue(fresh);

    await getAllCapabilities();

    expect(mocks.providerEndpointsCacheRepo.set).toHaveBeenCalledTimes(1);
    expect(mocks.providerEndpointsCacheRepo.set).toHaveBeenCalledWith(
      'openrouter',
      1,
      'vendor/image',
      { pricingScheme, passthrough: ['steps'] },
    );
  });

  it('reuses only a complete fresh legacy OpenRouter catalog with source counts and precedence', async () => {
    const fetchedAt = new Date().toISOString();
    const chatModels: OpenRouterModel[] = [
      {
        id: 'vendor/shared',
        name: 'Chat Shared',
        architecture: { input_modalities: ['text'], output_modalities: ['image'] },
      },
      {
        id: 'vendor/chat-only',
        name: 'Chat Only',
        architecture: { input_modalities: ['text'], output_modalities: ['image'] },
      },
    ];
    const videoModels: OpenRouterVideoModel[] = [
      { id: 'vendor/shared', name: 'Video Shared' },
      { id: 'vendor/video-only', name: 'Video Only' },
    ];
    const imageModels: OpenRouterImageModel[] = [
      { id: 'vendor/shared', name: 'Image Shared', supported_parameters: {} },
      { id: 'vendor/image-only', name: 'Image Only', supported_parameters: {} },
    ];
    mocks.modelsCacheRepo.get.mockReturnValue({ fetchedAt, models: chatModels });
    mocks.videoModelsCacheRepo.get.mockReturnValue({ fetchedAt, models: videoModels });
    mocks.imagesModelsCacheRepo.get.mockReturnValue({ fetchedAt, models: imageModels });
    mocks.providerEndpointsCacheRepo.get.mockImplementation(
      (providerId: string, configVersion: number, modelId: string) =>
        providerId === 'openrouter' && configVersion === 1 && modelId === 'vendor/shared'
          ? {
              pricingScheme: [{ billable: 'output_image', unit: 'image', costPerUnit: 2 }],
              passthrough: ['steps'],
              fetchedAt,
            }
          : null,
    );
    mocks.endpointsCacheRepo.get.mockReturnValue({
      pricingScheme: [{ billable: 'output_image', unit: 'image', costPerUnit: 1 }],
      passthrough: ['legacy_option'],
      fetchedAt,
    });

    const result = await getAllCapabilities();

    expect(result.map((model) => model.id)).toEqual([
      'vendor/shared',
      'vendor/image-only',
      'vendor/video-only',
      'vendor/chat-only',
    ]);
    expect(result[0]?.name).toBe('Image Shared');
    expect(result[0]?.pricingScheme).toEqual([
      { billable: 'output_image', unit: 'image', costPerUnit: 2 },
    ]);
    expect(result[0]?.parameters.map((parameter) => parameter.key)).toEqual(['steps']);
    expect(result[1]?.pricingScheme).toEqual([
      { billable: 'output_image', unit: 'image', costPerUnit: 1 },
    ]);
    expect(mocks.providerEndpointsCacheRepo.get).toHaveBeenCalledWith(
      'openrouter',
      1,
      'vendor/shared',
    );
    expect(mocks.providerEndpointsCacheRepo.set).toHaveBeenCalledWith(
      'openrouter',
      1,
      'vendor/image-only',
      {
        pricingScheme: [{ billable: 'output_image', unit: 'image', costPerUnit: 1 }],
        passthrough: ['legacy_option'],
      },
    );
    expect(mocks.openRouterClient.loadCatalog).not.toHaveBeenCalled();
    expect(mocks.providerModelCacheRepo.set).toHaveBeenCalledWith(
      'openrouter',
      1,
      expect.objectContaining({ counts: { image: 2, video: 2, chat: 2 } }),
    );
  });

  it.each(['modelsCacheRepo', 'imagesModelsCacheRepo', 'videoModelsCacheRepo'] as const)(
    'loads a complete fresh catalog instead of synthesizing one when %s is missing',
    async (missingRepo) => {
      const fetchedAt = new Date().toISOString();
      mocks.modelsCacheRepo.get.mockReturnValue({ fetchedAt, models: [] });
      mocks.imagesModelsCacheRepo.get.mockReturnValue({ fetchedAt, models: [] });
      mocks.videoModelsCacheRepo.get.mockReturnValue({ fetchedAt, models: [] });
      mocks[missingRepo].get.mockReturnValue(null);
      const fresh = catalog([capabilities('fresh/only')]);
      mocks.openRouterClient.loadCatalog.mockResolvedValue(fresh);

      await expect(getAllCapabilities()).resolves.toEqual(fresh.capabilities);
      expect(mocks.openRouterClient.loadCatalog).toHaveBeenCalledTimes(1);
      expect(mocks.providerModelCacheRepo.set).toHaveBeenCalledWith('openrouter', 1, fresh);
    },
  );

  it('loads a complete fresh catalog when any legacy OpenRouter cache is stale', async () => {
    const freshAt = new Date().toISOString();
    const staleAt = new Date(Date.now() - MODELS_CACHE_TTL_MS - 1).toISOString();
    mocks.modelsCacheRepo.get.mockReturnValue({ fetchedAt: freshAt, models: [] });
    mocks.imagesModelsCacheRepo.get.mockReturnValue({ fetchedAt: freshAt, models: [] });
    mocks.videoModelsCacheRepo.get.mockReturnValue({ fetchedAt: staleAt, models: [] });
    const fresh = catalog([capabilities('fresh/video')]);
    mocks.openRouterClient.loadCatalog.mockResolvedValue(fresh);

    await expect(getAllCapabilities()).resolves.toEqual(fresh.capabilities);
    expect(mocks.openRouterClient.loadCatalog).toHaveBeenCalledTimes(1);
  });

  it('force-refreshes through the adapter even when a valid provider cache exists', async () => {
    mocks.providerModelCacheRepo.get.mockReturnValue(cachedCatalog([capabilities('cached/model')]));
    const fresh = catalog([capabilities('fresh/model')]);
    mocks.openRouterClient.loadCatalog.mockResolvedValue(fresh);

    await expect(getAllCapabilities(true)).resolves.toEqual(fresh.capabilities);
    expect(mocks.openRouterClient.loadCatalog).toHaveBeenCalledTimes(1);
    expect(mocks.providerModelCacheRepo.set).toHaveBeenCalledWith('openrouter', 1, fresh);
  });

  it('stores sync metadata and raw source counts under the selected provider version', async () => {
    mocks.settings.activeProviderId = 'apx24';
    const fresh = catalog([capabilities('apx/video')], { image: 3, video: 2, chat: 5 });
    mocks.apxClient.loadCatalog.mockResolvedValue(fresh);

    const meta = await syncModels('manual');

    expect(meta).toMatchObject({
      imageCount: 3,
      videoCount: 2,
      chatCount: 5,
      trigger: 'manual',
    });
    expect(mocks.providerModelCacheRepo.set).toHaveBeenCalledWith('apx24', 1, fresh);
    expect(mocks.providerSyncRepo.set).toHaveBeenCalledWith('apx24', 1, meta);
    expect(mocks.modelsSyncRepo.set).not.toHaveBeenCalled();
    expect(mocks.loggerInfo).toHaveBeenCalledWith(
      'models.synced',
      expect.objectContaining({ providerId: 'apx24' }),
    );
    expect(JSON.stringify(mocks.loggerInfo.mock.calls)).not.toContain('sk-apx-test');
  });

  it('uses version-scoped sync metadata and falls back to legacy metadata only for OpenRouter', () => {
    const legacy = {
      syncedAt: new Date().toISOString(),
      imageCount: 1,
      videoCount: 2,
      chatCount: 3,
      durationMs: 4,
      trigger: 'manual' as const,
    };
    const scoped = { ...legacy, chatCount: 9 };
    mocks.modelsSyncRepo.get.mockReturnValue(legacy);
    mocks.providerSyncRepo.get.mockImplementation((providerId: string, configVersion: number) =>
      providerId === 'openrouter' && configVersion === 1 ? scoped : null,
    );

    expect(getLastSync('openrouter')).toBe(scoped);
    expect(getLastSync('apx24')).toBeNull();
    expect(mocks.modelsSyncRepo.get).not.toHaveBeenCalled();

    mocks.providerSyncRepo.get.mockReturnValue(null);
    expect(getLastSync('openrouter')).toBe(legacy);
    expect(mocks.modelsSyncRepo.get).toHaveBeenCalledTimes(1);
  });

  it('auto-syncs only the selected provider and skips a fresh version-scoped sync', async () => {
    mocks.settings.activeProviderId = 'apx24';

    await autoSyncIfStale();

    expect(mocks.providerSyncRepo.set).toHaveBeenCalledWith(
      'apx24',
      1,
      expect.objectContaining({ trigger: 'auto' }),
    );
    expect(mocks.openRouterClient.loadCatalog).not.toHaveBeenCalled();

    mocks.apxClient.loadCatalog.mockClear();
    mocks.providerSyncRepo.set.mockClear();
    mocks.providerSyncRepo.get.mockReturnValue({
      syncedAt: new Date().toISOString(),
      imageCount: 0,
      videoCount: 0,
      chatCount: 0,
      durationMs: 0,
      trigger: 'auto',
    });

    await autoSyncIfStale('apx24');

    expect(mocks.apxClient.loadCatalog).not.toHaveBeenCalled();
    expect(mocks.providerSyncRepo.set).not.toHaveBeenCalled();
  });

  it('rejects an unknown catalog provider before reading credentials', async () => {
    await expect(getAllCapabilities(false, 'retired-provider')).rejects.toMatchObject({
      code: 'provider_unavailable',
    });
    expect(mocks.getApiKey).not.toHaveBeenCalled();
  });

  it('ignores live provider caches in mock mode', async () => {
    vi.stubEnv('MOCK_AI', 'true');
    mocks.providerModelCacheRepo.get.mockReturnValue(cachedCatalog([capabilities('live/model')]));

    const models = await getAllCapabilities();

    expect(models.map((model) => model.id)).toContain('mock/flux-studio');
    expect(models.map((model) => model.id)).not.toContain('live/model');
    expect(mocks.providerModelCacheRepo.get).not.toHaveBeenCalled();
    expect(mocks.modelsCacheRepo.get).not.toHaveBeenCalled();
    expect(mocks.imagesModelsCacheRepo.get).not.toHaveBeenCalled();
    expect(mocks.videoModelsCacheRepo.get).not.toHaveBeenCalled();
    expect(mocks.providerModelCacheRepo.set).not.toHaveBeenCalled();
  });

  it('does not persist mock catalogs or sync metadata into live provider caches', async () => {
    vi.stubEnv('MOCK_AI', 'true');

    const meta = await syncModels('manual');

    expect(meta.chatCount).toBeGreaterThan(0);
    expect(mocks.providerModelCacheRepo.set).not.toHaveBeenCalled();
    expect(mocks.providerSyncRepo.set).not.toHaveBeenCalled();
    expect(mocks.modelsCacheRepo.set).not.toHaveBeenCalled();
    expect(mocks.imagesModelsCacheRepo.set).not.toHaveBeenCalled();
    expect(mocks.videoModelsCacheRepo.set).not.toHaveBeenCalled();
    expect(mocks.modelsSyncRepo.set).not.toHaveBeenCalled();
  });

  it('getLastSync ignores live legacy sync metadata in mock mode', async () => {
    vi.stubEnv('MOCK_AI', 'true');
    mocks.getProviderDefinition.mockReturnValue(mocks.openRouterProvider);
    mocks.providerSyncRepo.get.mockReturnValue(null);

    expect(getLastSync('openrouter')).toBeNull();
    expect(mocks.modelsSyncRepo.get).not.toHaveBeenCalled();
  });

  it('autoSyncIfStale does not read live legacy sync metadata in mock mode', async () => {
    vi.stubEnv('MOCK_AI', 'true');
    mocks.settingsRepo.get.mockReturnValue(mocks.settings);
    mocks.getProviderDefinition.mockReturnValue(mocks.openRouterProvider);
    mocks.providerSyncRepo.get.mockReturnValue(null);

    await autoSyncIfStale();

    expect(mocks.modelsSyncRepo.get).not.toHaveBeenCalled();
    expect(mocks.providerSyncRepo.set).not.toHaveBeenCalled();
  });
});

describe('provider-aware image generation and prompt completion', () => {
  it.each([
    { model: 'vendor/image', dedicated: true, mode: 'images' },
    { model: 'vendor/chat', dedicated: false, mode: 'chat' },
  ] as const)(
    'routes $model through one resolved context in $mode mode',
    async ({ model, dedicated, mode }) => {
      mocks.settings.activeProviderId = 'apx24';
      mocks.providerModelCacheRepo.get.mockReturnValue(
        cachedCatalog([capabilities(model, { isDedicatedImageModel: dedicated })]),
      );

      const result = await generateImage({ model, prompt: 'a cat' });

      expect(result.generation.status).toBe('completed');
      expect(result.media).toHaveLength(1);
      expect(mocks.getApiKey).toHaveBeenCalledTimes(1);
      expect(mocks.getApiKey).toHaveBeenCalledWith('apx24');
      expect(mocks.createProviderClient).toHaveBeenCalledTimes(1);
      expect(mocks.apxClient.generateImage).toHaveBeenCalledWith(
        model,
        expect.objectContaining({
          model,
          ...(dedicated ? { prompt: 'a cat' } : { modalities: ['image', 'text'] }),
        }),
        mode,
      );
      expect(mocks.openRouterClient.generateImage).not.toHaveBeenCalled();
    },
  );

  it('rejects image edits when the provider advertises input but defers reference edits', async () => {
    mocks.settings.activeProviderId = 'apx24';
    mocks.providerModelCacheRepo.get.mockReturnValue(
      cachedCatalog([
        capabilities('vendor/image', {
          supportsImageInput: true,
          supportsReferenceImages: false,
          supportedGenerationTypes: ['text-to-image'],
        }),
      ]),
    );

    await expect(
      generateImage({
        model: 'vendor/image',
        prompt: 'a cat',
        referenceImages: [{ url: IMAGE_URL }],
      }),
    ).rejects.toMatchObject({ code: 'unsupported_parameter', httpStatus: 400 });

    expect(mocks.apxClient.generateImage).not.toHaveBeenCalled();
  });

  it('does not deduplicate identical in-flight image requests across providers', async () => {
    mocks.providerModelCacheRepo.get.mockReturnValue(cachedCatalog([capabilities('vendor/chat')]));
    let releaseFirst!: (value: { images: Array<{ url: string }> }) => void;
    const firstResult = new Promise<{ images: Array<{ url: string }> }>((resolve) => {
      releaseFirst = resolve;
    });
    mocks.openRouterClient.generateImage.mockReturnValueOnce(firstResult);
    const input = { model: 'vendor/chat', prompt: 'same prompt' };

    const firstPromise = generateImage(input);
    await vi.waitFor(() => expect(mocks.generationRepo.rows.size).toBe(1));
    mocks.settings.activeProviderId = 'apx24';
    const boundaryCalls =
      mocks.createProviderClient.mock.calls.length + mocks.fetch.mock.calls.length;
    const secondPromise = generateImage(input);
    await vi.waitFor(() =>
      expect(
        mocks.createProviderClient.mock.calls.length + mocks.fetch.mock.calls.length,
      ).toBeGreaterThan(boundaryCalls),
    );
    releaseFirst({ images: [{ url: IMAGE_URL }] });
    const [firstOutcome, secondOutcome] = await Promise.allSettled([firstPromise, secondPromise]);
    if (firstOutcome.status === 'rejected') throw firstOutcome.reason;
    if (secondOutcome.status === 'rejected') throw secondOutcome.reason;
    const first = firstOutcome.value;
    const second = secondOutcome.value;

    expect(mocks.apxClient.generateImage).toHaveBeenCalledTimes(1);
    expect(second.generation.id).not.toBe(first.generation.id);
    expect(second.media[0]?.id).not.toBe(first.media[0]?.id);
  });

  it('uses the active provider assistant preference for prompt completion', async () => {
    mocks.settings.activeProviderId = 'apx24';

    const result = await enhancePrompt('a cat', 'video', 'enhance', 'French');

    expect(result).toEqual({ original: 'a cat', enhanced: 'enhanced prompt' });
    expect(mocks.apxClient.completeText).toHaveBeenCalledWith(
      [expect.objectContaining({ role: 'system' }), { role: 'user', content: 'a cat' }],
      { model: 'vendor/apx-assistant', temperature: 0.7 },
    );
    expect(mocks.openRouterClient.completeText).not.toHaveBeenCalled();
  });

  it('requires an assistant preference for APX24 instead of using an OpenRouter default', async () => {
    mocks.settings.activeProviderId = 'apx24';
    mocks.settings.providerPreferences = {};

    await expect(enhancePrompt('a cat', 'image', 'enhance')).rejects.toMatchObject({
      code: 'assistant_model_required',
      retryable: false,
      userMessage: expect.stringContaining('Settings'),
    });
    expect(mocks.apxClient.completeText).not.toHaveBeenCalled();
    expect(mocks.openRouterClient.completeText).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('uses the legacy global assistant model only for OpenRouter without a provider preference', async () => {
    mocks.settings.providerPreferences = {};

    await enhancePrompt('a cat', 'image', 'enhance');

    expect(mocks.openRouterClient.completeText).toHaveBeenCalledWith(expect.any(Array), {
      model: 'legacy/global-assistant',
      temperature: 0.7,
    });
    expect(mocks.apxClient.completeText).not.toHaveBeenCalled();
  });

  it('lets the OpenRouter provider assistant preference override the legacy global value', async () => {
    await enhancePrompt('a cat', 'image', 'enhance');

    expect(mocks.openRouterClient.completeText).toHaveBeenCalledWith(expect.any(Array), {
      model: 'vendor/openrouter-assistant',
      temperature: 0.7,
    });
  });

  it('short-circuits mock enhancement before settings and preserves image/video styles', async () => {
    vi.stubEnv('MOCK_AI', 'true');
    const enhanceMock = vi.spyOn(mockProvider, 'enhancePrompt');
    mocks.settingsRepo.get.mockImplementation(() => {
      throw new Error('mock prompt enhancement must not read settings');
    });

    const video = await enhancePrompt('a cat', 'video', 'enhance');
    const image = await enhancePrompt('a cat', 'image', 'enhance');

    expect(video.enhanced).toContain('smooth camera movement');
    expect(image.enhanced).toContain('highly detailed, professional composition');
    expect(enhanceMock).toHaveBeenNthCalledWith(1, 'a cat', 'video');
    expect(enhanceMock).toHaveBeenNthCalledWith(2, 'a cat', 'image');
    expect(mocks.settingsRepo.get).not.toHaveBeenCalled();
    expect(mocks.createProviderClient).not.toHaveBeenCalled();
  });

  it('keeps mock image and prompt operations provider-independent and credential-free', async () => {
    vi.stubEnv('MOCK_AI', 'true');
    mocks.settings.activeProviderId = 'apx24';
    for (const credentialCall of [mocks.getApiKey, mocks.getState, mocks.markValidated]) {
      credentialCall.mockImplementation(() => {
        throw new Error('mock mode must not read credentials');
      });
    }

    const image = await generateImage({ model: 'mock/flux-studio', prompt: 'a cat' });
    const enhanced = await enhancePrompt('a cat', 'video', 'enhance');

    expect(image.generation.status).toBe('completed');
    expect(image.media[0]?.filePath).toBe('generated/image.png');
    expect(enhanced.enhanced).toContain('smooth camera movement');
    expect(mocks.getApiKey).not.toHaveBeenCalled();
    expect(mocks.getState).not.toHaveBeenCalled();
    expect(mocks.markValidated).not.toHaveBeenCalled();
    expect(mocks.createProviderClient).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

describe('provider-aware API key validation', () => {
  it('validates and marks the selected provider key', async () => {
    mocks.settings.activeProviderId = 'apx24';

    await expect(validateApiKey()).resolves.toEqual({ valid: true, label: 'test-key' });

    expect(mocks.getState).toHaveBeenCalledWith('apx24');
    expect(mocks.getApiKey).toHaveBeenCalledWith('apx24');
    expect(mocks.apxClient.validateApiKey).toHaveBeenCalledTimes(1);
    expect(mocks.markValidated).toHaveBeenCalledWith('apx24');
    expect(mocks.openRouterClient.validateApiKey).not.toHaveBeenCalled();
  });

  it('honors an explicit provider instead of the active provider', async () => {
    mocks.settings.activeProviderId = 'apx24';

    await validateApiKey('openrouter');

    expect(mocks.getState).toHaveBeenCalledWith('openrouter');
    expect(mocks.getApiKey).toHaveBeenCalledWith('openrouter');
    expect(mocks.markValidated).toHaveBeenCalledWith('openrouter');
  });

  it('returns invalid without constructing a client when the provider key is not configured', async () => {
    mocks.getState.mockReturnValue({ status: 'not-configured' });

    await expect(validateApiKey('apx24')).resolves.toEqual({ valid: false });
    expect(mocks.getApiKey).not.toHaveBeenCalled();
    expect(mocks.createProviderClient).not.toHaveBeenCalled();
    expect(mocks.markValidated).not.toHaveBeenCalled();
  });

  it('returns mock validation before settings or provider lookup and without credentials', async () => {
    vi.stubEnv('MOCK_AI', 'true');
    mocks.settingsRepo.get.mockImplementation(() => {
      throw new Error('mock validation must not read settings');
    });
    mocks.getProviderDefinition.mockReturnValue(undefined);

    await expect(validateApiKey()).resolves.toEqual({ valid: true, label: 'mock' });
    expect(mocks.settingsRepo.get).not.toHaveBeenCalled();
    expect(mocks.getProviderDefinition).not.toHaveBeenCalled();
    expect(mocks.getApiKey).not.toHaveBeenCalled();
    expect(mocks.getState).not.toHaveBeenCalled();
    expect(mocks.markValidated).not.toHaveBeenCalled();
    expect(mocks.createProviderClient).not.toHaveBeenCalled();
  });
});
