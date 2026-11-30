import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

/**
 * End-to-end style test of the video poll flow (service-level) against the
 * REAL OpenRouter contract, mocking only the HTTP boundary with fetch stubs.
 *
 * Regression: the old client read `output.url` from the poll response, but the
 * real API returns `unsigned_urls[]` — so completed jobs never produced a
 * videoUrl and pollVideoJob silently returned the job in 'processing' forever
 * while OpenRouter kept the money. These tests pin the fixed behavior:
 *   1. pending → queued (no download)
 *   2. completed + unsigned_urls → downloads and finalizes
 *   3. completed + NO urls → falls back to /videos/{id}/content
 */

const fetchMock = vi.fn();

vi.mock('@/lib/server/db', async () => {
  const { DEFAULT_SETTINGS } = await import('@/lib/types');
  // Minimal in-memory repo layer mirroring the real factory API.
  const mk = () => {
    const rows = new Map<string, Record<string, unknown>>();
    let seq = 0;
    return {
      create: (data: Record<string, unknown>) => {
        const id = `row-${++seq}`;
        rows.set(id, { ...data, id });
        return rows.get(id);
      },
      get: (id: string) => rows.get(id),
      update: (id: string, patch: Record<string, unknown>) => {
        const row = rows.get(id);
        if (!row) return undefined;
        Object.assign(row, patch);
        return row;
      },
      delete: (id: string) => rows.delete(id),
      list: () => Array.from(rows.values()),
      add: (..._a: unknown[]) => ({}),
    };
  };
  return {
    jobRepo: mk(),
    generationRepo: mk(),
    mediaRepo: mk(),
    modelsCacheRepo: cacheRepo(),
    imagesModelsCacheRepo: cacheRepo(),
    endpointsCacheRepo: cacheRepo(),
    modelsSyncRepo: mk(),
    videoModelsCacheRepo: cacheRepo(),
    providerModelCacheRepo: { get: () => null, set: vi.fn(), clear: vi.fn() },
    providerSyncRepo: { get: () => null, set: vi.fn() },
    providerEndpointsCacheRepo: { get: () => null, set: vi.fn() },
    usageRepo: { add: vi.fn() },
    promptHistoryRepo: { add: () => ({}) },
    settingsRepo: {
      get: () => ({
        ...DEFAULT_SETTINGS,
        activeProviderId: 'openrouter',
        providerPreferences: {},
        assistantModel: 'x',
        pollingIntervalMs: 1000,
      }),
      update: () => ({}),
    },
  };
  // eslint-disable-next-line no-inner-declarations
  function cacheRepo() {
    let cached: unknown = null;
    return {
      get: () => cached,
      set: (v: unknown) => {
        cached = v;
        return v;
      },
      clear: () => {
        cached = null;
      },
    };
  }
});

vi.mock('@/lib/server/media-storage', () => ({
  mediaStorage: {
    saveVideo: vi.fn(async (buf: Buffer) => ({
      filePath: `C:/fake/${Date.now()}.mp4`,
      size: buf.length,
    })),
    saveImage: vi.fn(),
  },
}));

vi.mock('@/lib/server/credentials', () => ({
  credentialStore: {
    getApiKey: (_providerId: string) => 'sk-or-test',
    getState: (_providerId: string) => ({ status: 'configured' }),
    markValidated: (_providerId: string) => ({}),
  },
}));

import { pollVideoJob, createVideoJob } from '@/lib/server/service';

const PENDING_BODY = {
  id: 'job-abc123',
  polling_url: '/api/v1/videos/job-abc123',
  status: 'pending',
};

/** Minimal valid /videos/models entry so capabilities parsing succeeds. */
const MOCK_VIDEO_MODEL = {
  id: 'bytedance/seedance-2.0-mini',
  name: 'Seedance 2.0 Mini',
  description: 'Test video model.',
  supported_resolutions: ['720p'],
  supported_aspect_ratios: ['16:9'],
  supported_sizes: null,
  supported_durations: [4, 6, 8],
  supported_frame_images: ['first_frame'],
  generate_audio: true,
  seed: true,
  pricing_skus: { duration_seconds_720p: '0.10' },
  allowed_passthrough_parameters: [],
};

