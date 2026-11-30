import { Buffer } from 'node:buffer';
import type { ModelCapabilities, VideoGenerationRequest } from '@/lib/types';
import { AppError } from '@/lib/server/errors';
import { logger } from '@/lib/server/logger';
import {
  BANANAAI_IMAGE_MODELS,
  BANANAAI_VIDEO_MODELS,
  bananaAiModelSpec,
  bananaAiVideoAspects,
  type BananaAiModelSpec,
} from '@/lib/providers/bananaai-catalog';
import type {
  FetchImplementation,
  ProviderCatalog,
  ProviderClient,
  ProviderDefinition,
  ProviderImageResult,
  ProviderVideoHandle,
  ProviderVideoStatus,
} from '@/lib/providers/types';

const BANANAAI_HOST = 'api.bananaai.ir';

interface BananaAiTask {
  id: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  type?: 'image' | 'video' | 'audio';
  images?: string[];
  videos?: string[];
  error?: string | null;
  credits_reserved?: number;
}

function capabilitiesFor(spec: BananaAiModelSpec): ModelCapabilities {
  const isVideo = spec.type === 'video';
  const durations = spec.durations ? [...spec.durations] : [];
  const resolutions = [...(spec.resolutions ?? [])];
  const aspects = isVideo ? bananaAiVideoAspects(spec) : [...(spec.aspectRatios ?? [])];
  return {
    id: spec.id,
    name: spec.name,
    provider: 'bananaai',
    inputModalities: ['text'],
    outputModalities: [isVideo ? 'video' : 'image'],
    supportsImageGeneration: !isVideo,
    supportsVideoGeneration: isVideo,
    supportsTextInput: true,
    supportsImageInput: !isVideo || acceptsVideoImageInput(spec.id),
    supportsReferenceImages: !isVideo || acceptsVideoImageInput(spec.id),
    supportsFirstFrame: isVideo && acceptsVideoImageInput(spec.id),
    supportsLastFrame: false,
    supportsAudio: isVideo && spec.id === 'seedance-2',
    supportsNegativePrompt: false,
    supportsSeed: false,
    supportsMultipleOutputs: false,
    maxOutputs: 1,
    supportedAspectRatios: aspects,
    supportedResolutions: resolutions,
    supportedSizes: [],
    supportedDurations: durations,
    defaultDuration: durations[0],
    supportedQualities: [],
    supportedParameters: ['prompt'],
    isVideoModel: isVideo,
    isDedicatedImageModel: !isVideo,
    isVariant: false,
    parameters: spec.parameters ?? [],
    supportedGenerationTypes: isVideo
      ? acceptsVideoImageInput(spec.id)
        ? ['text-to-video', 'image-to-video']
        : ['text-to-video']
      : ['text-to-image', 'image-to-image'],
  };
}

const VIDEO_MODELS_WITHOUT_IMAGE_INPUT = new Set(['wan-3', 'wan-3-prime']);

function acceptsVideoImageInput(modelId: string): boolean {
  return !VIDEO_MODELS_WITHOUT_IMAGE_INPUT.has(modelId);
}

function isBananaAiUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === BANANAAI_HOST;
  } catch {
    return false;
  }
}

function pollDelayMs(res: Response): number {
  const retryAfter = Number(res.headers.get('Retry-After'));
  return Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5000;
}

export class BananaAiAdapter implements ProviderClient {
  readonly definition: ProviderDefinition;

  constructor(
    private readonly apiKey: string,
    definition: ProviderDefinition,
    private readonly fetchImpl: FetchImplementation = fetch,
  ) {
    this.definition = definition;
  }

  async validateApiKey(): Promise<{ valid: boolean }> {
    try {
      await this.request<unknown>('/account', { timeoutMs: 15_000 });
      return { valid: true };
    } catch (err) {
      if (err instanceof AppError && err.code === 'invalid_api_key') {
        return { valid: false };
      }
      throw err;
    }
  }

  async loadCatalog(): Promise<ProviderCatalog> {
    const images = BANANAAI_IMAGE_MODELS.map(capabilitiesFor);
    const videos = BANANAAI_VIDEO_MODELS.map(capabilitiesFor);
    return {
      capabilities: [...images, ...videos],
      counts: { image: images.length, video: videos.length, chat: 0 },
    };
  }

  async completeText(): Promise<{ text: string }> {
    throw new AppError(
      'unsupported_parameter',
      'BananaAI does not provide text completion in this integration',
      400,
    );
  }

  async generateImage(
    modelId: string,
    body: Record<string, unknown>,
    mode: 'images' | 'chat',
  ): Promise<ProviderImageResult> {
    if (mode !== 'images') {
      throw new AppError(
        'unsupported_parameter',
        'BananaAI image models run through the images endpoint only',
        400,
      );
    }
    const spec = bananaAiModelSpec(modelId);
    if (!spec || spec.type !== 'image') {
      throw new AppError('unsupported_parameter', `Unknown BananaAI image model ${modelId}`, 400);
    }
    const payload: Record<string, unknown> = { model: modelId, prompt: body.prompt };
    if (typeof body.aspect_ratio === 'string') payload.image_size = body.aspect_ratio;
    if (typeof body.resolution === 'string') payload.resolution = body.resolution;
    if (typeof body.n === 'number' && body.n > 1) payload.num_images = body.n;
    const referenceUrls = Array.isArray(body.image_urls) ? body.image_urls : [];
    if (referenceUrls.length > 0) payload.image_urls = referenceUrls;
    const endpoint = referenceUrls.length > 0 ? '/images/edits' : '/images/generations';

    const created = await this.request<BananaAiTask>(endpoint, {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 60_000,
    });
    const settled = await this.waitForTask(created.id);
    const urls = settled.images ?? [];
    if (urls.length === 0) {
      throw new AppError(
        'no_image_output',
        'BananaAI task completed without images',
        502,
        'The model completed but did not return an image. Try a different prompt or model.',
      );
    }
    const images = await Promise.all(urls.map((url) => this.downloadAsDataUrl(url)));
    return { images: images.map((url) => ({ url })), provider: 'bananaai' };
  }

