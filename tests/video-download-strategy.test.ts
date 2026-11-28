import { describe, expect, it } from 'vitest';
import { isHttpUrl, isAuthRequiredUrl, nextContentUrl } from '@/lib/openrouter/video-contract';

/**
 * The provider URLs inside `unsigned_urls[]` may or may not require an
 * Authorization header depending on the upstream provider (BytePlus/ByteDance
 * storage returns 401 on a bare fetch; other providers hand out fully
 * pre-signed links). MediaForge must therefore:
 *   1. try the direct URL (fast path, no extra OpenRouter round-trip),
 *   2. on a 401/403 fall back to OpenRouter's authenticated
 *      GET /api/v1/videos/{jobId}/content?index=N stream,
 *   3. and on that failing too, surface a clear error instead of retrying
 *      the same failing download forever.
 */
describe('video content URL strategy', () => {
  it('isHttpUrl accepts only http(s)', () => {
    expect(isHttpUrl('https://cdn.example.com/a.mp4')).toBe(true);
    expect(isHttpUrl('http://cdn.example.com/a.mp4')).toBe(true);
    expect(isHttpUrl('data:image/svg+xml;base64,xxx')).toBe(false);
    expect(isHttpUrl(undefined)).toBe(false);
    expect(isHttpUrl('')).toBe(false);
  });

  it('bare provider hosts are auth-required; signed-looking urls are not', () => {
    expect(isAuthRequiredUrl('https://v-jitsu-mercury.byteplusapi.com/x.mp4')).toBe(true);
    expect(isAuthRequiredUrl('https://storage.example.com/video.mp4')).toBe(true);
    // Pre-signed query params → safe to fetch directly
    expect(isAuthRequiredUrl('https://cdn.example.com/a.mp4?X-Amz-Signature=abc&Expires=1')).toBe(false);
    expect(isAuthRequiredUrl('https://cdn.example.com/a.mp4?sig=abc&token=xyz')).toBe(false);
  });

  it('nextContentUrl builds the authenticated stream endpoint per index', () => {
    expect(nextContentUrl('job-abc123', 0)).toBe('/videos/job-abc123/content?index=0');
    expect(nextContentUrl('job-abc123', 1)).toBe('/videos/job-abc123/content?index=1');
    expect(nextContentUrl('a/b?c', 2)).toBe('/videos/a%2Fb%3Fc/content?index=2');
  });
});
