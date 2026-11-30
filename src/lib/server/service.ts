/**
 * MediaForge service layer — server-side orchestration.
 *
 * Combines provider clients, capability validation, persistence, and media
 * storage. API routes are thin wrappers over these functions.
 */
import { createHash } from 'crypto';
import {
  parseImageModelCapabilities,
  parseModelCapabilities,
  parseVideoModelCapabilities,
} from '@/lib/openrouter/capabilities';
import { createProviderClient } from '@/lib/providers/factory';
import { MockProviderAdapter } from '@/lib/providers/mock-adapter';
import { OPENROUTER_PROVIDER } from '@/lib/providers/registry';
import { getProviderDefinition } from '@/lib/server/provider-registry';
import type {
  ProviderCatalog,
  ProviderClient,
  ProviderDefinition,
  ProviderSnapshot,
} from '@/lib/providers/types';
import { buildDedicatedImageRequest, buildChatImageRequest } from '@/lib/server/request-builder';
import { credentialStore } from '@/lib/server/credentials';
import { loadArvanStorageConfig } from '@/lib/server/storage-settings';
import {
  deleteReferenceObjects,
  storageOpsFor,
  s3DeleteOps,
  uploadReferenceImage,
} from '@/lib/server/object-storage';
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
  providerModelCacheRepo,
  providerSyncRepo,
  providerEndpointsCacheRepo,
  promptHistoryRepo,
  settingsRepo,
  usageRepo,
} from '@/lib/server/db';
import { AppError } from '@/lib/server/errors';
import { logger } from '@/lib/server/logger';
import { isAuthRequiredUrl } from '@/lib/openrouter/video-contract';
import { mockProvider } from '@/lib/openrouter/mock';
import { DEFAULT_SETTINGS } from '@/lib/types';
import type {
  Generation,
  GenerationJob,
  MediaAsset,
  ModelCapabilities,
  ModelsSyncMeta,
  PricingSchemeLine,
  PromptEnhancement,
  ProviderPreferences,
} from '@/lib/types';
import type { ImageGenerationInput, VideoGenerationInput } from '@/lib/validation/schemas';

const MODELS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

// ── Provider access ─────────────────────────────────────────────────────────

export interface ProviderContext {
  definition: ProviderDefinition;
  client: ProviderClient;
  preferences: ProviderPreferences;
}

function unknownProviderError(providerId: string): AppError {
  return new AppError(
    'provider_unavailable',
    `Unknown provider ${providerId}`,
    400,
    'The selected API provider is unavailable. Choose another provider in Settings → API.',
    false,
  );
}

async function getProviderContext(
  providerId?: string,
  snapshot?: ProviderSnapshot,
): Promise<ProviderContext> {
  const settings = settingsRepo.get();
  const id = providerId ?? settings.activeProviderId;
  const registered = getProviderDefinition(id);
  if (!registered) throw unknownProviderError(id);

  const definition: ProviderDefinition = snapshot
    ? {
        ...registered,
        kind: snapshot.kind,
        baseUrl: snapshot.baseUrl,
        configVersion: snapshot.configVersion,
        videoContract: snapshot.videoContract,
      }
    : registered;

  let client: ProviderClient;
  if (isMockMode()) {
    // Mock contexts are provider-independent and must never touch key storage.
    client = new MockProviderAdapter(definition);
  } else {
    const apiKey = credentialStore.getApiKey(id);
    if (!apiKey) {
      throw new AppError(
        'missing_api_key',
        `No API key configured for ${id}`,
        401,
        'The active provider has no API key. Add one in Settings → API.',
        false,
      );
    }
    client = createProviderClient(definition, apiKey);
  }

  return {
    definition,
    client,
    preferences: settings.providerPreferences?.[id] ?? {},
  };
}

function snapshotFor(context: ProviderContext, model: string): ProviderSnapshot {
  return {
    providerId: context.definition.id,
    kind: context.definition.kind,
    baseUrl: context.definition.baseUrl,
    configVersion: context.definition.configVersion,
    videoContract: context.definition.videoContract,
    model,
  };
}

// ── Models & capabilities ───────────────────────────────────────────────────

