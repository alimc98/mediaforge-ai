/**
 * Typed client-side API layer.
 *
 * The browser NEVER talks to OpenRouter directly — every call goes through
 * these app endpoints. Errors are normalized into a ClientApiError carrying
 * the server's user-friendly message.
 */
import type {
  AppSettings,
  ApiKeyState,
  AppVersionInfo,
  Generation,
  GenerationJob,
  MediaAsset,
  ModelCapabilities,
  PromptEnhancement,
  PromptTemplate,
  UsageRecord,
} from '@/lib/types';
import type {
  CustomProviderInput,
  CustomProviderPatch,
  ProviderDefinition,
  ProviderSummary,
} from '@/lib/providers/types';

export const SETTINGS_WRITE_SCOPE = 'settings-write';

export interface StorageStatus {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyHint: string | null;
  secretKeyHint: string | null;
  configured: boolean;
}

export class ClientApiError extends Error {
  readonly code: string;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly status: number;

  constructor(
    status: number,
    body: { error?: { code: string; message: string; userMessage: string; retryable: boolean } },
  ) {
    super(body.error?.message ?? `Request failed (${status})`);
    this.name = 'ClientApiError';
    this.status = status;
    this.code = body.error?.code ?? 'unknown';
    this.userMessage = body.error?.userMessage ?? 'Something went wrong. Please try again.';
    this.retryable = body.error?.retryable ?? false;
  }
}

export function isProviderChangedError(error: unknown): error is ClientApiError {
  return error instanceof ClientApiError && error.code === 'provider_changed';
}

function assertExpectedProvider(expectedProviderId: string | undefined, actualProviderId: string) {
  if (expectedProviderId && actualProviderId !== expectedProviderId) {
    throw new ClientApiError(409, {
      error: {
        code: 'provider_changed',
        message: `Expected provider ${expectedProviderId}, received ${actualProviderId}`,
        userMessage: 'The active API provider changed. Open Settings and try again.',
        retryable: false,
      },
    });
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  if (!res.ok) {
    let body: {
      error?: { code: string; message: string; userMessage: string; retryable: boolean };
    } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      // non-JSON error
    }
    throw new ClientApiError(res.status, body);
  }
  return (await res.json()) as T;
}

function apiKeyPath(providerId?: string): string {
  return providerId ? `/api/apikey?providerId=${encodeURIComponent(providerId)}` : '/api/apikey';
}

