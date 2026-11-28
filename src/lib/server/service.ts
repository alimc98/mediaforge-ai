/**
 * MediaForge service layer — server-side orchestration.
 *
 * Combines: OpenRouterClient (or mock), capability validation, persistence,
 * and media storage. API routes are thin wrappers over these functions.
 */
import { OpenRouterClient } from '@/lib/openrouter/client';
import { mockProvider } from '@/lib/openrouter/mock';
import {
  parseImageModelCapabilities,
  parseModelCapabilities,
  parseVideoModelCapabilities,
} from '@/lib/openrouter/capabilities';
import { buildDedicatedImageRequest, buildChatImageRequest } from '@/lib/server/request-builder';
import { credentialStore } from '@/lib/server/credentials';
import { isMockMode } from '@/lib/server/paths';
import { mediaStorage } from '@/lib/server/media-storage';
import {
  generationRepo,
  jobRepo,
  mediaRepo,
  modelsCacheRepo,
  imagesModelsCacheRepo,
  endpointsCacheRepo,
  modelsSyncRepo,
  videoModelsCacheRepo,
  promptHistoryRepo,
  settingsRepo,
  usageRepo,
} from '@/lib/server/db';
import { AppError } from '@/lib/server/errors';
import { logger } from '@/lib/server/logger';
import { isAuthRequiredUrl } from '@/lib/openrouter/video-contract';
import type {
  Generation,
  GenerationJob,
  MediaAsset,
  ModelCapabilities,
  ModelsSyncMeta,
  OpenRouterImageModel,
  OpenRouterModel,
  OpenRouterVideoModel,
  PricingSchemeLine,
  PromptEnhancement,
} from '@/lib/types';
import type { ImageGenerationInput, VideoGenerationInput } from '@/lib/validation/schemas';

const MODELS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

// ── Provider access ─────────────────────────────────────────────────────────

function getClient(): OpenRouterClient {
  const key = credentialStore.getApiKey();
  if (!key) {
    throw new AppError('missing_api_key', 'No API key configured', 401);
  }
  return new OpenRouterClient(key);
}

/** Returns the active provider facade (mock or real client). */
function provider() {
  if (isMockMode()) return mockProvider;
  return getClient();
}

// ── Models & capabilities ───────────────────────────────────────────────────

export async function getModels(forceRefresh = false): Promise<OpenRouterModel[]> {
  if (isMockMode()) return mockProvider.getModels();

  const cached = modelsCacheRepo.get();
  if (!forceRefresh && cached && Date.now() - new Date(cached.fetchedAt).getTime() < MODELS_CACHE_TTL_MS) {
    return cached.models;
  }

  const models = await getClient().getModels();
  modelsCacheRepo.set(models);
  return models;
}

/** Dedicated image catalog from /api/v1/images/models (48+ models). */
export async function getImagesModels(forceRefresh = false): Promise<OpenRouterImageModel[]> {
  if (isMockMode()) return mockProvider.getImagesModels();

  const cached = imagesModelsCacheRepo.get();
  if (!forceRefresh && cached && Date.now() - new Date(cached.fetchedAt).getTime() < MODELS_CACHE_TTL_MS) {
    return cached.models;
  }

  const models = await getClient().getImagesModels();
  imagesModelsCacheRepo.set(models);
  return models;
}

/** Video catalog from /api/v1/videos/models (structured capabilities). */
export async function getVideoModels(forceRefresh = false): Promise<OpenRouterVideoModel[]> {
  if (isMockMode()) return mockProvider.getVideoModels();

  const cached = videoModelsCacheRepo.get();
  if (!forceRefresh && cached && Date.now() - new Date(cached.fetchedAt).getTime() < MODELS_CACHE_TTL_MS) {
    return cached.models;
  }

  const models = await getClient().getVideoModels();
  videoModelsCacheRepo.set(models);
  return models;
}

