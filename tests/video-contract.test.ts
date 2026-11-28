import { describe, expect, it } from 'vitest';
import { mapPollResponse, mapCreateResponse } from '@/lib/openrouter/video-contract';

/**
 * Contract tests against the REAL OpenRouter video API shape, taken from the
 * official OpenAPI spec (https://openrouter.ai/openapi.yaml, 2026-09):
 *
 * POST /api/v1/videos            → 202 { id, polling_url, status, generation_id? }
 *                                  status enum: pending | in_progress | completed | failed | cancelled | expired
 * GET  /api/v1/videos/{jobId}    → 200 { id, polling_url, status, generation_id?, unsigned_urls?: string[], usage?: { cost } }
 *
 * The old client parsed `status: 'processing'`, `output.url`, `video.url`,
 * `progress` and `error` — none of which exist in the real contract. These
 * tests pin the correct mapping.
 */

describe('mapCreateResponse (POST /videos → 202)', () => {
  it('maps the real pending response', () => {
    const handle = mapCreateResponse({
      id: 'job-abc123',
      polling_url: '/api/v1/videos/job-abc123',
      status: 'pending',
    });
    expect(handle.jobId).toBe('job-abc123');
    expect(handle.status).toBe('queued');
  });

  it('maps in_progress to processing', () => {
    const handle = mapCreateResponse({ id: 'j1', polling_url: '/api/v1/videos/j1', status: 'in_progress' });
    expect(handle.status).toBe('processing');
  });

  it('throws when the id is missing', () => {
    expect(() => mapCreateResponse({ polling_url: '/api/v1/videos/x', status: 'pending' })).toThrow();
  });
});

describe('mapPollResponse (GET /videos/{jobId} → 200)', () => {
  it('maps real terminal completed response with unsigned_urls', () => {
    const s = mapPollResponse({
      generation_id: 'gen-xyz789',
      id: 'job-abc123',
      polling_url: '/api/v1/videos/job-abc123',
      status: 'completed',
      unsigned_urls: ['https://storage.example.com/video.mp4'],
      usage: { cost: 0.5, is_byok: false },
    });
    expect(s.status).toBe('completed');
    expect(s.videoUrl).toBe('https://storage.example.com/video.mp4');
    expect(s.cost).toBe(0.5);
  });

  it('maps real pending status to queued', () => {
    const s = mapPollResponse({ id: 'j', polling_url: '/api/v1/videos/j', status: 'pending' });
    expect(s.status).toBe('queued');
    expect(s.videoUrl).toBeUndefined();
  });

  it('maps real in_progress status to processing', () => {
    const s = mapPollResponse({ id: 'j', polling_url: '/api/v1/videos/j', status: 'in_progress' });
    expect(s.status).toBe('processing');
  });

  it('maps failed with error message', () => {
    const s = mapPollResponse({ id: 'j', polling_url: '/api/v1/videos/j', status: 'failed', error: 'provider exploded' });
    expect(s.status).toBe('failed');
    expect(s.error).toBe('provider exploded');
  });

  it('accepts output.url / output string / video.url variants defensively', () => {
    expect(
      mapPollResponse({ id: 'j', polling_url: '/p', status: 'completed', output: { url: 'https://a/b.mp4' } }).videoUrl,
    ).toBe('https://a/b.mp4');
    expect(
      mapPollResponse({ id: 'j', polling_url: '/p', status: 'completed', output: 'https://a/c.mp4' }).videoUrl,
    ).toBe('https://a/c.mp4');
    expect(
      mapPollResponse({ id: 'j', polling_url: '/p', status: 'completed', video: { url: 'https://a/d.mp4' } }).videoUrl,
    ).toBe('https://a/d.mp4');
  });

  it('completed without any url yields videoUrl undefined (caller keeps waiting)', () => {
    const s = mapPollResponse({ id: 'j', polling_url: '/p', status: 'completed' });
    expect(s.status).toBe('completed');
    expect(s.videoUrl).toBeUndefined();
  });

  it('unknown status falls back to processing (never crashes the poller)', () => {
    expect(mapPollResponse({ id: 'j', polling_url: '/p', status: 'something_new' }).status).toBe('processing');
  });
});
