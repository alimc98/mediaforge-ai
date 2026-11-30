/**
 * OpenAI-compatible adapter — shared implementation for APX24 and custom
 * OpenAI-compatible providers.
 *
 * All requests go through `OpenRouterClient` configured with the provider's
 * normalized Base URL. The adapter only performs the HTTP call and parses the
 * response; request bodies are built by the service layer. No secrets are
 * logged.
 *
 * APX24 contract differences from OpenRouter (see design spec §5.3):
 *  - Key validation uses authenticated GET /models (not /key).
 *  - Video creation sends `seconds` instead of `duration`.
 *  - Video polling uses GET /videos/{id}?model={model}.
 *  - Video download uses authenticated GET /videos/{id}/content?model={model}.
 *  - Image-to-video input is a single inline data URL in `input_reference`.
 *  - Image output format is detected from output bytes (PNG/WebP/JPEG), not
 *    assumed PNG from b64_json.
 */
import type { ModelCapabilities, OpenRouterModel, VideoGenerationRequest } from '@/lib/types';
import { OpenRouterClient } from '@/lib/openrouter/client';
import { AppError } from '@/lib/server/errors';
import { logger } from '@/lib/server/logger';
import type {
  FetchImplementation,
  ProviderCatalog,
  ProviderClient,
  ProviderDefinition,
  ProviderImageResult,
  ProviderVideoHandle,
  ProviderVideoStatus,
} from '@/lib/providers/types';

const INLINE_APX_IMAGE = /^data:image\/(?:png|jpeg|webp);base64,/i;
const REMOTE_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_REMOTE_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_VIDEO_BYTES = 512 * 1024 * 1024;

function detectImageFormat(buffer: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | undefined {
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }
  return undefined;
}

export class OpenAICompatibleAdapter implements ProviderClient {
  readonly definition: ProviderDefinition;
  private readonly customProvider: boolean;
  private readonly providerLabel: string;
  private readonly logPrefix: string;

  constructor(
    private readonly client: OpenRouterClient,
    definition: ProviderDefinition,
    private readonly fetchImpl: FetchImplementation = fetch,
  ) {
    this.definition = definition;
    this.customProvider = definition.kind === 'openai-compatible' && !definition.builtIn;
    this.providerLabel = this.customProvider ? 'openai-compatible' : 'APX24';
    this.logPrefix = this.customProvider ? 'openai-compatible' : 'apx24';
  }

  async loadCatalog(): Promise<ProviderCatalog> {
    const models = await this.client.getModels();
    const capabilities = models.map((model) => this.parseModelCapabilities(model));

    const byId = new Map<string, ModelCapabilities>();
    for (const cap of capabilities) {
      if (!byId.has(cap.id)) byId.set(cap.id, cap);
    }

    return {
      capabilities: [...byId.values()],
      counts: {
        image: capabilities.filter((c) => c.supportsImageGeneration).length,
        video: capabilities.filter((c) => c.supportsVideoGeneration).length,
        chat: capabilities.filter((c) => !c.supportsImageGeneration && !c.supportsVideoGeneration)
          .length,
      },
    };
  }