/** Fetch and cache pricing/passthrough metadata for one dedicated image model. */
async function enrichImageModel(modelId: string): Promise<{ pricingScheme?: PricingSchemeLine[]; passthrough: string[] }> {
  const cached = endpointsCacheRepo.get(modelId);
  if (cached) {
    return { pricingScheme: cached.pricingScheme, passthrough: cached.passthrough ?? [] };
  }
  try {
    const ep = await getClient().getImageModelEndpoints(modelId);
    endpointsCacheRepo.set(modelId, { pricingScheme: ep.pricing, passthrough: ep.passthrough });
    return { pricingScheme: ep.pricing.length > 0 ? ep.pricing : undefined, passthrough: ep.passthrough };
  } catch (err) {
    // Endpoint metadata is enrichment, not critical — degrade gracefully.
    logger.warn('models.endpoints_fetch_failed', { modelId, error: err instanceof Error ? err.message : 'unknown' });
    return { passthrough: [] };
  }
}

/**
 * Merged capability list: dedicated image models (48+, structured parameter
 * descriptors + endpoint pricing), video models, then chat-completions
 * image-capable models — deduplicated by id (dedicated catalog wins).
 */
export async function getAllCapabilities(forceRefresh = false): Promise<ModelCapabilities[]> {
  const [chatModels, videoModels, imageModels] = await Promise.all([
    getModels(forceRefresh),
    getVideoModels(forceRefresh),
    getImagesModels(forceRefresh),
  ]);

  const byId = new Map<string, ModelCapabilities>();

  for (const m of imageModels) {
    const caps = parseImageModelCapabilities(m);
    const enriched = endpointsCacheRepo.get(m.id);
    if (enriched?.pricingScheme?.length) caps.pricingScheme = enriched.pricingScheme;
    if (enriched?.passthrough?.length) {
      caps.allowedPassthroughParameters = enriched.passthrough;
      const known = new Set(caps.parameters.map((d) => d.key));
      for (const key of enriched.passthrough) {
        if (!known.has(key)) {
          caps.parameters.push({
            key,
            label: key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
            type: 'text',
            group: 'provider',
            scope: 'image',
          });
        }
      }
    }
    byId.set(caps.id, caps);
  }

  for (const m of videoModels) {
    const caps = parseVideoModelCapabilities(m);
    if (!byId.has(caps.id)) byId.set(caps.id, caps);
  }

  for (const m of chatModels.map(parseModelCapabilities)) {
    if (!byId.has(m.id)) byId.set(m.id, m);
  }

  return [...byId.values()];
}

export async function getCapabilities(modelId: string): Promise<ModelCapabilities> {
  const all = await getAllCapabilities();
  const caps = all.find((m) => m.id === modelId);
  if (!caps) {
    throw new AppError('model_unavailable', `Model ${modelId} not found in catalog`, 404);
  }
  return caps;
}

/**
 * Full model synchronization: refresh all three catalogs, enrich dedicated
 * image models with endpoint pricing/passthrough data, and record sync
 * metadata. Used by the manual "Update Models" button and the auto-sync.
 */
export async function syncModels(trigger: 'auto' | 'manual'): Promise<ModelsSyncMeta> {
  const startedAt = Date.now();
  if (!isMockMode()) {
    const client = getClient();
    const [chatModels, videoModels, imageModels] = await Promise.all([
      client.getModels(),
      client.getVideoModels().catch(() => []),
      client.getImagesModels().catch(() => []),
    ]);
    modelsCacheRepo.set(chatModels);
    videoModelsCacheRepo.set(videoModels);
    imagesModelsCacheRepo.set(imageModels);

    // Enrich dedicated image models with pricing/passthrough (batched).
    const ids = imageModels.map((m) => m.id).slice(0, 80);
    for (let i = 0; i < ids.length; i += 8) {
      await Promise.all(ids.slice(i, i + 8).map((id) => enrichImageModel(id)));
    }

    const meta: ModelsSyncMeta = {
      syncedAt: new Date().toISOString(),
      imageCount: imageModels.length,
      videoCount: videoModels.length,
      chatCount: chatModels.length,
      durationMs: Date.now() - startedAt,
      trigger,
    };
    modelsSyncRepo.set(meta);
    logger.info('models.synced', { trigger, imageCount: meta.imageCount, videoCount: meta.videoCount });
    return meta;
  }

  // Mock mode: populate caches from the mock provider.
  modelsCacheRepo.set(mockProvider.getModels());
  videoModelsCacheRepo.set(mockProvider.getVideoModels());
  imagesModelsCacheRepo.set(mockProvider.getImagesModels());
  const meta: ModelsSyncMeta = {
    syncedAt: new Date().toISOString(),
    imageCount: mockProvider.getImagesModels().length,
    videoCount: mockProvider.getVideoModels().length,
    chatCount: mockProvider.getModels().length,
    durationMs: Date.now() - startedAt,
    trigger,
  };
  modelsSyncRepo.set(meta);
  return meta;
}