function isFreshCache(fetchedAt: string): boolean {
  return Date.now() - new Date(fetchedAt).getTime() < MODELS_CACHE_TTL_MS;
}

function applyEndpointMetadata(
  capabilities: ModelCapabilities,
  endpoint: { pricingScheme?: PricingSchemeLine[]; passthrough?: string[] } | null,
): void {
  if (endpoint?.pricingScheme?.length) capabilities.pricingScheme = endpoint.pricingScheme;
  if (endpoint?.passthrough?.length) {
    capabilities.allowedPassthroughParameters = endpoint.passthrough;
    const known = new Set(capabilities.parameters.map((parameter) => parameter.key));
    for (const key of endpoint.passthrough) {
      if (!known.has(key)) {
        capabilities.parameters.push({
          key,
          label: key.replace(/_/g, ' ').replace(/\b\w/g, (character) => character.toUpperCase()),
          type: 'text',
          group: 'provider',
          scope: 'image',
        });
      }
    }
  }
}

function persistEndpointMetadata(
  providerId: string,
  configVersion: number,
  capabilities: ModelCapabilities[],
): void {
  for (const model of capabilities) {
    if (!model.isDedicatedImageModel) continue;
    const data: { pricingScheme?: PricingSchemeLine[]; passthrough?: string[] } = {};
    if (model.pricingScheme?.length) data.pricingScheme = model.pricingScheme;
    if (model.allowedPassthroughParameters?.length) {
      data.passthrough = model.allowedPassthroughParameters;
    }
    if (data.pricingScheme || data.passthrough) {
      providerEndpointsCacheRepo.set(providerId, configVersion, model.id, data);
    }
  }
}

function catalogFromLegacyOpenRouterCaches(configVersion: number): ProviderCatalog | null {
  const chat = modelsCacheRepo.get();
  const video = videoModelsCacheRepo.get();
  const image = imagesModelsCacheRepo.get();
  if (!chat || !video || !image) return null;
  if (![chat, video, image].every((entry) => isFreshCache(entry.fetchedAt))) return null;

  const byId = new Map<string, ModelCapabilities>();
  for (const model of image.models) {
    const capabilities = parseImageModelCapabilities(model);
    const endpoint =
      providerEndpointsCacheRepo.get('openrouter', configVersion, model.id) ??
      endpointsCacheRepo.get(model.id);
    applyEndpointMetadata(capabilities, endpoint);
    persistEndpointMetadata('openrouter', configVersion, [capabilities]);
    byId.set(capabilities.id, capabilities);
  }
  for (const model of video.models) {
    const capabilities = parseVideoModelCapabilities(model);
    if (!byId.has(capabilities.id)) byId.set(capabilities.id, capabilities);
  }
  for (const model of chat.models) {
    const capabilities = parseModelCapabilities(model);
    if (!byId.has(capabilities.id)) byId.set(capabilities.id, capabilities);
  }

  return {
    capabilities: [...byId.values()],
    counts: {
      image: image.models.length,
      video: video.models.length,
      chat: chat.models.length,
    },
  };
}

async function getProviderCatalog(
  context: ProviderContext,
  forceRefresh = false,
): Promise<ProviderCatalog> {
  if (isMockMode()) return context.client.loadCatalog();

  const { id, configVersion } = context.definition;
  const cached = providerModelCacheRepo.get(id, configVersion);
  if (!forceRefresh && cached && isFreshCache(cached.fetchedAt)) {
    return { capabilities: cached.capabilities, counts: cached.counts };
  }

  // Migrate a legacy OpenRouter catalog only when all three raw catalogs are
  // present and fresh. A partial or stale set must never become a merged catalog.
  if (!forceRefresh && !cached && id === 'openrouter') {
    const legacy = catalogFromLegacyOpenRouterCaches(configVersion);
    if (legacy) {
      providerModelCacheRepo.set(id, configVersion, legacy);
      return legacy;
    }
  }

  const catalog = await context.client.loadCatalog();
  persistEndpointMetadata(id, configVersion, catalog.capabilities);
  providerModelCacheRepo.set(id, configVersion, catalog);
  return catalog;
}

