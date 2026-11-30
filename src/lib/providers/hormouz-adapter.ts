import { Buffer } from 'node:buffer';
import type { ModelCapabilities, VideoGenerationRequest } from '@/lib/types';
import { AppError } from '@/lib/server/errors';
import { logger } from '@/lib/server/logger';
import {
  HORMOUZ_IMAGE_MODELS,
  HORMOUZ_VIDEO_MODELS,
  type HormouzMediaModel,
} from '@/lib/providers/hormouz-catalog';
import { hormouzImageSpec } from '@/lib/providers/hormouz-model-specs';
import type {
  FetchImplementation,
  ProviderCatalog,
  ProviderClient,
  ProviderDefinition,
  ProviderImageResult,
  ProviderVideoHandle,
  ProviderVideoStatus,
} from '@/lib/providers/types';

const HORMOUZ_BASE_URL = 'https://api.hormouz.net/v1';
const HORMOUZ_HOST = 'api.hormouz.net';

interface HormozModelListResponse {
  data?: Array<{
    id: string;
    name?: string;
    description?: string;
    context_length?: number;
    modality?: string[];
  }>;
}

interface HormozAsset {
  id: string;
  url: string;
  mime_type?: string | null;
  size?: number | null;
}

interface HormozPrediction {
  id: string;
  status: 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled';
  error?: string | null;
  assets?: HormozAsset[];
}

function mediaCapabilities(model: HormouzMediaModel): ModelCapabilities {
  const isVideo = model.type === 'video';
  return {
    id: model.id,
    name: model.name,
    provider: 'hormouz',
    inputModalities: ['text'],
    outputModalities: [isVideo ? 'video' : 'image'],
    supportsImageGeneration: !isVideo,
    supportsVideoGeneration: isVideo,
    supportsTextInput: true,
    supportsImageInput: false,
    supportsReferenceImages: false,
    supportsFirstFrame: false,
    supportsLastFrame: false,
    supportsAudio: false,
    supportsNegativePrompt: false,
    supportsSeed: false,
    supportsMultipleOutputs: false,
    maxOutputs: 1,
    supportedAspectRatios: [],
    supportedResolutions: [],
    supportedSizes: [],
    supportedDurations: [],
    supportedQualities: [],
    supportedParameters: ['prompt'],
    isVideoModel: isVideo,
    isDedicatedImageModel: !isVideo,
    isVariant: false,
    parameters: isVideo ? [] : (hormouzImageSpec(model.id)?.parameters ?? []),
    supportedGenerationTypes: model.generationTypes,
  };
}

function chatCapabilities(
  model: NonNullable<HormozModelListResponse['data']>[number],
): ModelCapabilities {
  const modalities = (model.modality ?? []).map((m) => m.toLowerCase());
  const acceptsText = modalities.length === 0 || modalities.includes('text');
  return {
    id: model.id,
    name: model.name ?? model.id,
    provider: 'hormouz',
    description: model.description,
    contextLength: model.context_length,
    inputModalities: modalities.filter((m) => m === 'text' || m === 'image'),
    outputModalities: ['text'],
    supportsImageGeneration: false,
    supportsVideoGeneration: false,
    supportsTextInput: acceptsText,
    supportsImageInput: modalities.includes('image'),
    supportsReferenceImages: false,
    supportsFirstFrame: false,
    supportsLastFrame: false,
    supportsAudio: false,
    supportsNegativePrompt: false,
    supportsSeed: false,
    supportsMultipleOutputs: false,
    maxOutputs: 1,
    supportedAspectRatios: [],
    supportedResolutions: [],
    supportedSizes: [],
    supportedDurations: [],
    supportedQualities: [],
    supportedParameters: [],
    isVideoModel: false,
    isDedicatedImageModel: false,
    isVariant: false,
    parameters: [],
    supportedGenerationTypes: [],
  };
}

function isHormozUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === HORMOUZ_HOST;
  } catch {
    return false;
  }
}