/** Last sync metadata (or null when never synced). */
export function getLastSync(): ModelsSyncMeta | null {
  return modelsSyncRepo.get();
}

/** Auto-sync when the cached catalog is older than MODELS_SYNC_MINUTES. */
export async function autoSyncIfStale(): Promise<void> {
  const minutes = Number(process.env.MODELS_SYNC_MINUTES ?? 15);
  const last = modelsSyncRepo.get();
  const stale = !last || Date.now() - new Date(last.syncedAt).getTime() > minutes * 60_000;
  if (stale) {
    try {
      await syncModels('auto');
    } catch (err) {
      // Never fail a read because auto-sync failed — serve the cache.
      logger.warn('models.autosync_failed', { error: err instanceof Error ? err.message : 'unknown' });
    }
  }
}

// ── Capability validation ───────────────────────────────────────────────────

// ── Capability validation ───────────────────────────────────────────────────

function assertSupported(value: string | undefined, supported: string[], label: string): void {
  if (!value || value === 'auto') return;
  if (supported.length > 0 && !supported.includes(value)) {
    throw new AppError(
      'unsupported_value',
      `${label} "${value}" is not supported by this model`,
      400,
      `This model does not support ${label} "${value}". Choose one of the listed options.`,
      false,
      { supported },
    );
  }
}

function validateImageRequest(caps: ModelCapabilities, input: ImageGenerationInput): void {
  if (!caps.supportsImageGeneration) {
    throw new AppError('unsupported_parameter', `Model ${caps.id} cannot generate images`, 400, 'This model cannot generate images. Select an image model.');
  }
  if (input.referenceImages?.length && !caps.supportsImageInput) {
    throw new AppError('unsupported_parameter', 'Model does not accept image input', 400, 'This model does not support reference images. Remove the uploaded image or pick an image-to-image model.');
  }
  // Dedicated models declare reference bounds (input_references min/max).
  if (caps.isDedicatedImageModel) {
    const refCount = input.referenceImages?.length ?? 0;
    if (caps.maxReferenceImages !== undefined && refCount > caps.maxReferenceImages) {
      throw new AppError('unsupported_value', `Too many reference images (${refCount})`, 400, `This model supports at most ${caps.maxReferenceImages} reference image(s).`);
    }
    if (caps.minReferenceImages !== undefined && caps.minReferenceImages > 0 && refCount < caps.minReferenceImages) {
      throw new AppError('unsupported_value', `Requires ${caps.minReferenceImages} reference image(s)`, 400, `This model requires at least ${caps.minReferenceImages} reference image(s). Upload one to continue.`);
    }
  }
  assertSupported(input.aspectRatio, caps.supportedAspectRatios, 'aspect ratio');
  assertSupported(input.resolution, caps.supportedResolutions, 'resolution');
  if (input.n && input.n > caps.maxOutputs) {
    throw new AppError('unsupported_parameter', `Model supports at most ${caps.maxOutputs} outputs`, 400, `This model supports at most ${caps.maxOutputs} output(s).`);
  }
  if (input.negativePrompt && !caps.supportsNegativePrompt) {
    // Silently drop rather than fail — negative prompt is optional.
    input.negativePrompt = undefined;
  }
  if (typeof input.seed === 'number' && !caps.supportsSeed) {
    input.seed = undefined;
  }
}

