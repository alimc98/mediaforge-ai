/**
 * Normalization layer between OpenRouter's REAL video API contract and
 * MediaForge's internal shapes. Everything the outside world says about the
 * shape of POST /api/v1/videos and GET /api/v1/videos/{jobId} responses is
 * centralized here, sourced from the official OpenAPI spec
 * (https://openrouter.ai/openapi.yaml):
 *
 *   POST /videos  (202) →
 *     { id, polling_url, status, generation_id? }
 *     status ∈ pending | in_progress | completed | failed | cancelled | expired
 *
 *   GET /videos/{jobId} (200) →
 *     { id, polling_url, status, generation_id?, unsigned_urls?: string[],
 *       usage?: { cost?: number | null, is_byok?: boolean }, error?: string }
 *
 * The completed video content is delivered via `unsigned_urls[]` (array of
 * provider URLs). A convenience download also exists at
 * GET /videos/{jobId}/content?index=0 which streams raw video bytes.
 */

export interface OpenRouterVideoCreateResponse {
  id?: string;
  job_id?: string;
  polling_url?: string;
  generation_id?: string;
  status?: string;
  // Defensive extras (older/alternative shapes) — parsed if present.
  output?: { url?: string } | string;
  video?: { url?: string };
  unsigned_urls?: string[];
  error?: unknown;
  usage?: { cost?: number | null; is_byok?: boolean };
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
  cost?: number;
}

const TERMINAL_FAILED = new Set(['failed', 'error', 'canceled', 'cancelled', 'expired']);

function extractVideoUrls(data: OpenRouterVideoCreateResponse): string[] {
  const urls: string[] = [];
  // 1. Real contract: unsigned_urls array
  const unsigned = data.unsigned_urls;
  if (Array.isArray(unsigned)) {
    for (const u of unsigned) {
      if (typeof u === 'string' && u.length > 0) urls.push(u);
    }
  }
  // 2. Defensive fallbacks for alternative shapes
  if (urls.length === 0) {
    if (typeof data.output === 'string') urls.push(data.output);
    else if (data.output && typeof data.output === 'object' && typeof data.output.url === 'string') {
      urls.push(data.output.url);
    } else if (data.video && typeof data.video === 'object' && typeof data.video.url === 'string') {
      urls.push(data.video.url);
    }
  }
  return urls;
}

function extractError(data: OpenRouterVideoCreateResponse): string | undefined {
  if (typeof data.error === 'string') return data.error;
  if (data.error && typeof data.error === 'object') {
    const e = data.error as { message?: unknown };
    if (typeof e.message === 'string') return e.message;
  }
  return undefined;
}

// ── Content download strategy ────────────────────────────────────────────────
// `unsigned_urls[]` entries are NOT guaranteed to be pre-signed: BytePlus/
// ByteDance storage returns 401 on a bare fetch. Callers should try the URL
// first, and fall back to OpenRouter's authenticated content endpoint
// (GET /videos/{jobId}/content?index=N) on 401/403.

/** Whether a video source is a fetchable http(s) URL (vs. a data URL). */
export function isHttpUrl(url: string | undefined | null): url is string {
  return typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'));
}

/**
 * Heuristic: does this URL likely require an Authorization header?
 * URLs carrying pre-signed query parameters (X-Amz-Signature, sig, token…)
 * are safe to fetch bare; everything else is treated as auth-required.
 */
export function isAuthRequiredUrl(url: string): boolean {
  if (!isHttpUrl(url)) return false;
  let query = '';
  try {
    query = new URL(url).search.toLowerCase();
  } catch {
    return true; // unparseable → treat as auth-required (fallback path is safe)
  }
  const signedMarkers = ['signature', 'sig=', 'token=', 'x-amz-', 'expires=', 'sign=', 'auth_key='];
  return !signedMarkers.some((m) => query.includes(m));
}

/** OpenRouter authenticated content-stream path for a given output index. */
export function nextContentUrl(providerJobId: string, index = 0): string {
  return `/videos/${encodeURIComponent(providerJobId)}/content?index=${index}`;
}

/** Map the 202 response of POST /api/v1/videos to our job handle. */
export function mapCreateResponse(data: OpenRouterVideoCreateResponse): VideoJobHandle {
  const jobId = data.id ?? data.job_id;
  if (!jobId) {
    throw new Error('Video job created but no job id returned');
  }
  const status = (data.status ?? '').toLowerCase();
  return {
    jobId,
    status: status === 'in_progress' || status === 'processing' ? 'processing' : 'queued',
  };
}

/** Map the 200 response of GET /api/v1/videos/{jobId} to our status shape. */
export function mapPollResponse(data: OpenRouterVideoCreateResponse): VideoJobStatus {
  const raw = (data.status ?? '').toLowerCase();

  let status: VideoJobStatus['status'];
  if (['completed', 'succeeded', 'done'].includes(raw)) status = 'completed';
  else if (TERMINAL_FAILED.has(raw)) status = raw === 'expired' ? 'expired' : raw === 'cancelled' || raw === 'canceled' ? 'cancelled' : 'failed';
  else if (['pending', 'queued', 'submitted'].includes(raw)) status = 'queued';
  else status = 'processing'; // 'in_progress' + unknown → keep polling

  const videoUrls = extractVideoUrls(data);
  const result: VideoJobStatus = {
    status,
    // The real API publishes no progress field; leave undefined so the UI
    // shows an indeterminate progress state rather than a fake %.
    videoUrl: videoUrls[0],
    videoUrls,
    error: extractError(data),
  };
  if (typeof data.usage?.cost === 'number') result.cost = data.usage.cost;
  return result;
}