  private parseModelCapabilities(model: OpenRouterModel): ModelCapabilities {
    const inputModalities = (model.architecture?.input_modalities ?? []).map((m) =>
      m.toLowerCase(),
    );
    const outputModalities = (model.architecture?.output_modalities ?? []).map((m) =>
      m.toLowerCase(),
    );
    const endpoints = (model.apx?.endpoints ?? []).map((endpoint) =>
      endpoint.toLowerCase().replace(/\/+$/, ''),
    );
    const advertises = (path: string) =>
      endpoints.some((endpoint) => endpoint === path || endpoint.endsWith(path));
    const apxVideoImageInput =
      model.apx?.video_image_input === 'input_reference' &&
      (!this.customProvider || advertises('/videos'));

    const supportsImageGeneration =
      outputModalities.includes('image') || advertises('/images/generations');
    const supportsVideoGeneration = this.customProvider
      ? advertises('/videos')
      : outputModalities.includes('video') || advertises('/videos');
    const supportsImageInput = inputModalities.includes('image') || apxVideoImageInput;
    const supportsTextInput = inputModalities.length === 0 || inputModalities.includes('text');

    const params = (model.supported_parameters ?? []).map((p) => p.toLowerCase());
    const has = (p: string) => params.includes(p);
    const supportedDurations = (
      !this.customProvider || supportsVideoGeneration
        ? (model.apx?.video_seconds_allowed ?? [])
        : []
    ).filter((duration) => Number.isInteger(duration) && duration > 0);
    const defaultDuration =
      !this.customProvider || supportsVideoGeneration
        ? model.apx?.video_seconds_default
        : undefined;
    const normalizedDefaultDuration =
      typeof defaultDuration === 'number' &&
      Number.isInteger(defaultDuration) &&
      defaultDuration > 0
        ? defaultDuration
        : undefined;

    const supportedGenerationTypes: Array<
      'text-to-image' | 'image-to-image' | 'text-to-video' | 'image-to-video'
    > = [];
    if (supportsImageGeneration) {
      supportedGenerationTypes.push('text-to-image');
    }
    if (supportsVideoGeneration) {
      if (supportsTextInput) supportedGenerationTypes.push('text-to-video');
      if (apxVideoImageInput) supportedGenerationTypes.push('image-to-video');
    }

    return {
      id: model.id,
      name: model.name,
      provider: extractProvider(model.id, this.customProvider ? this.definition.id : 'apx24'),
      description: model.description,
      contextLength: model.context_length,
      inputModalities,
      outputModalities,
      supportsImageGeneration,
      supportsVideoGeneration,
      supportsTextInput,
      supportsImageInput,
      supportsReferenceImages: apxVideoImageInput,
      supportsFirstFrame: apxVideoImageInput,
      supportsLastFrame: apxVideoImageInput,
      supportsAudio: false,
      supportsNegativePrompt: has('negative_prompt'),
      supportsSeed: has('seed'),
      supportsMultipleOutputs: has('n') || has('num_outputs'),
      maxOutputs: has('n') || has('num_outputs') ? 4 : 1,
      supportedAspectRatios: [],
      supportedResolutions: [],
      supportedSizes: [],
      supportedDurations,
      defaultDuration: normalizedDefaultDuration,
      supportedQualities: [],
      supportedParameters: params,
      pricing: undefined,
      isVideoModel: supportsVideoGeneration,
      isDedicatedImageModel: supportsImageGeneration && !supportsVideoGeneration,
      isVariant: isVariantId(model.id),
      parameters: [],
      supportedGenerationTypes,
    };
  }

  async validateApiKey() {
    try {
      await this.client.getModels();
      return { valid: true };
    } catch (err) {
      if (err instanceof AppError && err.code === 'invalid_api_key') return { valid: false };
      throw err;
    }
  }

  completeText(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    opts?: { model?: string; temperature?: number; maxTokens?: number },
  ) {
    return this.client.completeText(messages, opts);
  }