function validateVideoRequest(caps: ModelCapabilities, input: VideoGenerationInput): void {
  if (!caps.supportsVideoGeneration) {
    throw new AppError('unsupported_parameter', `Model ${caps.id} cannot generate videos`, 400, 'This model cannot generate videos. Select a video model.');
  }
  if (input.firstFrame && !caps.supportsFirstFrame) {
    throw new AppError('unsupported_parameter', 'Model does not support first frame', 400, 'This model does not support a first-frame image. Remove it or pick a model that supports image-to-video.');
  }
  if (input.lastFrame && !caps.supportsLastFrame) {
    throw new AppError('unsupported_parameter', 'Model does not support last frame', 400, 'This model does not support a last-frame image.');
  }
  if (input.referenceImages?.length && !caps.supportsReferenceImages) {
    throw new AppError('unsupported_parameter', 'Model does not support reference images', 400, 'This model does not support reference images.');
  }
  assertSupported(input.aspectRatio, caps.supportedAspectRatios, 'aspect ratio');
  assertSupported(input.resolution, caps.supportedResolutions, 'resolution');
  if (input.size && caps.supportedSizes.length > 0 && !caps.supportedSizes.includes(input.size)) {
    throw new AppError(
      'unsupported_value',
      `Size ${input.size} not supported`,
      400,
      `This model supports only these sizes: ${caps.supportedSizes.join(', ')}.`,
      false,
      { supported: caps.supportedSizes },
    );
  }
  if (typeof input.duration === 'number' && caps.supportedDurations.length > 0 && !caps.supportedDurations.includes(input.duration)) {
    throw new AppError(
      'unsupported_value',
      `Duration ${input.duration}s not supported`,
      400,
      `This model supports only these durations: ${caps.supportedDurations.join(', ')} seconds.`,
      false,
      { supported: caps.supportedDurations },
    );
  }
  if (typeof input.seed === 'number' && !caps.supportsSeed) {
    input.seed = undefined;
  }
}

// ── Image generation flow ───────────────────────────────────────────────────

export interface ImageGenerationResponse {
  generation: Generation;
  media: MediaAsset[];
}

/**
 * Cost protection: an in-flight registry keyed by a hash of the normalized
 * request. A duplicate click, React Strict Mode double-invoke, or a race
 * that submits the identical request while one is already running shares
 * the SAME generation instead of paying twice. Entries clear on settle.
 */
const inFlight = new Map<string, Promise<ImageGenerationResponse>>();

function imageRequestHash(model: string, input: ImageGenerationInput): string {
  // Data URLs are huge — hash them, never store them.
  const crypto = require('crypto') as typeof import('crypto');
  const refs = (input.referenceImages ?? []).map((r) => r.url.slice(0, 128)).join('|');
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        model,
        prompt: input.prompt,
        a: input.aspectRatio,
        r: input.resolution,
        s: input.size,
        q: input.quality,
        of: input.outputFormat,
        bg: input.background,
        oc: input.outputCompression,
        n: input.n,
        seed: input.seed,
        refs,
        po: JSON.stringify(input.providerOptions ?? {}),
      }),
    )
    .digest('hex')
    .slice(0, 32);
}

export async function generateImage(input: ImageGenerationInput): Promise<ImageGenerationResponse> {
  const caps = await getCapabilities(input.model);
  validateImageRequest(caps, input);

  const hash = imageRequestHash(input.model, input);
  const existing = inFlight.get(hash);
  if (existing) {
    logger.info('image.dedup_inflight', { model: input.model, hash });
    return existing;
  }

  const task = generateImageInner(caps, input, hash);
  inFlight.set(hash, task);
  try {
    return await task;
  } finally {
    inFlight.delete(hash);
  }
}

