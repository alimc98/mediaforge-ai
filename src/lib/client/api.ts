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

export class ClientApiError extends Error {
  readonly code: string;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly status: number;

  constructor(status: number, body: { error?: { code: string; message: string; userMessage: string; retryable: boolean } }) {
    super(body.error?.message ?? `Request failed (${status})`);
    this.name = 'ClientApiError';
    this.status = status;
    this.code = body.error?.code ?? 'unknown';
    this.userMessage = body.error?.userMessage ?? 'Something went wrong. Please try again.';
    this.retryable = body.error?.retryable ?? false;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  });
  if (!res.ok) {
    let body: { error?: { code: string; message: string; userMessage: string; retryable: boolean } } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      // non-JSON error
    }
    throw new ClientApiError(res.status, body);
  }
  return (await res.json()) as T;
}

export const api = {
  // ── Models ──────────────────────────────────────────────────────────────
  getModels: (refresh = false) =>
    request<{
      mockMode: boolean;
      fetchedAt: string;
      lastSync: { syncedAt: string; imageCount: number; videoCount: number; chatCount: number; durationMs: number; trigger: string } | null;
      count: number;
      capabilities: ModelCapabilities[];
    }>(`/api/models${refresh ? '?refresh=1' : ''}`),

  syncModels: () =>
    request<{
      sync: { syncedAt: string; imageCount: number; videoCount: number; chatCount: number; durationMs: number; trigger: string };
    }>('/api/models/sync', { method: 'POST' }),

  getAppVersion: () =>
    request<AppVersionInfo>('/api/app-version'),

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
  deleteGeneration: (id: string) => request<{ ok: boolean }>(`/api/history?id=${id}`, { method: 'DELETE' }),
  clearHistory: () => request<{ ok: boolean }>('/api/history?all=1', { method: 'DELETE' }),
  getPromptHistory: () => request<{ prompts: Array<{ id: string; prompt: string; createdAt: string }> }>(
    '/api/history?kind=prompts',
  ),

  // ── Settings ────────────────────────────────────────────────────────────
  getSettings: () => request<{ settings: AppSettings; mockMode: boolean }>('/api/settings'),
  patchSettings: (patch: Partial<AppSettings>) =>
    request<{ settings: AppSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  // ── API key ─────────────────────────────────────────────────────────────
  getApiKeyState: () => request<{ state: ApiKeyState; mockMode: boolean }>('/api/apikey'),
  setApiKey: (apiKey: string) =>
    request<{ state: ApiKeyState }>('/api/apikey', {
      method: 'POST',
      body: JSON.stringify({ apiKey }),
    }),
  validateApiKey: () => request<{ valid: boolean; label?: string }>('/api/apikey', { method: 'PUT' }),
  removeApiKey: () => request<{ state: ApiKeyState }>('/api/apikey', { method: 'DELETE' }),

  // ── Prompts ─────────────────────────────────────────────────────────────
  enhancePrompt: (body: { prompt: string; kind: 'image' | 'video'; action: string; targetLanguage?: string }) =>
    request<PromptEnhancement>('/api/prompts/enhance', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getPromptTemplates: () => request<{ prompts: PromptTemplate[] }>('/api/prompts'),
  createPromptTemplate: (body: { title: string; content: string; category: string; tags: string[] }) =>
    request<{ prompt: PromptTemplate }>('/api/prompts', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updatePromptTemplate: (id: string, body: { title: string; content: string; category: string; tags: string[] }) =>
    request<{ prompt: PromptTemplate }>(`/api/prompts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deletePromptTemplate: (id: string) => request<{ ok: boolean }>(`/api/prompts?id=${id}`, { method: 'DELETE' }),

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