  async generateImage(
    modelId: string,
    body: Record<string, unknown>,
    mode: 'images' | 'chat',
  ): Promise<ProviderImageResult> {
    if (mode === 'chat' && !this.customProvider) {
      return this.client.generateChatImageWithBody(modelId, body);
    }

    logger.info(`${this.logPrefix}.${mode === 'chat' ? 'chat_image' : 'images_generation'}`, {
      model: modelId,
    });

    if (mode === 'chat') {
      const data = await this.client['request']<{
        choices?: Array<{
          message?: {
            images?: Array<{ type: string; image_url?: { url?: string } }>;
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
          cost?: number;
        };
        provider?: string;
      }>('/chat/completions', {
        method: 'POST',
        body: JSON.stringify(body),
        timeoutMs: 180_000,
      });

      const images: Array<{ url: string }> = [];
      for (const choice of data.choices ?? []) {
        for (const image of choice.message?.images ?? []) {
          const url = image.image_url?.url;
          if (url) images.push({ url: await this.normalizeCustomImageUrl(url) });
        }
      }
      if (images.length === 0) {
        throw new AppError(
          'no_image_output',
          `${this.providerLabel} model returned no image data`,
          502,
          'The model completed but did not return an image. It may not support image generation for this prompt.',
        );
      }
      return { images, usage: data.usage, provider: data.provider };
    }

    const data = await this.client['request']<{
      data?: Array<{ url?: string; b64_json?: string; image_url?: { url?: string } }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        cost?: number;
      };
    }>('/images/generations', {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 180_000,
    });

    const images: Array<{ url: string }> = [];
    for (const item of data.data ?? []) {
      let url = item.url ?? item.image_url?.url;
      if (item.b64_json) {
        const format = detectImageFormat(Buffer.from(item.b64_json, 'base64'));
        if (!format) {
          throw new AppError(
            'unsupported_media_type',
            `${this.providerLabel} returned unrecognized image bytes`,
            502,
            'The AI provider returned an unsupported image format. Try again or choose another model.',
          );
        }
        url = `data:${format};base64,${item.b64_json}`;
      } else if (url && this.customProvider) {
        url = await this.normalizeCustomImageUrl(url);
      }
      if (url) images.push({ url });
    }

    if (images.length === 0) {
      throw new AppError(
        'no_image_output',
        `${this.providerLabel} Images API returned no image data`,
        502,
        'The model completed but did not return an image. Try a different prompt or model.',
      );
    }

    return { images, usage: data.usage };
  }

