import {
  parseImageModelCapabilities,
  parseModelCapabilities,
  parseVideoModelCapabilities,
} from '@/lib/openrouter/capabilities';
import { mockProvider } from '@/lib/openrouter/mock';
import { OPENROUTER_PROVIDER } from '@/lib/providers/registry';
import type {
  ProviderCatalog,
  ProviderClient,
  ProviderDefinition,
  ProviderImageResult,
  ProviderVideoHandle,
  ProviderVideoStatus,
} from '@/lib/providers/types';
import { AppError } from '@/lib/server/errors';
import type { VideoGenerationRequest } from '@/lib/types';

/** Provider-independent, credential-free implementation for MOCK_AI mode. */
export class MockProviderAdapter implements ProviderClient {
  readonly definition: ProviderDefinition;

  constructor(definition: ProviderDefinition = OPENROUTER_PROVIDER) {
    this.definition = definition;
  }

  async validateApiKey() {
    return { valid: true, label: 'mock' };
  }

  async loadCatalog(): Promise<ProviderCatalog> {
    const chatModels = mockProvider.getModels();
    const videoModels = mockProvider.getVideoModels();
    const imageModels = mockProvider.getImagesModels();
    const byId = new Map<string, ReturnType<typeof parseImageModelCapabilities>>();

    for (const model of imageModels) {
      const capabilities = parseImageModelCapabilities(model);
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

  async completeText(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    _opts?: { model?: string; temperature?: number; maxTokens?: number },
  ) {
    return { text: await mockProvider.enhancePrompt(messages.at(-1)?.content ?? '', 'image') };
  }

  async generateImage(
    modelId: string,
    body: Record<string, unknown>,
    mode: 'images' | 'chat',
  ): Promise<ProviderImageResult> {
    return mode === 'images'
      ? mockProvider.generateImageWithBody(modelId, body)
      : mockProvider.generateChatImageWithBody(modelId, body);
  }

  createVideoJob(request: VideoGenerationRequest): Promise<ProviderVideoHandle> {
    return mockProvider.createVideoJob(request);
  }

  getVideoJob(jobId: string, _model?: string): Promise<ProviderVideoStatus> {
    return mockProvider.getVideoJob(jobId);
  }

  async downloadVideo(
    _url: string,
    _opts?: { providerJobId?: string; index?: number; model?: string },
  ): Promise<Buffer> {
    throw this.contentDownloadNotSupported();
  }

  async downloadVideoContent(
    _jobId: string,
    _opts?: { index?: number; model?: string },
  ): Promise<Buffer> {
    throw this.contentDownloadNotSupported();
  }

  private contentDownloadNotSupported(): AppError {
    return new AppError(
      'mock_mode',
      'Mock video content is returned as a data URL and is not downloaded',
      400,
    );
  }
}