async function generateImageInner(
  caps: ModelCapabilities,
  input: ImageGenerationInput,
  hash: string,
): Promise<ImageGenerationResponse> {

  const generation = generationRepo.create({
    type: input.referenceImages?.length ? 'image-to-image' : 'text-to-image',
    mediaKind: 'image',
    model: caps.id,
    provider: caps.provider,
    prompt: input.prompt,
    negativePrompt: input.negativePrompt,
    settings: {
      aspectRatio: input.aspectRatio,
      resolution: input.resolution,
      quality: input.quality,
      n: input.n,
      seed: input.seed,
    },
    status: 'processing',
    mediaIds: [],
  });

  promptHistoryRepo.add(input.prompt, caps.id, generation.type);

  const startedAt = Date.now();
  try {
    // Route by catalog origin (not model lists): dedicated-catalog models
    // use the Images API; chat-completions image models use modalities.
    // Both builders validate capabilities and DROP unsupported parameters
    // before any paid call is made.
    let result: { images: Array<{ url: string }>; usage?: { cost?: number; prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }; provider?: string };
    let diagnostics: { sent: string[]; dropped: string[] };
    if (caps.isDedicatedImageModel && !isMockMode()) {
      const built = buildDedicatedImageRequest(caps, input);
      diagnostics = { sent: Object.keys(built.body), dropped: built.dropped };
      result = await getClient().generateImageWithBody(caps.id, built.body);
    } else if (caps.isDedicatedImageModel) {
      const built = buildDedicatedImageRequest(caps, input);
      diagnostics = { sent: Object.keys(built.body), dropped: built.dropped };
      result = await mockProvider.generateImageWithBody(caps.id, built.body);
    } else if (!isMockMode()) {
      const built = buildChatImageRequest(caps, input);
      diagnostics = { sent: Object.keys(built.body), dropped: built.dropped };
      result = await getClient().generateChatImageWithBody(caps.id, built.body);
    } else {
      const built = buildChatImageRequest(caps, input);
      diagnostics = { sent: Object.keys(built.body), dropped: built.dropped };
      result = await mockProvider.generateChatImageWithBody(caps.id, built.body);
    }

    logger.info('image.request_built', {
      model: caps.id,
      sent: diagnostics.sent,
      droppedParams: diagnostics.dropped,
    });
    const media: MediaAsset[] = [];
    for (const img of result.images) {
      const saved = await mediaStorage.saveFromDataUrl(img.url);
      const asset = mediaRepo.create({
        kind: 'image',
        generationId: generation.id,
        prompt: input.prompt,
        negativePrompt: input.negativePrompt,
        model: caps.id,
        provider: result.provider ?? caps.provider,
        settings: generation.settings,
        url: `/api/media/${generation.id}/file`,
        filePath: saved.filePath,
        aspectRatio: input.aspectRatio,
        resolution: input.resolution,
        seed: input.seed,
        costEstimate: result.usage?.cost,
      });
      // Per-asset URL must be unique — patch with the asset id.
      const withUrl = mediaRepo.update(asset.id, { url: `/api/media/${asset.id}/file` });
      media.push(withUrl ?? asset);
    }

    const durationMs = Date.now() - startedAt;
    const cost = result.usage?.cost;
    const updated = generationRepo.update(generation.id, {
      status: 'completed',
      completedAt: new Date().toISOString(),
      durationMs,
      mediaIds: media.map((m) => m.id),
      costEstimate: cost,
    });

    if (cost !== undefined) {
      usageRepo.add({ generationId: generation.id, model: caps.id, mediaKind: 'image', costEstimate: cost });
    }

    logger.info('image.generated', { generationId: generation.id, model: caps.id, durationMs, images: media.length });

    return { generation: updated ?? generation, media };
  } catch (err) {
    const appErr = err instanceof AppError ? err : new AppError('generation_failed', String(err), 500);
    generationRepo.update(generation.id, {
      status: 'failed',
      completedAt: new Date().toISOString(),
      error: {
        code: appErr.code,
        message: appErr.message,
        userMessage: appErr.userMessage,
        retryable: appErr.retryable,
      },
    });
    throw appErr;
  }
}