export class HormouzAdapter implements ProviderClient {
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
      await this.request<HormozModelListResponse>('/models?api_shape=chat_completions', {
        timeoutMs: 15_000,
      });
      return { valid: true };
    } catch (err) {
      if (err instanceof AppError && err.code === 'invalid_api_key') return { valid: false };
      throw err;
    }
  }

  async loadCatalog(): Promise<ProviderCatalog> {
    const list = await this.request<HormozModelListResponse>('/models?api_shape=chat_completions', {
      timeoutMs: 30_000,
    });
    const chat = (list.data ?? []).map(chatCapabilities);
    const images = HORMOUZ_IMAGE_MODELS.map(mediaCapabilities);
    const videos = HORMOUZ_VIDEO_MODELS.map(mediaCapabilities);

    const byId = new Map<string, ModelCapabilities>();
    for (const capabilities of [...images, ...videos, ...chat]) {
      if (!byId.has(capabilities.id)) byId.set(capabilities.id, capabilities);
    }

    return {
      capabilities: [...byId.values()],
      counts: { image: images.length, video: videos.length, chat: chat.length },
    };
  }

  completeText(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    opts?: { model?: string; temperature?: number; maxTokens?: number },
  ) {
    const model = opts?.model?.trim();
    if (!model) {
      throw new AppError(
        'assistant_model_required',
        'Text completion requires an explicit model',
        400,
      );
    }
    return this.request<{
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    }>('/chat/completions', {
      method: 'POST',
      body: JSON.stringify({
        model,
        messages,
        temperature: opts?.temperature ?? 0.7,
        max_tokens: opts?.maxTokens ?? 2048,
      }),
      timeoutMs: 60_000,
    }).then((data) => ({ text: data.choices?.[0]?.message?.content ?? '', usage: data.usage }));
  }

  async generateImage(
    modelId: string,
    body: Record<string, unknown>,
    mode: 'images' | 'chat',
  ): Promise<ProviderImageResult> {
    if (mode !== 'images') {
      throw new AppError(
        'unsupported_parameter',
        'Hormouz image models run through predictions only',
        400,
      );
    }
    const { model: _model, ...input } = body;
    const created = await this.createPrediction(modelId, input);
    const settled = await this.waitForPrediction(created.id);
    const asset = settled.assets?.[0];
    if (!asset) {
      throw new AppError(
        'no_image_output',
        'Hormouz prediction returned no assets',
        502,
        'The model completed but did not return an image. Try a different prompt or model.',
      );
    }
    const url = await this.downloadAssetAsDataUrl(asset);
    return { images: [{ url }], provider: 'hormouz' };
  }

  async createVideoJob(request: VideoGenerationRequest): Promise<ProviderVideoHandle> {
    const created = await this.createPrediction(request.model, { prompt: request.prompt });
    return { jobId: created.id, status: created.status === 'processing' ? 'processing' : 'queued' };
  }

  async getVideoJob(jobId: string): Promise<ProviderVideoStatus> {
    const prediction = await this.getPrediction(jobId);
    if (prediction.status === 'failed') {
      return {
        status: 'failed',
        error: prediction.error ?? 'Video generation failed on the provider side',
      };
    }
    if (prediction.status === 'canceled') return { status: 'cancelled' };
    if (prediction.status === 'succeeded' && prediction.assets?.length) {
      const urls = prediction.assets.map((asset) => asset.url);
      return { status: 'completed', videoUrl: urls[0], videoUrls: urls };
    }
    return { status: 'processing' };
  }

  async downloadVideo(url: string): Promise<Buffer> {
    return this.fetchBinary(url, isHormozUrl(url));
  }

  async downloadVideoContent(jobId: string, opts?: { index?: number }): Promise<Buffer> {
    const prediction = await this.getPrediction(jobId);
    const asset = prediction.assets?.[opts?.index ?? 0];
    if (!asset) {
      throw new AppError('no_image_output', 'Hormouz prediction has no asset at that index', 502);
    }
    return this.fetchBinary(asset.url, isHormozUrl(asset.url));
  }

  private async createPrediction(
    version: string,
    input: Record<string, unknown>,
  ): Promise<HormozPrediction> {
    logger.info('hormouz.create_prediction', { model: version });
    return this.request<HormozPrediction>('/predictions', {
      method: 'POST',
      body: JSON.stringify({ version, input }),
      timeoutMs: 60_000,
    });
  }

  private getPrediction(id: string): Promise<HormozPrediction> {
    return this.request<HormozPrediction>(`/predictions/${encodeURIComponent(id)}`, {
      timeoutMs: 30_000,
    });
  }

  private async waitForPrediction(id: string): Promise<HormozPrediction> {
    const deadline = Date.now() + 10 * 60_000;
    while (Date.now() < deadline) {
      const prediction = await this.getPrediction(id);
      if (prediction.status === 'failed' || prediction.status === 'canceled') {
        throw new AppError(
          'provider_error',
          `Hormouz prediction ${id} ${prediction.status}: ${prediction.error ?? 'no detail'}`,
          502,
          'The AI provider could not complete this generation. Try again or choose another model.',
          true,
        );
      }
      if (prediction.status === 'succeeded' && prediction.assets?.length) return prediction;
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    throw AppError.timeout(`Hormouz prediction ${id} did not complete in time`);
  }

  private async downloadAssetAsDataUrl(asset: HormozAsset): Promise<string> {
    const bytes = await this.fetchBinary(asset.url, isHormozUrl(asset.url));
    const mime = asset.mime_type ?? 'image/png';
    return `data:${mime};base64,${bytes.toString('base64')}`;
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
        throw AppError.fromHttpStatus(res.status, 'hormouz-asset', bodyText);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) throw new AppError('empty_media', 'Downloaded media is empty', 502);
      return buf;
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw AppError.timeout('Hormouz media download timed out');
      }
      throw AppError.network(err instanceof Error ? err.message : 'Hormouz media download failed');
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
      res = await this.fetchImpl(`${HORMOUZ_BASE_URL}${path}`, {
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
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw AppError.fromHttpStatus(res.status, path, bodyText);
    }
    return (await res.json()) as T;
  }
}