  private async normalizeCustomImageUrl(url: string): Promise<string> {
    const inline = url.match(/^data:image\/(png|jpeg|webp);base64,([\s\S]+)$/i);
    if (inline) {
      const encoded = inline[2]!;
      const format = detectImageFormat(Buffer.from(encoded, 'base64'));
      if (!format) {
        throw unsupportedCustomImage('openai-compatible returned unrecognized inline image bytes');
      }
      return `data:${format};base64,${encoded}`;
    }
    if (/^https?:\/\//i.test(url)) return this.fetchCustomRemoteImage(url);
    throw unsupportedCustomImage('openai-compatible returned an unsupported image URL');
  }

  private async fetchCustomRemoteImage(url: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const res = await this.fetchImpl(url, {
        redirect: 'manual',
        signal: controller.signal,
        maxBytes: MAX_REMOTE_IMAGE_BYTES,
      });
      if (res.status >= 300 && res.status < 400) throw providerRedirectBlocked();
      if (!res.ok) throw AppError.fromHttpStatus(res.status, 'custom-image-download', '');

      const contentType = res.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      if (!contentType || !REMOTE_IMAGE_MIME_TYPES.has(contentType)) {
        throw unsupportedCustomImage('openai-compatible returned a disallowed image content type');
      }

      const contentLength = res.headers.get('content-length');
      if (
        contentLength &&
        /^\d+$/.test(contentLength) &&
        Number(contentLength) > MAX_REMOTE_IMAGE_BYTES
      ) {
        throw remoteImageTooLarge();
      }

      const chunks: Buffer[] = [];
      let size = 0;
      const reader = res.body?.getReader();
      if (reader) {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = Buffer.from(value);
            size += chunk.length;
            if (size > MAX_REMOTE_IMAGE_BYTES) throw remoteImageTooLarge();
            chunks.push(chunk);
          }
        } finally {
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
      } else {
        const chunk = Buffer.from(await res.arrayBuffer());
        size = chunk.length;
        if (size > MAX_REMOTE_IMAGE_BYTES) throw remoteImageTooLarge();
        chunks.push(chunk);
      }

      const bytes = Buffer.concat(chunks);
      const format = detectImageFormat(bytes);
      if (!format) {
        throw unsupportedCustomImage('openai-compatible returned unrecognized remote image bytes');
      }
      return `data:${format};base64,${bytes.toString('base64')}`;
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof Error && err.name === 'AbortError')
        throw AppError.timeout('Custom image download timed out');
      throw AppError.network(err instanceof Error ? err.message : 'Custom image download failed');
    } finally {
      clearTimeout(timer);
    }
  }

  async createVideoJob(request: VideoGenerationRequest): Promise<ProviderVideoHandle> {
    const body: Record<string, unknown> = {
      model: request.model,
      prompt: request.prompt,
    };
    if (request.negativePrompt) body.negative_prompt = request.negativePrompt;
    if (request.duration) body.seconds = request.duration;
    if (request.resolution && request.resolution !== 'auto') body.resolution = request.resolution;
    if (request.size) body.size = request.size;
    if (request.aspectRatio && request.aspectRatio !== 'auto')
      body.aspect_ratio = request.aspectRatio;
    if (request.fps) body.fps = request.fps;
    if (typeof request.audio === 'boolean') body.audio = request.audio;
    if (typeof request.seed === 'number') body.seed = request.seed;

    const image = request.firstFrame ?? request.lastFrame ?? request.referenceImages?.[0];
    if (image) {
      if (!INLINE_APX_IMAGE.test(image.url)) {
        throw new AppError(
          'unsupported_media_type',
          `${this.providerLabel} video image input must be an inline PNG, JPEG, or WebP data URL`,
          400,
          'Upload a PNG, JPEG, or WebP image for this model. Remote image URLs are not supported.',
        );
      }
      body.input_reference = image.url;
    }
    if (request.providerOptions && Object.keys(request.providerOptions).length > 0) {
      body.provider = request.providerOptions;
    }

    logger.info(`${this.logPrefix}.createVideoJob`, { model: request.model });

    const data = await this.requestVideoCreate(body);
    return mapCreateResponse(data, this.providerLabel);
  }

  private async requestVideoCreate(body: Record<string, unknown>) {
    return this.client['request']<OpenRouterVideoCreateResponse>('/videos', {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 60_000,
    });
  }

  async getVideoJob(jobId: string, model?: string): Promise<ProviderVideoStatus> {
    if (!model) {
      throw new AppError(
        'invalid_input',
        `${this.providerLabel} video polling requires the job model`,
        400,
        'The video job is missing its model. Retry the generation.',
      );
    }
    const data = await this.client['request']<OpenRouterVideoCreateResponse>(
      `/videos/${encodeURIComponent(jobId)}?model=${encodeURIComponent(model)}`,
      { timeoutMs: 30_000 },
    );

    const mapped = mapPollResponse(data);
    if (mapped.cost !== undefined) {
      logger.info(`${this.logPrefix}.video_job_polled`, {
        jobId,
        status: mapped.status,
        cost: mapped.cost,
      });
    }
    return mapped;
  }

  async downloadVideo(
    url: string,
    opts: { providerJobId?: string; index?: number; model?: string } = {},
  ): Promise<Buffer> {
    try {
      return await this.downloadVideoRaw(url, false);
    } catch (err) {
      const retriable401 =
        err instanceof AppError &&
        err.code === 'invalid_api_key' &&
        typeof opts.providerJobId === 'string' &&
        opts.providerJobId.length > 0 &&
        typeof opts.model === 'string' &&
        opts.model.length > 0;
      if (!retriable401) throw err;
      logger.warn('video.download_unauthorized_fallback', {
        providerJobId: opts.providerJobId,
        index: opts.index ?? 0,
      });
      return this.downloadVideoContent(opts.providerJobId!, {
        index: opts.index ?? 0,
        model: opts.model,
      });
    }
  }

  async downloadVideoContent(
    jobId: string,
    opts?: { index?: number; model?: string },
  ): Promise<Buffer> {
    if (!opts?.model) {
      throw new AppError(
        'invalid_input',
        `${this.providerLabel} video content download requires the job model`,
        400,
        'The video job is missing its model. Retry the generation.',
      );
    }
    const path = `/videos/${encodeURIComponent(jobId)}/content?model=${encodeURIComponent(opts.model)}`;
    return this.downloadVideoRaw(`${this.client['baseUrl']}${path}`, true);
  }

  private async downloadVideoRaw(url: string, authenticated: boolean): Promise<Buffer> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 300_000);
    try {
      const res = await this.fetchImpl(url, {
        signal: controller.signal,
        maxBytes: MAX_VIDEO_BYTES,
        redirect: authenticated || this.customProvider ? 'manual' : 'follow',
        headers: authenticated
          ? {
              Authorization: `Bearer ${this.client['apiKey']}`,
              'HTTP-Referer': process.env.APP_URL ?? 'http://localhost:3000',
              'X-Title': 'MediaForge AI',
            }
          : undefined,
      });
      if (this.customProvider && res.status >= 300 && res.status < 400) {
        throw providerRedirectBlocked();
      }
      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        throw AppError.fromHttpStatus(
          res.status,
          authenticated ? 'video-content' : 'video-download',
          bodyText,
        );
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) throw new AppError('empty_media', 'Downloaded video is empty', 502);
      return buf;
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof Error && err.name === 'AbortError')
        throw AppError.timeout('Video download timed out');
      throw AppError.network(err instanceof Error ? err.message : 'Video download failed');
    } finally {
      clearTimeout(timer);
    }
  }
}