// ── Stale job reaper ────────────────────────────────────────────────────────

/**
 * Jobs stuck in queued/processing longer than JOB_STALE_MINUTES (default 120)
 * are marked expired. This handles: provider outages, server restarts with
 * in-memory provider state lost (mock mode), and abandoned jobs. Called from
 * the jobs-list and poll endpoints so the queue self-heals without waiting
 * for a specific page visit.
 */
export function reapStaleJobs(): number {
  const staleMinutes = Number(process.env.JOB_STALE_MINUTES ?? 120);
  const cutoff = Date.now() - (Number.isFinite(staleMinutes) && staleMinutes > 0 ? staleMinutes : 120) * 60_000;
  let reaped = 0;

  for (const job of jobRepo.active()) {
    if (new Date(job.updatedAt).getTime() < cutoff) {
      jobRepo.update(job.id, {
        status: 'expired',
        statusMessage: 'Job expired before completing',
        error: {
          code: 'job_expired',
          message: `Job did not reach a terminal state within ${staleMinutes} minutes`,
          userMessage: 'This job expired before completing (provider timeout or app restart). You can retry it.',
          retryable: true,
        },
      });
      if (job.generationId) {
        generationRepo.update(job.generationId, {
          status: 'expired',
          error: {
            code: 'job_expired',
            message: 'Job expired',
            userMessage: 'This job expired before completing. You can retry it.',
            retryable: true,
          },
        });
      }
      reaped++;
    }
  }
  if (reaped > 0) {
    logger.info('jobs.reaped_stale', { count: reaped });
  }
  return reaped;
}

// ── Video job flow ──────────────────────────────────────────────────────────

export async function createVideoJob(input: VideoGenerationInput): Promise<GenerationJob> {
  const caps = await getCapabilities(input.model);
  validateVideoRequest(caps, input);

  const generation = generationRepo.create({
    type: input.firstFrame || input.referenceImages?.length ? 'image-to-video' : 'text-to-video',
    mediaKind: 'video',
    model: caps.id,
    provider: caps.provider,
    prompt: input.prompt,
    negativePrompt: input.negativePrompt,
    settings: {
      duration: input.duration,
      resolution: input.resolution,
      aspectRatio: input.aspectRatio,
      fps: input.fps,
      audio: input.audio,
      seed: input.seed,
    },
    status: 'queued',
    mediaIds: [],
  });

  promptHistoryRepo.add(input.prompt, caps.id, generation.type);

  try {
    const handle = await provider().createVideoJob({ ...input, size: input.size });
    const job = jobRepo.create({
      providerJobId: handle.jobId,
      type: generation.type,
      mediaKind: 'video',
      model: caps.id,
      prompt: input.prompt,
      negativePrompt: input.negativePrompt,
      settings: { ...generation.settings, size: input.size },
      status: handle.status,
      generationId: generation.id,
    });
    logger.info('video.job_created', { jobId: job.id, providerJobId: handle.jobId, model: caps.id });
    return job;
  } catch (err) {
    const appErr = err instanceof AppError ? err : new AppError('generation_failed', String(err), 500);
    generationRepo.update(generation.id, {
      status: 'failed',
      completedAt: new Date().toISOString(),
      error: {
        code: appErr.code,
        message: appErr.message,
        userMessage: appErr.userMessage,
        retryable: appErr.retryable,
      },
    });
    throw appErr;
  }
}

/**
 * Poll a video job: checks provider status, and on completion downloads the
 * video into local storage and finalizes the generation record.
 * Called by GET /api/video/[id] — safe to call repeatedly.
 */
