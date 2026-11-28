import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

/**
 * Image-to-video payload contract tests.
 *
 * The REAL OpenRouter video contract (openapi.yaml) has NO
 * `first_frame_image` / `last_frame_image` / `reference_images` fields —
 * images travel in:
 *   • frame_images:     [{ type: 'image_url', image_url: { url }, frame_type: 'first_frame' | 'last_frame' }]
 *   • input_references: [{ type: 'image_url', image_url: { url } }]
 *
 * The old client sent `first_frame_image` / `last_frame_image` /
 * `reference_images` — fields the API silently ignores, so image-to-video
 * requests were billed as (and behaved like) plain text-to-video.
 *
 * These tests pin the wire format by stubbing fetch and inspecting the
 * exact JSON body POSTed to /api/v1/videos.
 */

const fetchMock = vi.fn();

vi.mock('@/lib/server/credentials', () => ({
  credentialStore: { getApiKey: () => 'sk-or-test', markValidated: () => ({}) },
}));

import { OpenRouterClient } from '@/lib/openrouter/client';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Capture the JSON body of the POST /videos call. */
async function postedVideoBody(): Promise<Record<string, unknown>> {
  fetchMock.mockResolvedValueOnce(
    jsonResponse({ id: 'job-1', polling_url: '/api/v1/videos/job-1', status: 'pending' }, 202),
  );
  const client = new OpenRouterClient('sk-or-test');
  await client.createVideoJob(REQ);
  const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/videos'));
  expect(call).toBeDefined();
  return JSON.parse(call![1]!.body as string);
}

let REQ: Parameters<OpenRouterClient['createVideoJob']>[0];

describe('image-to-video wire format (POST /api/v1/videos)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    REQ = {
      model: 'bytedance/seedance-2.0-mini',
      prompt: 'animate this scene',
    };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('firstFrame → frame_images[].frame_type = first_frame', async () => {
    REQ.firstFrame = { url: 'data:image/png;base64,AAA' };
    const body = await postedVideoBody();
    expect(body.first_frame_image).toBeUndefined(); // legacy field gone
    expect(body.frame_images).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' }, frame_type: 'first_frame' },
    ]);
  });

  it('lastFrame → frame_images[].frame_type = last_frame', async () => {
    REQ.lastFrame = { url: 'data:image/png;base64,BBB' };
    const body = await postedVideoBody();
    expect(body.frame_images).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/png;base64,BBB' }, frame_type: 'last_frame' },
    ]);
  });

  it('firstFrame + lastFrame → two entries in canonical order', async () => {
    REQ.firstFrame = { url: 'data:image/png;base64,AAA' };
    REQ.lastFrame = { url: 'data:image/png;base64,BBB' };
    const body = await postedVideoBody();
    expect(body.frame_images).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' }, frame_type: 'first_frame' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,BBB' }, frame_type: 'last_frame' },
    ]);
  });

  it('referenceImages → input_references[{type:image_url}]', async () => {
    REQ.referenceImages = [{ url: 'data:image/png;base64,C1' }, { url: 'data:image/png;base64,C2' }];
    const body = await postedVideoBody();
    expect(body.reference_images).toBeUndefined(); // legacy field gone
    expect(body.input_references).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/png;base64,C1' } },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,C2' } },
    ]);
  });

  it('plain text-to-video sends NO frame_images / input_references', async () => {
    const body = await postedVideoBody();
    expect(body.frame_images).toBeUndefined();
    expect(body.input_references).toBeUndefined();
    expect(body.prompt).toBe('animate this scene');
  });

  it('data URLs are passed through untouched (server-side upload is out of scope)', async () => {
    const bigDataUrl = 'data:image/png;base64,' + 'A'.repeat(100);
    REQ.firstFrame = { url: bigDataUrl };
    const body = await postedVideoBody();
    const frames = body.frame_images as Array<{ image_url: { url: string } }>;
    expect(frames[0]!.image_url.url).toBe(bigDataUrl);
  });
});
