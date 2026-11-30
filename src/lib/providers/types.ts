import type {
  ApiKeyState,
  JobStatus,
  ModelCapabilities,
  VideoGenerationRequest,
} from '@/lib/types';

export type FetchImplementation = (
  input: string | URL,
  init?: RequestInit & { maxBytes?: number },
) => Promise<Response>;

export type ProviderKind = 'openrouter' | 'apx24' | 'openai-compatible' | 'hormouz' | 'bananaai';
export type ProviderVideoContract = 'openrouter' | 'apx' | 'hormouz' | 'bananaai' | 'none';

export interface ProviderDefinition {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  builtIn: boolean;
  logo: string;
  videoContract: ProviderVideoContract;
  configVersion: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CustomProviderRecord {
  id: string;
  name: string;
  baseUrl: string;
  configVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomProviderInput {
  name: string;
  baseUrl: string;
}

export interface CustomProviderPatch {
  name?: string;
  baseUrl?: string;
}

export interface ProviderSummary extends ProviderDefinition {
  active: boolean;
  keyState: ApiKeyState;
}

export interface ProviderSnapshot {
  providerId: string;
  kind: ProviderKind;
  baseUrl: string;
  configVersion: number;
  videoContract: ProviderVideoContract;
  model: string;
}

export interface ProviderCatalog {
  capabilities: ModelCapabilities[];
  counts: { image: number; video: number; chat: number };
}

export interface ProviderUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cost?: number;
}

export interface ProviderImageResult {
  images: Array<{ url: string }>;
  usage?: ProviderUsage;
  provider?: string;
}

export interface ProviderVideoHandle {
  jobId: string;
  status: 'queued' | 'processing';
}

export interface ProviderVideoStatus {
  status: JobStatus;
  progress?: number;
  videoUrl?: string;
  videoUrls?: string[];
  error?: string;
  cost?: number;
}

export interface ProviderClient {
  readonly definition: ProviderDefinition;
  validateApiKey(): Promise<{ valid: boolean; label?: string; usage?: number; limit?: number }>;
  loadCatalog(): Promise<ProviderCatalog>;
  completeText(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    opts?: { model?: string; temperature?: number; maxTokens?: number },
  ): Promise<{ text: string; usage?: ProviderUsage }>;
  generateImage(
    modelId: string,
    body: Record<string, unknown>,
    mode: 'images' | 'chat',
  ): Promise<ProviderImageResult>;
  createVideoJob(request: VideoGenerationRequest): Promise<ProviderVideoHandle>;
  getVideoJob(jobId: string, model?: string): Promise<ProviderVideoStatus>;
  downloadVideo(
    url: string,
    opts?: { providerJobId?: string; index?: number; model?: string },
  ): Promise<Buffer>;
  downloadVideoContent(jobId: string, opts?: { index?: number; model?: string }): Promise<Buffer>;
}