export async function pollVideoJob(jobId: string): Promise<GenerationJob> {
  const job = jobRepo.get(jobId);
  if (!job) throw new AppError('not_found', `Job ${jobId} not found`, 404);

  if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled' || job.status === 'expired') {
    return job; // terminal — no provider call
  }

  try {
    const status = await provider().getVideoJob(job.providerJobId ?? '');

    if (status.status === 'completed') {
      // Resolve the video buffer. unsigned_urls entries are NOT guaranteed to
      // be pre-signed (BytePlus/ByteDance storage 401s on a bare fetch), so:
      //   • pre-signed-looking URLs → direct download;
      //   • auth-looking URLs or no URL at all → OpenRouter's authenticated
      //     /videos/{id}/content stream for the matching output index;
      //   • if a direct download still 401s, downloadVideo() itself falls
      //     back to the content endpoint transparently.
      // Mock mode returns a data URL directly.
      const client = new OpenRouterClient(credentialStore.getApiKey() ?? '');
      const urls = status.videoUrls ?? [];
      let buf: Buffer | undefined;
      if (status.videoUrl?.startsWith('data:')) {
        buf = Buffer.from(status.videoUrl.slice(status.videoUrl.indexOf(',') + 1), 'base64');
      } else if (status.videoUrl && !isAuthRequiredUrl(status.videoUrl)) {
        buf = await client.downloadVideo(status.videoUrl, { providerJobId: job.providerJobId ?? undefined, index: urls.indexOf(status.videoUrl) });
      }
      if (!buf && job.providerJobId) {
        const startIndex = status.videoUrl && urls.length > 0 ? Math.max(0, urls.indexOf(status.videoUrl)) : 0;
        if (!buf && status.videoUrl) {
          logger.warn('video.completed_without_url', { jobId: job.id, providerJobId: job.providerJobId });
        }
        try {
          buf = await client.downloadVideoContent(job.providerJobId, startIndex);
        } catch (err) {
          if (buf) throw err;
          // Content endpoint failed too — last resort: try every unsigned URL.
          for (let i = 0; i < urls.length && !buf; i++) {
            const u = urls[i];
            if (!u) continue;
            try {
              buf = await client.downloadVideo(u, { providerJobId: job.providerJobId });
            } catch {
              // try next URL
            }
          }
          if (!buf) throw err;
        }
      }
      if (!buf) {
        throw new AppError(
          'no_video_output',
          'Video completed but no content could be resolved',
          502,
          'The video provider finished the job but returned no downloadable content. You can retry the job.',
        );
      }
      const saved = await mediaStorage.saveVideo(buf);
      const asset = mediaRepo.create({
        kind: 'video',
        generationId: job.generationId ?? '',
        jobId: job.id,
        prompt: job.prompt,
        negativePrompt: job.negativePrompt,
        model: job.model,
        provider: job.model.split('/')[0] ?? 'openrouter',
        settings: job.settings,
        url: `/api/media/${job.id}/file`,
        filePath: saved.filePath,
        resolution: (job.settings.resolution as string) ?? undefined,
        aspectRatio: (job.settings.aspectRatio as string) ?? undefined,
        duration: (job.settings.duration as number) ?? undefined,
        seed: (job.settings.seed as number) ?? undefined,
      });
      mediaRepo.update(asset.id, { url: `/api/media/${asset.id}/file` });

      const updatedJob = jobRepo.update(job.id, {
        status: 'completed',
        progress: 1,
        completedAt: new Date().toISOString(),
        generationId: job.generationId,
      });
      if (job.generationId) {
        generationRepo.update(job.generationId, {
          status: 'completed',
          completedAt: new Date().toISOString(),
          mediaIds: [asset.id],
        });
      }
      logger.info('video.completed', { jobId: job.id });
      return updatedJob ?? job;
    }

    if (status.status === 'failed') {
      const appErr = new AppError('generation_failed', status.error ?? 'Video generation failed', 502, 'Video generation failed on the provider side. You can retry the job.');
      const updatedJob = jobRepo.update(job.id, {
        status: 'failed',
        error: {
          code: appErr.code,
          message: appErr.message,
          userMessage: appErr.userMessage,
          retryable: true,
        },
      });
      if (job.generationId) {
        generationRepo.update(job.generationId, { status: 'failed', error: updatedJob?.error });
      }
      return updatedJob ?? job;
    }

    // queued / processing
    return (
      jobRepo.update(job.id, {
        status: status.status,
        progress: status.progress,
      }) ?? job
    );
  } catch (err) {
    // Transient polling errors must not kill the job — keep it alive.
    if (err instanceof AppError && err.retryable) {
      logger.warn('video.poll_transient_error', { jobId: job.id, code: err.code });
      return job;
    }
    throw err;
  }
}

