/**
 * OpenRouterClient — the single gateway to the OpenRouter API.
 *
 * All server-side OpenRouter communication goes through this class.
 * React components never call fetch() against OpenRouter directly.
 *
 * Endpoints used:
 *  - GET  /api/v1/models                      → model discovery
 *  - POST /api/v1/chat/completions            → text (prompt assistant) + image generation
 *  - POST /api/v1/videos                      → async video job creation
 *  - GET  /api/v1/videos/{id}                 → video job status
 *  - GET  /api/v1/key                         → API key validation
 *
 * NOTE: the async video API shape is isolated behind createVideoJob/getVideoJob
 * so that if OpenRouter's video endpoint contract evolves, only this file
 * needs to change.
 */
import type {
  ImageGenerationRequest,
  OpenRouterImageModel,
  OpenRouterModel,
  OpenRouterVideoModel,
  PricingSchemeLine,
  VideoGenerationRequest,
} from '@/lib/types';
import { AppError } from '@/lib/server/errors';
import { logger } from '@/lib/server/logger';
import type { FetchImplementation } from '@/lib/providers/types';
import {
  mapCreateResponse,
  mapPollResponse,
  nextContentUrl,
  type OpenRouterVideoCreateResponse,
} from '@/lib/openrouter/video-contract';

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

const MAX_JSON_RESPONSE_BYTES = 16 * 1024 * 1024;

export interface OpenRouterUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cost?: number;
}

export interface GeneratedImage {
  /** data URL or remote URL */
  url: string;
}

export interface ImageGenerationResult {
  images: GeneratedImage[];
  usage?: OpenRouterUsage;
  provider?: string;
}

export interface VideoJobHandle {
  jobId: string;
  status: 'queued' | 'processing';
}

export interface VideoJobStatus {
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled' | 'expired';
  progress?: number;
  videoUrl?: string;
  /** All resolvable output URLs (unsigned_urls[]) — first is videoUrl. */
  videoUrls?: string[];
  error?: string;
}

export class OpenRouterClient {
  private apiKey: string;
  private readonly baseUrl: string;

  constructor(
    apiKey: string,
    baseUrl = OPENROUTER_BASE_URL,
    private readonly fetchImpl: FetchImplementation = fetch,
  ) {
    if (!apiKey) throw new AppError('missing_api_key', 'OpenRouter API key is not configured', 401);
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
  }

  // Exposed for provider adapters
  protected getBaseUrl(): string {
    return this.baseUrl;
  }

  protected getApiKey(): string {
    return this.apiKey;
  }