  async createVideoJob(request: VideoGenerationRequest): Promise<ProviderVideoHandle> {
    const spec = bananaAiModelSpec(request.model);
    if (!spec || spec.type !== 'video') {
      throw new AppError(
        'unsupported_parameter',
        `Unknown BananaAI video model ${request.model}`,
        400,
      );
    }
    const payload: Record<string, unknown> = {
      model: request.model,
      prompt: request.prompt,
    };
    if (typeof request.duration === 'number') payload.duration = request.duration;
    if (request.resolution) payload.resolution = request.resolution;
    if (request.aspectRatio) payload.aspect_ratio = request.aspectRatio;
    if (request.audio === true && spec.id === 'seedance-2') payload.generate_audio = true;

    const imageUrls = [
      request.firstFrame?.url,
      ...(request.referenceImages ?? []).map((r) => r.url),
    ].filter((url): url is string => typeof url === 'string' && url.length > 0);
    if (imageUrls.length > 0) payload.image_urls = imageUrls;
    const endpoint = imageUrls.length > 0 ? '/videos/image-to-video' : '/videos/generations';

    const created = await this.request<BananaAiTask>(endpoint, {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 60_000,
    });
    return {
      jobId: created.id,
      status: created.status === 'processing' ? 'processing' : 'queued',
    };
  }

  async getVideoJob(jobId: string): Promise<ProviderVideoStatus> {
    const task = await this.getTask(jobId);
    if (task.status === 'failed') {
      return {
        status: 'failed',
        error: task.error ?? 'Video generation failed on the provider side',
      };
    }
    if (task.status === 'completed') {
      const urls = task.videos ?? [];
      if (urls.length === 0) {
        return { status: 'failed', error: 'BananaAI task completed without a video' };
      }
      return { status: 'completed', videoUrl: urls[0], videoUrls: urls };
    }
    return { status: 'processing' };
  }

  async downloadVideo(url: string): Promise<Buffer> {
    return this.fetchBinary(url, isBananaAiUrl(url));
  }

  async downloadVideoContent(jobId: string, opts?: { index?: number }): Promise<Buffer> {
    const task = await this.getTask(jobId);
    const url = task.videos?.[opts?.index ?? 0];
    if (!url) {
      throw new AppError('no_video_output', 'BananaAI task has no video at that index', 502);
    }
    return this.fetchBinary(url, false);
  }

  private async waitForTask(id: string): Promise<BananaAiTask> {
    const deadline = Date.now() + 10 * 60_000;
    while (Date.now() < deadline) {
      const task = await this.getTask(id);
      if (task.status === 'failed') {
        throw new AppError(
          'provider_error',
          `BananaAI task ${id} failed: ${task.error ?? 'no detail'}`,
          502,
          'The AI provider could not complete this generation. Try again or choose another model.',
          true,
        );
      }
      if (task.status === 'completed') return task;
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
    throw AppError.timeout(`BananaAI task ${id} did not complete in time`);
  }

  private getTask(id: string): Promise<BananaAiTask> {
    return this.request<BananaAiTask>(`/tasks/${encodeURIComponent(id)}`, { timeoutMs: 30_000 });
  }

  private async downloadAsDataUrl(url: string): Promise<string> {
    const bytes = await this.fetchBinary(url, false);
    return `data:image/png;base64,${bytes.toString('base64')}`;
  }

  private async fetchBinary(url: string, authenticated: boolean): Promise<Buffer> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 300_000);
    try {
      const res = await this.fetchImpl(url, {
        redirect: 'manual',
        signal: controller.signal,
        headers: authenticated ? { Authorization: `Bearer ${this.apiKey}` } : undefined,
      });
      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        throw AppError.fromHttpStatus(res.status, 'bananaai-asset', bodyText);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) throw new AppError('empty_media', 'Downloaded media is empty', 502);
      return buf;
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw AppError.timeout('BananaAI media download timed out');
      }
      throw AppError.network(err instanceof Error ? err.message : 'BananaAI media download failed');
    } finally {
      clearTimeout(timer);
    }
  }

  private async request<T>(
    path: string,
    init: RequestInit & { timeoutMs?: number } = {},
  ): Promise<T> {
    const { timeoutMs = 120_000, ...rest } = init;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.definition.baseUrl}${path}`, {
        ...rest,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw AppError.timeout(`Request to ${path} timed out after ${timeoutMs}ms`);
      }
      throw AppError.network(err instanceof Error ? err.message : 'Network failure');
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 429) {
      logger.warn('bananaai.rate_limited', { path, retryAfterMs: pollDelayMs(res) });
    }
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw AppError.fromHttpStatus(res.status, path, bodyText);
    }
    return (await res.json()) as T;
  }
}

export const BANANAAI_MODEL_IDS = Object.freeze([
  ...BANANAAI_IMAGE_MODELS.map((m) => m.id),
  ...BANANAAI_VIDEO_MODELS.map((m) => m.id),
]);