const COMPLETED_BODY = {
  generation_id: 'gen-xyz789',
  id: 'job-abc123',
  polling_url: '/api/v1/videos/job-abc123',
  status: 'completed',
  unsigned_urls: ['https://storage.example.com/video.mp4'],
  usage: { cost: 0.5, is_byok: false },
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('video poll flow against the real OpenRouter contract', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('createVideoJob reads the 202 id and queued status', async () => {
    // getCapabilities → /models + /videos/models + /images/models; then POST /videos
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ data: [] }, 200)) // /models
      .mockResolvedValueOnce(jsonResponse({ data: [MOCK_VIDEO_MODEL] }, 200)) // /videos/models
      .mockResolvedValueOnce(jsonResponse({ data: [] }, 200)) // /images/models
      .mockResolvedValueOnce(jsonResponse(PENDING_BODY, 202)); // POST /videos

    const job = await createVideoJob({
      model: MOCK_VIDEO_MODEL.id,
      prompt: 'a cat',
      duration: 4,
      resolution: '720p',
      aspectRatio: '16:9',
    } as never);

    expect(job.providerJobId).toBe('job-abc123');
    expect(job.status).toBe('queued');
    const postCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/videos'));
    expect(postCall).toBeDefined();
  });

  it('pending poll → queued, no download attempt', async () => {
    fetchMock.mockResolvedValue(jsonResponse(PENDING_BODY, 200));

    const job = await createMockJob();

    fetchMock.mockClear();
    fetchMock.mockResolvedValue(jsonResponse(PENDING_BODY, 200));
    const polled = await pollVideoJob(job.id);
    expect(polled.status).toBe('queued');
    // No content download for a non-terminal job
    expect(fetchMock.mock.calls.every((c) => !String(c[0]).includes('/content'))).toBe(true);
  });

  it('completed + pre-signed unsigned_url → downloads the video directly', async () => {
    const job = await createMockJob();

    fetchMock.mockClear();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          {
            ...COMPLETED_BODY,
            unsigned_urls: ['https://storage.example.com/video.mp4?X-Amz-Signature=abc'],
          },
          200,
        ),
      ) // poll status
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })); // video download

    const polled = await pollVideoJob(job.id);
    expect(polled.status).toBe('completed');
    const dl = fetchMock.mock.calls.find((c) =>
      String(c[0]).startsWith('https://storage.example.com/'),
    );
    expect(dl).toBeDefined();
  });

  it('completed + unsigned (non-signed) URL → skips bare fetch, uses /content endpoint', async () => {
    const job = await createMockJob();

    fetchMock.mockClear();
    fetchMock
      .mockResolvedValueOnce(jsonResponse(COMPLETED_BODY, 200)) // poll status (plain storage URL)
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })); // content stream

    const polled = await pollVideoJob(job.id);
    expect(polled.status).toBe('completed');
    // No bare attempt against the storage host
    expect(
      fetchMock.mock.calls.every((c) => !String(c[0]).startsWith('https://storage.example.com/')),
    ).toBe(true);
    const contentCall = fetchMock.mock.calls.find((c) =>
      String(c[0]).includes('/videos/job-abc123/content'),
    );
    expect(contentCall).toBeDefined();
  });

  it('completed WITHOUT urls → falls back to /videos/{id}/content', async () => {
    const job = await createMockJob();

    fetchMock.mockClear();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          { id: 'job-abc123', polling_url: '/p', status: 'completed', usage: { cost: 0.5 } },
          200,
        ),
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([9, 9, 9]), { status: 200 })); // content stream

    const polled = await pollVideoJob(job.id);
    expect(polled.status).toBe('completed');
    const contentCall = fetchMock.mock.calls.find((c) =>
      String(c[0]).includes('/videos/job-abc123/content'),
    );
    expect(contentCall).toBeDefined();
    expect(String(contentCall![0])).toContain('index=0');
  });

  it('failed status marks the job failed with the provider error', async () => {
    const job = await createMockJob();

    fetchMock.mockClear();
    fetchMock.mockResolvedValue(
      jsonResponse(
        { id: 'job-abc123', polling_url: '/p', status: 'failed', error: 'provider exploded' },
        200,
      ),
    );

    const polled = await pollVideoJob(job.id);
    expect(polled.status).toBe('failed');
    expect(polled.error?.message).toContain('provider exploded');
  });
});

/** Seed the repo via the real createVideoJob path with a mocked catalog. */
async function createMockJob() {
  fetchMock
    .mockResolvedValueOnce(jsonResponse({ data: [] }, 200)) // /models
    .mockResolvedValueOnce(jsonResponse({ data: [MOCK_VIDEO_MODEL] }, 200)) // /videos/models
    .mockResolvedValueOnce(jsonResponse({ data: [] }, 200)) // /images/models
    .mockResolvedValueOnce(jsonResponse(PENDING_BODY, 202)); // POST /videos
  return createVideoJob({ model: MOCK_VIDEO_MODEL.id, prompt: 'a cat' } as never);
}