  // Exposed for provider adapters to make authenticated requests
  protected async request<T>(
    path: string,
    init: RequestInit & { timeoutMs?: number } = {},
  ): Promise<T> {
    const { timeoutMs = 120_000, ...rest } = init;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...rest,
        redirect: 'manual',
        maxBytes: MAX_JSON_RESPONSE_BYTES,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.APP_URL ?? 'http://localhost:3000',
          'X-Title': 'MediaForge AI',
          ...(rest.headers as Record<string, string> | undefined),
        },
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw AppError.timeout(`Request to ${path} timed out after ${timeoutMs}ms`);
      }
      throw AppError.network(err instanceof Error ? err.message : 'Network failure');
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw AppError.fromHttpStatus(res.status, path, bodyText);
    }

    return (await res.json()) as T;
  }

  // ── Model discovery ───────────────────────────────────────────────────────

  async getModels(): Promise<OpenRouterModel[]> {
    const data = await this.request<{ data: OpenRouterModel[] }>('/models', {
      timeoutMs: 30_000,
    });
    return data.data ?? [];
  }

  /**
   * Dedicated image-generation catalog with structured parameter metadata
   * (enums with values, ranges with min/max, booleans). This is where the
   * full set of image models (flux, recraft, qwen-image, gpt-image, muse…)
   * lives — separate from the chat-completions catalog.
   * Endpoint: GET /api/v1/images/models
   */
  async getImagesModels(): Promise<OpenRouterImageModel[]> {
    const data = await this.request<{ data: OpenRouterImageModel[] }>('/images/models', {
      timeoutMs: 30_000,
    });
    return data.data ?? [];
  }

  /**
   * Per-model provider endpoints: structured pricing (billable/unit/cost)
   * and allowed passthrough parameters (steps, guidance, moderation…).
   */
  async getImageModelEndpoints(modelId: string): Promise<{
    pricing: PricingSchemeLine[];
    passthrough: string[];
    parameters: OpenRouterImageModel['supported_parameters'];
  }> {
    const data = await this.request<{
      endpoints?: Array<{
        pricing?: Array<{ billable?: string; unit?: string; cost_usd?: number }>;
        allowed_passthrough_parameters?: string[];
        supported_parameters?: OpenRouterImageModel['supported_parameters'];
      }>;
    }>(`/images/models/${encodeURIComponent(modelId)}/endpoints`, { timeoutMs: 30_000 });

    const first = data.endpoints?.[0];
    return {
      pricing: (first?.pricing ?? [])
        .filter((p) => typeof p.cost_usd === 'number' && p.billable && p.unit)
        .map((p) => ({ billable: p.billable!, unit: p.unit!, costPerUnit: p.cost_usd! })),
      passthrough: first?.allowed_passthrough_parameters ?? [],
      parameters: first?.supported_parameters,
    };
  }

  /**
   * Video model catalog with structured capability metadata (resolutions,
   * aspect ratios, durations, frame images, audio, seed, pricing SKUs).
   * Endpoint: GET /api/v1/videos/models
   */
  async getVideoModels(): Promise<OpenRouterVideoModel[]> {
    const data = await this.request<{ data: OpenRouterVideoModel[] }>('/videos/models', {
      timeoutMs: 30_000,
    });
    return data.data ?? [];
  }

  // ── API key validation ────────────────────────────────────────────────────

  async validateApiKey(): Promise<{
    valid: boolean;
    label?: string;
    usage?: number;
    limit?: number;
  }> {
    try {
      const data = await this.request<{
        data?: { label?: string; usage?: number; limit?: number };
      }>('/key', { timeoutMs: 15_000 });
      return {
        valid: true,
        label: data.data?.label,
        usage: data.data?.usage,
        limit: data.data?.limit,
      };
    } catch (err) {
      if (
        err instanceof AppError &&
        (err.code === 'invalid_api_key' || err.code === 'missing_api_key')
      ) {
        return { valid: false };
      }
      throw err;
    }
  }

  // ── Text generation (prompt assistant) ────────────────────────────────────

  async completeText(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    opts: { model?: string; temperature?: number; maxTokens?: number } = {},
  ): Promise<{ text: string; usage?: OpenRouterUsage }> {
    const model = opts.model?.trim();
    if (!model) {
      throw new AppError(
        'assistant_model_required',
        'Text completion requires an explicit model',
        400,
      );
    }
    const body = {
      model,
      messages,
      temperature: opts.temperature ?? 0.7,
      max_tokens: opts.maxTokens ?? 2048,
    };
    const data = await this.request<{
      choices?: Array<{ message?: { content?: string } }>;
      usage?: OpenRouterUsage;
    }>('/chat/completions', {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 60_000,
    });
    const text = data.choices?.[0]?.message?.content ?? '';
    return { text, usage: data.usage };
  }

  // ── Image generation ──────────────────────────────────────────────────────

  /**
   * Transport for the DEDICATED Images API (POST /images/generations).
   * The request body is built and validated by the request-builder BEFORE
   * this method is called — this method only performs the HTTP call and
   * parses the response. No secrets are logged.
   */
  async generateImageWithBody(
    modelId: string,
    body: Record<string, unknown>,
  ): Promise<ImageGenerationResult> {
    logger.info('openrouter.images_generation', { model: modelId });

    const data = await this.request<{
      data?: Array<{ url?: string; b64_json?: string; image_url?: { url?: string } }>;
      usage?: OpenRouterUsage & { cost?: number };
    }>('/images/generations', {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 180_000,
    });

    const images: GeneratedImage[] = [];
    for (const item of data.data ?? []) {
      const url =
        item.url ??
        (item.b64_json ? `data:image/png;base64,${item.b64_json}` : item.image_url?.url);
      if (url) images.push({ url });
    }

    if (images.length === 0) {
      throw new AppError(
        'no_image_output',
        'Images API returned no image data',
        502,
        'The model completed but did not return an image. Try a different prompt or model.',
      );
    }

    return { images, usage: data.usage };
  }

  /**
   * Transport for CHAT-COMPLETIONS image models. The request body (messages
   * with multimodal content parts + modalities) is built and validated by
   * the request-builder; this method performs the HTTP call.
   */
  async generateChatImageWithBody(
    modelId: string,
    body: Record<string, unknown>,
  ): Promise<ImageGenerationResult> {
    logger.info('openrouter.chat_image', { model: modelId });

    const data = await this.request<{
      choices?: Array<{
        message?: {
          images?: Array<{ type: string; image_url?: { url?: string } }>;
        };
      }>;
      usage?: OpenRouterUsage;
      provider?: string;
    }>('/chat/completions', {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 180_000,
    });

    const images: GeneratedImage[] = [];
    for (const choice of data.choices ?? []) {
      for (const img of choice.message?.images ?? []) {
        const url = img.image_url?.url;
        if (url) images.push({ url });
      }
    }

    if (images.length === 0) {
      throw new AppError(
        'no_image_output',
        'Model returned no image data',
        502,
        'The model completed but did not return an image. It may not support image generation for this prompt.',
      );
    }

    return { images, usage: data.usage, provider: data.provider };
  }

  // ── Video generation (async jobs) ─────────────────────────────────────────

  async createVideoJob(req: VideoGenerationRequest): Promise<VideoJobHandle> {
    const body: Record<string, unknown> = {
      model: req.model,
      prompt: req.prompt,
    };
    if (req.negativePrompt) body.negative_prompt = req.negativePrompt;
    if (req.duration) body.duration = req.duration;
    if (req.resolution && req.resolution !== 'auto') body.resolution = req.resolution;
    if (req.size) body.size = req.size;
    if (req.aspectRatio && req.aspectRatio !== 'auto') body.aspect_ratio = req.aspectRatio;
    if (req.fps) body.fps = req.fps;
    if (typeof req.audio === 'boolean') body.audio = req.audio;
    if (typeof req.seed === 'number') body.seed = req.seed;
    // Images ride in frame_images[] (first/last frame) and input_references[]
    // per the official OpenAPI contract — legacy first_frame_image /
    // last_frame_image / reference_images fields are NOT part of the API and
    // were silently ignored, making i2v behave like t2v.
    const frameImages: Array<{
      type: 'image_url';
      image_url: { url: string };
      frame_type: 'first_frame' | 'last_frame';
    }> = [];
    if (req.firstFrame) {
      frameImages.push({
        type: 'image_url',
        image_url: { url: req.firstFrame.url },
        frame_type: 'first_frame',
      });
    }
    if (req.lastFrame) {
      frameImages.push({
        type: 'image_url',
        image_url: { url: req.lastFrame.url },
        frame_type: 'last_frame',
      });
    }
    if (frameImages.length > 0) body.frame_images = frameImages;
    if (req.referenceImages?.length) {
      body.input_references = req.referenceImages.map((r) => ({
        type: 'image_url',
        image_url: { url: r.url },
      }));
    }
    if (req.providerOptions && Object.keys(req.providerOptions).length > 0) {
      body.provider = req.providerOptions;
    }

    logger.info('openrouter.createVideoJob', { model: req.model });

    // Real contract (openapi.yaml): POST /videos → 202
    // { id, polling_url, status: 'pending' | ... } — normalized centrally in
    // video-contract.ts.
    const data = await this.request<OpenRouterVideoCreateResponse>('/videos', {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 60_000,
    });

    return mapCreateResponse(data);
  }

  async getVideoJob(jobId: string): Promise<VideoJobStatus> {
    // Real contract (openapi.yaml): GET /videos/{jobId} → 200
    // { id, polling_url, status, generation_id?, unsigned_urls?: string[],
    //   usage?: { cost }, error?: string }
    // Video URLs live in `unsigned_urls[]` (NOT output.url / video.url), and
    // statuses are 'pending' / 'in_progress' — normalized centrally in
    // video-contract.ts.
    const data = await this.request<OpenRouterVideoCreateResponse>(
      `/videos/${encodeURIComponent(jobId)}`,
      { timeoutMs: 30_000 },
    );

    const mapped = mapPollResponse(data);
    if (mapped.cost !== undefined) {
      logger.info('openrouter.video_job_polled', {
        jobId,
        status: mapped.status,
        cost: mapped.cost,
      });
    }
    return mapped;
  }

  /**
   * Download a completed video to a Buffer for local storage.
   *
   * `unsigned_urls[]` entries are not guaranteed to be pre-signed (BytePlus/
   * ByteDance storage 401s on a bare fetch), so on a 401/403 this retries
   * the SAME resource through OpenRouter's authenticated streaming endpoint
   * GET /videos/{jobId}/content (index = position within unsigned_urls).
   */
  async downloadVideo(
    url: string,
    opts: { providerJobId?: string; index?: number } = {},
  ): Promise<Buffer> {
    try {
      return await this.downloadVideoRaw(url);
    } catch (err) {
      const retriable401 =
        err instanceof AppError &&
        err.code === 'invalid_api_key' &&
        typeof opts.providerJobId === 'string' &&
        opts.providerJobId.length > 0;
      if (!retriable401) throw err;
      logger.warn('video.download_unauthorized_fallback', {
        providerJobId: opts.providerJobId,
        index: opts.index ?? 0,
      });
      return this.downloadVideoContent(opts.providerJobId!, opts.index ?? 0);
    }
  }

  /** Bare fetch of a (possibly pre-signed) provider URL. No auth header. */
  private async downloadVideoRaw(url: string): Promise<Buffer> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 300_000);
    try {
      const res = await this.fetchImpl(url, { signal: controller.signal });
      if (!res.ok) throw AppError.fromHttpStatus(res.status, 'video-download', '');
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

  /**
   * Fallback fetch of completed video content via OpenRouter's own
   * authenticated streaming endpoint (GET /videos/{jobId}/content?index=0).
   * Used when a job reports `completed` but its `unsigned_urls[]` entry
   * requires auth (or is missing) — otherwise such jobs would hang in the UI
   * forever even though the provider finished (and billed) the generation.
   */
  async downloadVideoContent(jobId: string, index = 0): Promise<Buffer> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 300_000);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${nextContentUrl(jobId, index)}`, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'HTTP-Referer': process.env.APP_URL ?? 'http://localhost:3000',
          'X-Title': 'MediaForge AI',
        },
      });
      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        throw AppError.fromHttpStatus(res.status, 'video-content', bodyText);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) throw new AppError('empty_media', 'Video content stream is empty', 502);
      return buf;
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof Error && err.name === 'AbortError')
        throw AppError.timeout('Video content fetch timed out');
      throw AppError.network(err instanceof Error ? err.message : 'Video content fetch failed');
    } finally {
      clearTimeout(timer);
    }
  }
}