/** Retry a failed video job by re-submitting to the provider. */
export async function retryVideoJob(jobId: string): Promise<GenerationJob> {
  const job = jobRepo.get(jobId);
  if (!job) throw new AppError('not_found', `Job ${jobId} not found`, 404);
  if (job.status !== 'failed' && job.status !== 'cancelled') {
    throw new AppError('invalid_input', 'Only failed or cancelled jobs can be retried', 400);
  }

  const handle = await provider().createVideoJob({
    model: job.model,
    prompt: job.prompt,
    negativePrompt: job.negativePrompt,
    ...(job.settings as Partial<VideoGenerationInput>),
  });

  return (
    jobRepo.update(job.id, {
      providerJobId: handle.jobId,
      status: handle.status,
      error: undefined,
      progress: undefined,
      retryCount: job.retryCount + 1,
    }) ?? job
  );
}

export function cancelVideoJob(jobId: string): GenerationJob {
  const job = jobRepo.get(jobId);
  if (!job) throw new AppError('not_found', `Job ${jobId} not found`, 404);
  const updated = jobRepo.update(jobId, { status: 'cancelled' });
  if (job.generationId) generationRepo.update(job.generationId, { status: 'cancelled' });
  return updated ?? job;
}

// ── Prompt assistant (GLM-5.3-Flash) ────────────────────────────────────────

const ACTION_INSTRUCTIONS: Record<string, string> = {
  enhance:
    'Expand the user prompt into a rich, structured, professional generation prompt. Add subject detail, composition, lighting, color, mood, and technical quality terms. Keep it concise (under 120 words). Output ONLY the enhanced prompt text.',
  improve:
    'Fix grammar, clarity, and vague wording in the prompt while preserving the user intent. Output ONLY the improved prompt text.',
  rewrite:
    'Rewrite the prompt with a fresh creative angle while preserving the core subject. Output ONLY the rewritten prompt text.',
  translate: 'Translate the prompt into the requested language. Output ONLY the translated prompt text.',
};

export async function enhancePrompt(
  prompt: string,
  kind: 'image' | 'video',
  action: string,
  targetLanguage?: string,
): Promise<PromptEnhancement> {
  if (isMockMode()) {
    const enhanced = await mockProvider.enhancePrompt(prompt, kind);
    return { original: prompt, enhanced };
  }

  const settings = settingsRepo.get();
  const client = getClient();
  const system = `You are a professional prompt engineer for AI ${kind} generation. ${ACTION_INSTRUCTIONS[action] ?? ACTION_INSTRUCTIONS.enhance}${
    targetLanguage ? ` Target language: ${targetLanguage}.` : ''
  }`;
  const { text } = await client.completeText(
    [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
    { model: settings.assistantModel, temperature: 0.7 },
  );

  const cleaned = text.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) {
    throw new AppError('assistant_failed', 'Assistant returned empty response', 502, 'The prompt assistant returned an empty response. Try again.');
  }
  return { original: prompt, enhanced: cleaned };
}

// ── API key ─────────────────────────────────────────────────────────────────

export async function validateApiKey(): Promise<{ valid: boolean; label?: string }> {
  if (isMockMode()) return { valid: true, label: 'mock' };
  const key = credentialStore.getApiKey();
  if (!key) return { valid: false };
  const result = await new OpenRouterClient(key).validateApiKey();
  if (result.valid) credentialStore.markValidated();
  return { valid: result.valid, label: result.label };
}