/** Fetch the selected provider's normalized catalog without merging providers. */
export async function getAllCapabilities(
  forceRefresh = false,
  providerId?: string,
): Promise<ModelCapabilities[]> {
  const context = await getProviderContext(providerId);
  const catalog = await getProviderCatalog(context, forceRefresh);
  return catalog.capabilities;
}

export async function getCapabilities(
  modelId: string,
  context?: ProviderContext,
): Promise<ModelCapabilities> {
  const resolved = context ?? (await getProviderContext());
  const catalog = await getProviderCatalog(resolved);
  const caps = catalog.capabilities.find((model) => model.id === modelId);
  if (!caps) {
    throw new AppError('model_unavailable', `Model ${modelId} not found in catalog`, 404);
  }
  return caps;
}

/**
 * Full model synchronization: refresh the selected provider's complete
 * normalized catalog and record version-scoped sync metadata.
 */
export async function syncModels(
  trigger: 'auto' | 'manual',
  providerId?: string,
): Promise<ModelsSyncMeta> {
  const startedAt = Date.now();
  const context = await getProviderContext(providerId);
  const catalog = await getProviderCatalog(context, true);
  const meta: ModelsSyncMeta = {
    syncedAt: new Date().toISOString(),
    imageCount: catalog.counts.image,
    videoCount: catalog.counts.video,
    chatCount: catalog.counts.chat,
    durationMs: Date.now() - startedAt,
    trigger,
  };
  if (!isMockMode()) {
    providerSyncRepo.set(context.definition.id, context.definition.configVersion, meta);
  }
  logger.info('models.synced', {
    providerId: context.definition.id,
    trigger,
    imageCount: meta.imageCount,
    videoCount: meta.videoCount,
    chatCount: meta.chatCount,
  });
  return meta;
}

/** Last version-scoped sync metadata, with legacy fallback for OpenRouter only. Mock mode never touches live sync metadata. */
export function getLastSync(providerId?: string): ModelsSyncMeta | null {
  if (isMockMode()) return null;
  const id = providerId ?? settingsRepo.get().activeProviderId;
  const definition = getProviderDefinition(id);
  if (!definition) return null;
  const scoped = providerSyncRepo.get(id, definition.configVersion);
  if (scoped) return scoped;
  return id === 'openrouter' ? modelsSyncRepo.get() : null;
}

