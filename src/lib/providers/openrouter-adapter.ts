import {
  parseImageModelCapabilities,
  parseModelCapabilities,
  parseVideoModelCapabilities,
} from '@/lib/openrouter/capabilities';
import { OpenRouterClient } from '@/lib/openrouter/client';
import { OPENROUTER_PROVIDER } from '@/lib/providers/registry';
import type {
  ProviderCatalog,
  ProviderClient,
  ProviderDefinition,
  ProviderImageResult,
  ProviderVideoHandle,
  ProviderVideoStatus,
} from '@/lib/providers/types';
import type { ModelCapabilities, VideoGenerationRequest } from '@/lib/types';

const IMAGE_ENRICHMENT_LIMIT = 80;
const IMAGE_ENRICHMENT_BATCH_SIZE = 8;

/** Normalizes OpenRouter transport behind the shared provider contract. */
export class OpenRouterProviderAdapter implements ProviderClient {
  readonly definition: ProviderDefinition;

  constructor(
    private readonly client: OpenRouterClient,
    definition: ProviderDefinition = OPENROUTER_PROVIDER,
  ) {
    this.definition = definition;
  }

  async loadCatalog(): Promise<ProviderCatalog> {
    const [chatModels, videoModels, imageModels] = await Promise.all([
      this.client.getModels(),
      this.client.getVideoModels(),
      this.client.getImagesModels(),
    ]);

    // Dedicated image metadata is authoritative and is enriched before any
    // lower-priority catalogs are merged.
    const imageCapabilities = imageModels.map(parseImageModelCapabilities);
    // Endpoint metadata is optional, but every dedicated image row among the
    // first 80 source rows gets an enrichment attempt.
    const enrichmentTargets = imageCapabilities.slice(0, IMAGE_ENRICHMENT_LIMIT);
    for (let i = 0; i < enrichmentTargets.length; i += IMAGE_ENRICHMENT_BATCH_SIZE) {
      const batch = enrichmentTargets.slice(i, i + IMAGE_ENRICHMENT_BATCH_SIZE);
      await Promise.all(batch.map((capabilities) => this.enrichImageModel(capabilities)));
    }

    const byId = new Map<string, ModelCapabilities>();
    for (const capabilities of imageCapabilities) {
      byId.set(capabilities.id, capabilities);
    }
    for (const model of videoModels) {
      const capabilities = parseVideoModelCapabilities(model);
      if (!byId.has(capabilities.id)) byId.set(capabilities.id, capabilities);
    }
    for (const model of chatModels) {
      const capabilities = parseModelCapabilities(model);
      if (!byId.has(capabilities.id)) byId.set(capabilities.id, capabilities);
    }

    return {
      capabilities: [...byId.values()],
      counts: {
        image: imageModels.length,
        video: videoModels.length,
        chat: chatModels.length,
      },
    };
  }

  private async enrichImageModel(capabilities: ModelCapabilities): Promise<void> {
    try {
      const endpoint = await this.client.getImageModelEndpoints(capabilities.id);
      if (endpoint.pricing.length > 0) capabilities.pricingScheme = endpoint.pricing;
      if (endpoint.passthrough.length > 0) {
        capabilities.allowedPassthroughParameters = endpoint.passthrough;
        const known = new Set(capabilities.parameters.map((parameter) => parameter.key));
        for (const key of endpoint.passthrough) {
          if (!known.has(key)) {
            capabilities.parameters.push({
              key,
              label: key
                .replace(/_/g, ' ')
                .replace(/\b\w/g, (character) => character.toUpperCase()),
              type: 'text',
              group: 'provider',
              scope: 'image',
            });
          }
        }
      }
    } catch {
      // Endpoint metadata is optional enrichment. A failed endpoint must not
      // remove an otherwise usable model from the catalog.
    }
  }

  validateApiKey() {
    return this.client.validateApiKey();
  }

  completeText(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    opts?: { model?: string; temperature?: number; maxTokens?: number },
  ) {
    return this.client.completeText(messages, opts);
  }

  generateImage(
    modelId: string,
    body: Record<string, unknown>,
    mode: 'images' | 'chat',
  ): Promise<ProviderImageResult> {
    return mode === 'images'
      ? this.client.generateImageWithBody(modelId, body)
      : this.client.generateChatImageWithBody(modelId, body);
  }

  createVideoJob(request: VideoGenerationRequest): Promise<ProviderVideoHandle> {
    return this.client.createVideoJob(request);
  }

  getVideoJob(jobId: string, _model?: string): Promise<ProviderVideoStatus> {
    return this.client.getVideoJob(jobId);
  }

  downloadVideo(url: string, opts?: { providerJobId?: string; index?: number; model?: string }) {
    return this.client.downloadVideo(url, opts);
  }

  downloadVideoContent(jobId: string, opts?: { index?: number; model?: string }) {
    return this.client.downloadVideoContent(jobId, opts?.index ?? 0);
  }
}