function unsupportedCustomImage(message: string): AppError {
  return new AppError(
    'unsupported_media_type',
    message,
    502,
    'The AI provider returned an unsupported image. Use PNG, JPEG, or WebP.',
  );
}

function remoteImageTooLarge(): AppError {
  return new AppError(
    'media_too_large',
    'openai-compatible returned an image larger than 15 MB',
    502,
    'The AI provider returned an image that is too large. Try again or choose another model.',
  );
}

function providerRedirectBlocked(): AppError {
  return new AppError(
    'provider_redirect_blocked',
    'Provider redirects are not allowed.',
    502,
    'The AI provider attempted to redirect the request, which is not allowed.',
    false,
  );
}

function extractProvider(modelId: string, fallback: string): string {
  const idx = modelId.indexOf('/');
  return idx > 0 ? modelId.slice(0, idx) : fallback;
}

function isVariantId(modelId: string): boolean {
  const slash = modelId.indexOf('/');
  const after = slash > 0 ? modelId.slice(slash + 1) : modelId;
  return after.includes(':');
}

type OpenRouterVideoCreateResponse = {
  id?: string;
  job_id?: string;
  polling_url?: string;
  status?: string;
  generation_id?: string;
  unsigned_urls?: string[];
  usage?: { cost?: number };
  error?: unknown;
  progress?: number;
};

function mapCreateResponse(
  data: OpenRouterVideoCreateResponse,
  providerLabel: string,
): ProviderVideoHandle {
  const jobId = data.id ?? data.job_id;
  if (!jobId) {
    throw new AppError(
      'no_job_id',
      `${providerLabel} accepted the video request but returned no job id`,
      502,
      'The video provider did not return a job ID. Try again or choose another model.',
    );
  }
  const status = (data.status ?? '').toLowerCase();
  return {
    jobId,
    status: status === 'in_progress' || status === 'processing' ? 'processing' : 'queued',
  };
}

function mapPollResponse(data: OpenRouterVideoCreateResponse): ProviderVideoStatus {
  const status = (data.status ?? '').toLowerCase();
  let normalized: ProviderVideoStatus['status'];
  if (status === 'completed') normalized = 'completed';
  else if (status === 'failed') normalized = 'failed';
  else if (status === 'cancelled' || status === 'canceled') normalized = 'cancelled';
  else if (status === 'expired') normalized = 'expired';
  else if (status === 'queued' || status === 'pending') normalized = 'queued';
  else if (!status) normalized = 'failed';
  else normalized = 'processing';

  const result: ProviderVideoStatus = {
    status: normalized,
    progress: data.progress,
    videoUrl: data.unsigned_urls?.[0],
    videoUrls: data.unsigned_urls,
    error: data.error ? 'Video generation failed on the provider side' : undefined,
  };
  if (typeof data.usage?.cost === 'number') result.cost = data.usage.cost;
  return result;
}