/** Auto-sync when the selected provider's catalog is older than MODELS_SYNC_MINUTES. */
export async function autoSyncIfStale(providerId?: string): Promise<void> {
  const minutes = Number(process.env.MODELS_SYNC_MINUTES ?? 15);
  const id = providerId ?? settingsRepo.get().activeProviderId;
  const last = getLastSync(id);
  const stale = !last || Date.now() - new Date(last.syncedAt).getTime() > minutes * 60_000;
  if (stale) {
    try {
      await syncModels('auto', id);
    } catch (err) {
      // Never fail a read because auto-sync failed — serve the cache.
      logger.warn('models.autosync_failed', {
        providerId: id,
        error: err instanceof Error ? err.message : 'unknown',
      });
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
    throw new AppError(
      'unsupported_parameter',
      `Model ${caps.id} cannot generate images`,
      400,
      'This model cannot generate images. Select an image model.',
    );
  }
  if (input.referenceImages?.length && !caps.supportsReferenceImages) {
    throw new AppError(
      'unsupported_parameter',
      'Model does not accept image input',
      400,
      'This model does not support reference images. Remove the uploaded image or pick an image-to-image model.',
    );
  }
  // Dedicated models declare reference bounds (input_references min/max).
  if (caps.isDedicatedImageModel) {
    const refCount = input.referenceImages?.length ?? 0;
    if (caps.maxReferenceImages !== undefined && refCount > caps.maxReferenceImages) {
      throw new AppError(
        'unsupported_value',
        `Too many reference images (${refCount})`,
        400,
        `This model supports at most ${caps.maxReferenceImages} reference image(s).`,
      );
    }
    if (
      caps.minReferenceImages !== undefined &&
      caps.minReferenceImages > 0 &&
      refCount < caps.minReferenceImages
    ) {
      throw new AppError(
        'unsupported_value',
        `Requires ${caps.minReferenceImages} reference image(s)`,
        400,
        `This model requires at least ${caps.minReferenceImages} reference image(s). Upload one to continue.`,
      );
    }
  }
  assertSupported(input.aspectRatio, caps.supportedAspectRatios, 'aspect ratio');
  assertSupported(input.resolution, caps.supportedResolutions, 'resolution');
  if (input.n && input.n > caps.maxOutputs) {
    throw new AppError(
      'unsupported_parameter',
      `Model supports at most ${caps.maxOutputs} outputs`,
      400,
      `This model supports at most ${caps.maxOutputs} output(s).`,
    );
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
    throw new AppError(
      'unsupported_parameter',
      `Model ${caps.id} cannot generate videos`,
      400,
      'This model cannot generate videos. Select a video model.',
    );
  }
  if (input.firstFrame && !caps.supportsFirstFrame) {
    throw new AppError(
      'unsupported_parameter',
      'Model does not support first frame',
      400,
      'This model does not support a first-frame image. Remove it or pick a model that supports image-to-video.',
    );
  }
  if (input.lastFrame && !caps.supportsLastFrame) {
    throw new AppError(
      'unsupported_parameter',
      'Model does not support last frame',
      400,
      'This model does not support a last-frame image.',
    );
  }
  if (input.referenceImages?.length && !caps.supportsReferenceImages) {
    throw new AppError(
      'unsupported_parameter',
      'Model does not support reference images',
      400,
      'This model does not support reference images.',
    );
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
  if (
    typeof input.duration === 'number' &&
    caps.supportedDurations.length > 0 &&
    !caps.supportedDurations.includes(input.duration)
  ) {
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

function imageRequestHash(providerId: string, model: string, input: ImageGenerationInput): string {
  // Data URLs are huge — hash them, never store them.
  const refs = (input.referenceImages ?? []).map((r) => r.url.slice(0, 128)).join('|');
  return createHash('sha256')
    .update(
      JSON.stringify({
        providerId,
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

export async function uploadBananaAiReferences(
  references: Array<{ url: string }>,
  runId: string,
  uploaded: string[],
): Promise<string[]> {
  const urls: string[] = [];
  for (const ref of references) {
    const stored = await uploadReferenceImage(
      ref.url,
      runId,
      storageOpsFor(loadArvanStorageConfig()),
    );
    uploaded.push(stored.key);
    urls.push(stored.url);
  }
  return urls;
}

export async function generateImage(input: ImageGenerationInput): Promise<ImageGenerationResponse> {
  const context = await getProviderContext();
  const caps = await getCapabilities(input.model, context);
  validateImageRequest(caps, input);

  const hash = imageRequestHash(context.definition.id, input.model, input);
  const existing = inFlight.get(hash);
  if (existing) {
    logger.info('image.dedup_inflight', {
      providerId: context.definition.id,
      model: input.model,
      hash,
    });
    return existing;
  }

  const task = generateImageInner(caps, input, hash, context);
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
  context: ProviderContext,
): Promise<ImageGenerationResponse> {
  const uploaded: string[] = [];
  let bananaAiReferences: string[] | undefined;
  try {
    if (context.definition.kind === 'bananaai' && input.referenceImages?.length) {
      bananaAiReferences = await uploadBananaAiReferences(input.referenceImages, hash, uploaded);
    }
  } catch (err) {
    await deleteReferenceObjects(uploaded, s3DeleteOps(loadArvanStorageConfig())).catch(
      () => undefined,
    );
    throw err;
  }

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
    // before any paid call is made. Mock and real contexts share this path.
    const dedicated = caps.isDedicatedImageModel;
    const built = dedicated
      ? buildDedicatedImageRequest(caps, input)
      : buildChatImageRequest(caps, input);
    const diagnostics = { sent: Object.keys(built.body), dropped: built.dropped };
    let result: Awaited<ReturnType<typeof context.client.generateImage>>;
    try {
      if (bananaAiReferences) built.body.image_urls = bananaAiReferences;
      result = await context.client.generateImage(
        caps.id,
        built.body,
        dedicated ? 'images' : 'chat',
      );
    } finally {
      if (uploaded.length > 0) {
        await deleteReferenceObjects(uploaded, s3DeleteOps(loadArvanStorageConfig())).catch(
          () => undefined,
        );
      }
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
      usageRepo.add({
        generationId: generation.id,
        model: caps.id,
        mediaKind: 'image',
        costEstimate: cost,
      });
    }

    logger.info('image.generated', {
      generationId: generation.id,
      model: caps.id,
      durationMs,
      images: media.length,
    });

    return { generation: updated ?? generation, media };
  } catch (err) {
    const appErr =
      err instanceof AppError ? err : new AppError('generation_failed', String(err), 500);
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
  const cutoff =
    Date.now() - (Number.isFinite(staleMinutes) && staleMinutes > 0 ? staleMinutes : 120) * 60_000;
  let reaped = 0;

  for (const job of jobRepo.active()) {
    if (new Date(job.updatedAt).getTime() < cutoff) {
      jobRepo.update(job.id, {
        status: 'expired',
        statusMessage: 'Job expired before completing',
        error: {
          code: 'job_expired',
          message: `Job did not reach a terminal state within ${staleMinutes} minutes`,
          userMessage:
            'This job expired before completing (provider timeout or app restart). You can retry it.',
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

function snapshotForJob(job: GenerationJob): ProviderSnapshot {
  if (job.providerSnapshot) return job.providerSnapshot;
  const providerId = job.providerId ?? 'openrouter';
  const registered = getProviderDefinition(providerId);
  return {
    providerId,
    kind: registered?.kind ?? OPENROUTER_PROVIDER.kind,
    baseUrl: registered?.baseUrl ?? OPENROUTER_PROVIDER.baseUrl,
    configVersion: registered?.configVersion ?? OPENROUTER_PROVIDER.configVersion,
    videoContract: registered?.videoContract ?? OPENROUTER_PROVIDER.videoContract,
    model: job.model,
  };
}

async function getJobProviderContext(job: GenerationJob): Promise<ProviderContext> {
  const snapshot = snapshotForJob(job);
  return getProviderContext(snapshot.providerId, snapshot);
}

function jobProviderUnavailableError(job: GenerationJob): GenerationJob['error'] {
  const providerId = job.providerSnapshot?.providerId ?? job.providerId ?? 'openrouter';
  return {
    code: 'job_provider_unavailable',
    message: `Provider ${providerId} is unavailable for job ${job.id}`,
    userMessage:
      'This job’s original API provider or key is no longer available. Reconnect that provider in Settings → API before retrying.',
    retryable: false,
  };
}

function persistJobProviderFailure(job: GenerationJob): GenerationJob {
  const error = jobProviderUnavailableError(job);
  const updated = jobRepo.update(job.id, { status: 'failed', error });
  if (job.generationId) {
    generationRepo.update(job.generationId, { status: 'failed', error });
  }
  return updated ?? { ...job, status: 'failed', error };
}

function isJobProviderUnavailable(err: unknown): err is AppError {
  return (
    err instanceof AppError &&
    (err.code === 'missing_api_key' || err.code === 'provider_unavailable')
  );
}

export async function createVideoJob(input: VideoGenerationInput): Promise<GenerationJob> {
  const context = await getProviderContext();
  const caps = await getCapabilities(input.model, context);
  validateVideoRequest(caps, input);

  const uploaded: string[] = [];
  let bananaAiFrames: { firstFrameUrl?: string; referenceUrls?: string[] } | undefined;
  if (
    context.definition.kind === 'bananaai' &&
    (input.firstFrame || input.referenceImages?.length)
  ) {
    const runId = `video-${Date.now().toString(36)}`;
    try {
      let firstFrameUrl: string | undefined;
      if (input.firstFrame) {
        const stored = await uploadReferenceImage(
          input.firstFrame.url,
          runId,
          storageOpsFor(loadArvanStorageConfig()),
        );
        uploaded.push(stored.key);
        firstFrameUrl = stored.url;
      }
      const referenceUrls = await uploadBananaAiReferences(
        input.referenceImages ?? [],
        runId,
        uploaded,
      );
      bananaAiFrames = { firstFrameUrl, referenceUrls };
    } catch (err) {
      await deleteReferenceObjects(uploaded, s3DeleteOps(loadArvanStorageConfig())).catch(
        () => undefined,
      );
      throw err;
    }
  }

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
    const providerInput = bananaAiFrames
      ? {
          ...input,
          size: input.size,
          firstFrame: bananaAiFrames.firstFrameUrl
            ? { url: bananaAiFrames.firstFrameUrl }
            : input.firstFrame,
          referenceImages: bananaAiFrames.referenceUrls?.map((url) => ({ url })),
        }
      : { ...input, size: input.size };
    const handle = await context.client.createVideoJob(providerInput);
    const job = jobRepo.create({
      providerJobId: handle.jobId,
      providerId: context.definition.id,
      providerSnapshot: snapshotFor(context, caps.id),
      type: generation.type,
      mediaKind: 'video',
      model: caps.id,
      prompt: input.prompt,
      negativePrompt: input.negativePrompt,
      settings: { ...generation.settings, size: input.size },
      status: handle.status,
      generationId: generation.id,
    });
    logger.info('video.job_created', {
      jobId: job.id,
      providerId: context.definition.id,
      providerJobId: handle.jobId,
      model: caps.id,
    });
    return job;
  } catch (err) {
    const appErr =
      err instanceof AppError ? err : new AppError('generation_failed', String(err), 500);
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
    if (uploaded.length > 0) {
      await deleteReferenceObjects(uploaded, s3DeleteOps(loadArvanStorageConfig())).catch(
        () => undefined,
      );
    }
    throw appErr;
  }
}

const inFlightVideoPolls = new Map<string, Promise<GenerationJob>>();

/**
 * Poll a video job: checks provider status, and on completion downloads the
 * video into local storage and finalizes the generation record.
 * Called by GET /api/video/[id] — safe to call repeatedly.
 */
export function pollVideoJob(jobId: string): Promise<GenerationJob> {
  const existing = inFlightVideoPolls.get(jobId);
  if (existing) return existing;

  const operation = pollVideoJobOnce(jobId).finally(() => {
    inFlightVideoPolls.delete(jobId);
  });
  inFlightVideoPolls.set(jobId, operation);
  return operation;
}

async function pollVideoJobOnce(jobId: string): Promise<GenerationJob> {
  const job = jobRepo.get(jobId);
  if (!job) throw new AppError('not_found', `Job ${jobId} not found`, 404);

  if (
    job.status === 'completed' ||
    job.status === 'failed' ||
    job.status === 'cancelled' ||
    job.status === 'expired'
  ) {
    return job; // terminal — no provider call
  }

  try {
    const context = await getJobProviderContext(job);
    const model = job.providerSnapshot?.model ?? job.model;
    const status = await context.client.getVideoJob(job.providerJobId ?? '', model);

    if (status.status === 'completed') {
      // Resolve the video buffer. unsigned_urls entries are NOT guaranteed to
      // be pre-signed (BytePlus/ByteDance storage 401s on a bare fetch), so:
      //   • pre-signed-looking URLs → direct download;
      //   • auth-looking URLs or no URL at all → OpenRouter's authenticated
      //     /videos/{id}/content stream for the matching output index;
      //   • if a direct download still 401s, downloadVideo() itself falls
      //     back to the content endpoint transparently.
      // Mock mode returns a data URL directly.
      const urls = status.videoUrls ?? [];
      let buf: Buffer | undefined;
      if (status.videoUrl?.startsWith('data:')) {
        buf = Buffer.from(status.videoUrl.slice(status.videoUrl.indexOf(',') + 1), 'base64');
      } else if (status.videoUrl && !isAuthRequiredUrl(status.videoUrl)) {
        buf = await context.client.downloadVideo(status.videoUrl, {
          providerJobId: job.providerJobId ?? undefined,
          index: urls.indexOf(status.videoUrl),
          model,
        });
      }
      if (!buf && job.providerJobId) {
        const startIndex =
          status.videoUrl && urls.length > 0 ? Math.max(0, urls.indexOf(status.videoUrl)) : 0;
        if (!buf && status.videoUrl) {
          logger.warn('video.completed_without_url', {
            jobId: job.id,
            providerJobId: job.providerJobId,
          });
        }
        try {
          buf = await context.client.downloadVideoContent(job.providerJobId, {
            index: startIndex,
            model,
          });
        } catch (err) {
          if (buf) throw err;
          // Content endpoint failed too — last resort: try every unsigned URL.
          for (let i = 0; i < urls.length && !buf; i++) {
            const u = urls[i];
            if (!u) continue;
            try {
              buf = await context.client.downloadVideo(u, {
                providerJobId: job.providerJobId,
                model,
              });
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
        provider:
          job.providerSnapshot?.providerId ??
          job.providerId ??
          job.model.split('/')[0] ??
          'openrouter',
        settings: job.settings,
        url: `/api/media/${job.id}/file`,
        filePath: saved.filePath,
        resolution: (job.settings.resolution as string) ?? undefined,
        aspectRatio: (job.settings.aspectRatio as string) ?? undefined,
        duration: (job.settings.duration as number) ?? undefined,
        seed: (job.settings.seed as number) ?? undefined,
        costEstimate: status.cost,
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
          costEstimate: status.cost,
        });
      }
      if (status.cost !== undefined && job.generationId) {
        usageRepo.add({
          generationId: job.generationId,
          model: job.model,
          mediaKind: 'video',
          costEstimate: status.cost,
        });
      }
      logger.info('video.completed', { jobId: job.id });
      return updatedJob ?? job;
    }

    if (status.status === 'failed') {
      const appErr = new AppError(
        'generation_failed',
        status.error ?? 'Video generation failed',
        502,
        'Video generation failed on the provider side. You can retry the job.',
      );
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
    if (isJobProviderUnavailable(err)) {
      logger.warn('video.job_provider_unavailable', {
        jobId: job.id,
        providerId: job.providerSnapshot?.providerId ?? job.providerId ?? 'openrouter',
        code: err.code,
      });
      return persistJobProviderFailure(job);
    }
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

  try {
    const context = await getJobProviderContext(job);
    const handle = await context.client.createVideoJob({
      ...(job.settings as Partial<VideoGenerationInput>),
      model: job.providerSnapshot?.model ?? job.model,
      prompt: job.prompt,
      negativePrompt: job.negativePrompt,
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
  } catch (err) {
    if (isJobProviderUnavailable(err)) persistJobProviderFailure(job);
    throw err;
  }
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
  translate:
    'Translate the prompt into the requested language. Output ONLY the translated prompt text.',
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

  const context = await getProviderContext();
  const preferredAssistantModel = context.preferences.assistantModel?.trim();
  const assistantModel =
    preferredAssistantModel ||
    (context.definition.id === OPENROUTER_PROVIDER.id
      ? settingsRepo.get().assistantModel?.trim() || DEFAULT_SETTINGS.assistantModel
      : undefined);
  if (!assistantModel) {
    throw new AppError(
      'assistant_model_required',
      `No assistant model configured for ${context.definition.id}`,
      400,
    );
  }
  const system = `You are a professional prompt engineer for AI ${kind} generation. ${ACTION_INSTRUCTIONS[action] ?? ACTION_INSTRUCTIONS.enhance}${
    targetLanguage ? ` Target language: ${targetLanguage}.` : ''
  }`;
  const { text } = await context.client.completeText(
    [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
    {
      model: assistantModel,
      temperature: 0.7,
    },
  );

  const cleaned = text.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) {
    throw new AppError(
      'assistant_failed',
      'Assistant returned empty response',
      502,
      'The prompt assistant returned an empty response. Try again.',
    );
  }
  return { original: prompt, enhanced: cleaned };
}

// ── API key ─────────────────────────────────────────────────────────────────

export async function validateApiKey(
  providerId?: string,
): Promise<{ valid: boolean; label?: string }> {
  if (isMockMode()) return { valid: true, label: 'mock' };
  const id = providerId ?? settingsRepo.get().activeProviderId;
  if (!getProviderDefinition(id)) throw unknownProviderError(id);
  if (credentialStore.getState(id).status === 'not-configured') return { valid: false };
  const context = await getProviderContext(id);
  const result = await context.client.validateApiKey();
  if (result.valid) credentialStore.markValidated(context.definition.id);
  return { valid: result.valid, label: result.label };
}