async function setApiKeyRequest(
  providerId: string,
  apiKey: string,
): Promise<{ state: ApiKeyState }>;
async function setApiKeyRequest(apiKey: string): Promise<{ state: ApiKeyState }>;
async function setApiKeyRequest(
  providerIdOrApiKey: string,
  apiKey?: string,
): Promise<{ state: ApiKeyState }> {
  const providerFirst = arguments.length === 2;
  const body = providerFirst
    ? { ...(providerIdOrApiKey ? { providerId: providerIdOrApiKey } : {}), apiKey: apiKey! }
    : { apiKey: providerIdOrApiKey };
  return request<{ state: ApiKeyState }>('/api/apikey', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export const api = {
  // ── Models ──────────────────────────────────────────────────────────────
  getModels: async (refresh = false, providerId?: string) => {
    const params = new URLSearchParams();
    if (refresh) params.set('refresh', '1');
    if (providerId) params.set('providerId', providerId);
    const query = params.toString();
    const data = await request<{
      providerId: string;
      mockMode: boolean;
      fetchedAt: string;
      lastSync: {
        syncedAt: string;
        imageCount: number;
        videoCount: number;
        chatCount: number;
        durationMs: number;
        trigger: string;
      } | null;
      count: number;
      capabilities: ModelCapabilities[];
    }>(`/api/models${query ? `?${query}` : ''}`);
    assertExpectedProvider(providerId, data.providerId);
    return data;
  },

  syncModels: async (providerId?: string) => {
    const query = providerId ? `?providerId=${encodeURIComponent(providerId)}` : '';
    const data = await request<{
      providerId: string;
      sync: {
        syncedAt: string;
        imageCount: number;
        videoCount: number;
        chatCount: number;
        durationMs: number;
        trigger: string;
      };
      previous: {
        syncedAt: string;
        imageCount: number;
        videoCount: number;
        chatCount: number;
        durationMs: number;
        trigger: string;
      } | null;
    }>(`/api/models/sync${query}`, { method: 'POST' });
    assertExpectedProvider(providerId, data.providerId);
    return data;
  },

  // ── Providers ───────────────────────────────────────────────────────────────
  getProviders: () =>
    request<{
      providers: ProviderSummary[];
      activeProviderId: string;
      mockMode: boolean;
    }>('/api/providers'),

  createCustomProvider: (body: CustomProviderInput) =>
    request<{ provider: ProviderDefinition }>('/api/providers', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateCustomProvider: (id: string, body: CustomProviderPatch) =>
    request<{ provider: ProviderDefinition }>(`/api/providers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteCustomProvider: (id: string) =>
    request<{ ok: true }>(`/api/providers/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getAppVersion: () => request<AppVersionInfo>('/api/app-version'),

  // ── Generation ──────────────────────────────────────────────────────────
  generateImage: (body: Record<string, unknown>) =>
    request<{ generation: Generation; media: MediaAsset[] }>('/api/generate/image', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  generateVideo: (body: Record<string, unknown>) =>
    request<{ job: GenerationJob }>('/api/generate/video', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // ── Jobs ────────────────────────────────────────────────────────────────
  getJobs: () => request<{ jobs: GenerationJob[] }>('/api/jobs'),
  getJob: (id: string) => request<{ job: GenerationJob }>(`/api/video/${id}`),
  jobAction: (id: string, action: 'retry' | 'cancel') =>
    request<{ job: GenerationJob }>(`/api/video/${id}`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  deleteJob: (id: string) => request<{ ok: boolean }>(`/api/video/${id}`, { method: 'DELETE' }),

  // ── Media ───────────────────────────────────────────────────────────────
  getMedia: (params: { filter?: string; search?: string; collection?: string } = {}) => {
    const sp = new URLSearchParams();
    if (params.filter) sp.set('filter', params.filter);
    if (params.search) sp.set('search', params.search);
    if (params.collection) sp.set('collection', params.collection);
    const qs = sp.toString();
    return request<{ media: MediaAsset[] }>(`/api/media${qs ? `?${qs}` : ''}`);
  },
  patchMedia: (id: string, patch: { favorite?: boolean; collectionId?: string | null }) =>
    request<{ media: MediaAsset }>(`/api/media/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteMedia: (id: string) => request<{ ok: boolean }>(`/api/media/${id}`, { method: 'DELETE' }),
  clearAllMedia: () => request<{ ok: boolean }>('/api/media?all=1', { method: 'DELETE' }),

  // ── History ─────────────────────────────────────────────────────────────
  getHistory: () => request<{ generations: Generation[] }>('/api/history'),
  deleteGeneration: (id: string) =>
    request<{ ok: boolean }>(`/api/history?id=${id}`, { method: 'DELETE' }),
  clearHistory: () => request<{ ok: boolean }>('/api/history?all=1', { method: 'DELETE' }),
  getPromptHistory: () =>
    request<{ prompts: Array<{ id: string; prompt: string; createdAt: string }> }>(
      '/api/history?kind=prompts',
    ),

  // ── Settings ────────────────────────────────────────────────────────────
  getSettings: () => request<{ settings: AppSettings; mockMode: boolean }>('/api/settings'),
  patchSettings: (patch: Partial<AppSettings>) =>
    request<{ settings: AppSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  getStorage: () => request<{ storage: StorageStatus }>('/api/storage'),
  saveStorage: (input: {
    endpoint: string;
    bucket: string;
    region?: string;
    accessKey?: string;
    secretKey?: string;
  }) =>
    request<{ storage: StorageStatus }>('/api/storage', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  // ── API key ─────────────────────────────────────────────────────────────
  getApiKeyState: (providerId?: string) =>
    request<{ state: ApiKeyState; mockMode: boolean }>(apiKeyPath(providerId)),

  setApiKey: setApiKeyRequest,

  validateApiKey: (providerId?: string) =>
    request<{ valid: boolean; label?: string }>(apiKeyPath(providerId), {
      method: 'PUT',
    }),

  removeApiKey: (providerId?: string) =>
    request<{ state: ApiKeyState }>(apiKeyPath(providerId), {
      method: 'DELETE',
    }),

  // ── Prompts ─────────────────────────────────────────────────────────────
  enhancePrompt: (body: {
    prompt: string;
    kind: 'image' | 'video';
    action: string;
    targetLanguage?: string;
  }) =>
    request<PromptEnhancement>('/api/prompts/enhance', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getPromptTemplates: () => request<{ prompts: PromptTemplate[] }>('/api/prompts'),
  createPromptTemplate: (body: {
    title: string;
    content: string;
    category: string;
    tags: string[];
  }) =>
    request<{ prompt: PromptTemplate }>('/api/prompts', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updatePromptTemplate: (
    id: string,
    body: { title: string; content: string; category: string; tags: string[] },
  ) =>
    request<{ prompt: PromptTemplate }>(`/api/prompts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deletePromptTemplate: (id: string) =>
    request<{ ok: boolean }>(`/api/prompts?id=${id}`, { method: 'DELETE' }),

  // ── Usage ───────────────────────────────────────────────────────────────
  getUsage: () =>
    request<{
      isEstimate: boolean;
      totalEstimatedSpend: number;
      imageSpend: number;
      videoSpend: number;
      generationCount: number;
      imageCount: number;
      videoCount: number;
      byModel: Array<{ model: string; count: number; spend: number }>;
    }>('/api/usage'),
};

export type UsageRecordLike = UsageRecord;
