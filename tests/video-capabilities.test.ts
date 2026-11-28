import { describe, expect, it } from 'vitest';
import { parseVideoModelCapabilities, isVariantId } from '@/lib/openrouter/capabilities';
import { estimateVideoCost, estimateImageCost } from '@/lib/pricing';
import type { OpenRouterVideoModel } from '@/lib/types';

const wanLike: OpenRouterVideoModel = {
  id: 'alibaba/wan-3.0',
  name: 'Wan 3.0',
  description: 'Video generation model for text-to-video, image-to-video, and reference-guided generation.',
  supported_resolutions: ['480p', '720p', '1080p'],
  supported_aspect_ratios: ['16:9', '4:3', '1:1', '3:4', '9:16'],
  supported_sizes: null,
  supported_durations: [2, 3, 4, 5, 6, 7, 8, 9, 10],
  supported_frame_images: ['first_frame'],
  generate_audio: true,
  seed: true,
  pricing_skus: {
    duration_seconds_480p: '0.05',
    duration_seconds_720p: '0.1',
    duration_seconds_1080p: '0.2',
  },
  allowed_passthrough_parameters: [],
};

const avatarLike: OpenRouterVideoModel = {
  id: 'heygen/avatar-iv',
  name: 'Avatar IV',
  description: 'Image-to-video model that animates a photo into a talking-head video.',
  supported_resolutions: ['720p', '1080p'],
  supported_aspect_ratios: ['16:9', '9:16', '1:1'],
  supported_sizes: null,
  supported_durations: null,
  supported_frame_images: null,
  generate_audio: false,
  seed: false,
  pricing_skus: { duration_seconds: '0.05' },
  allowed_passthrough_parameters: ['voice_id'],
};

describe('parseVideoModelCapabilities', () => {
  it('maps structured metadata directly', () => {
    const caps = parseVideoModelCapabilities(wanLike);
    expect(caps.supportsVideoGeneration).toBe(true);
    expect(caps.supportsImageGeneration).toBe(false);
    expect(caps.supportedResolutions).toEqual(['480p', '720p', '1080p']);
    expect(caps.supportedDurations).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(caps.supportedAspectRatios).toContain('16:9');
    expect(caps.supportsFirstFrame).toBe(true);
    expect(caps.supportsLastFrame).toBe(false);
    expect(caps.supportsAudio).toBe(true);
    expect(caps.supportsSeed).toBe(true);
    expect(caps.supportedGenerationTypes).toContain('text-to-video');
    expect(caps.supportedGenerationTypes).toContain('image-to-video');
    expect(caps.pricingSkus?.duration_seconds_720p).toBe(0.1);
  });

  it('detects image-to-video-only models without frame fields', () => {
    const caps = parseVideoModelCapabilities(avatarLike);
    expect(caps.supportedGenerationTypes).toEqual(['image-to-video']);
    expect(caps.supportsFirstFrame).toBe(true); // inherent image input
    expect(caps.supportsAudio).toBe(false);
  });
});

describe('estimateVideoCost', () => {
  const caps = parseVideoModelCapabilities(wanLike);

  it('uses the exact resolution SKU', () => {
    const est = estimateVideoCost(caps, { duration: 6, resolution: '720p', audio: true });
    expect(est.basis).toBe('formula');
    expect(est.amount).toBeCloseTo(0.6, 5); // 6 × 0.1
  });

  it('uses 1080p SKU when selected', () => {
    const est = estimateVideoCost(caps, { duration: 4, resolution: '1080p' });
    expect(est.amount).toBeCloseTo(0.8, 5); // 4 × 0.2
  });

  it('defaults to lowest duration when unspecified', () => {
    const est = estimateVideoCost(caps, { resolution: '480p' });
    expect(est.amount).toBeCloseTo(0.1, 5); // 2 × 0.05
  });

  it('flat per-second SKU (avatar)', () => {
    const caps2 = parseVideoModelCapabilities(avatarLike);
    const est = estimateVideoCost(caps2, { duration: 10 });
    expect(est.amount).toBeCloseTo(0.5, 5);
  });
});

describe('estimateImageCost', () => {
  it('estimates from per-output-token pricing', () => {
    const caps = parseVideoModelCapabilities(wanLike); // has no image pricing
    const imageCaps = {
      ...caps,
      isVideoModel: false,
      pricing: { imageOutputPerToken: 0.00003 },
    };
    const est = estimateImageCost(imageCaps as never, { n: 1 });
    expect(est.basis).toBe('estimate');
    const tokens = Math.round((1024 * 1024) / 812);
    expect(est.amount).toBeCloseTo(0.00003 * tokens, 6);
  });

  it('returns unavailable when no pricing published', () => {
    const caps = { isVideoModel: false, pricing: {}, pricingSkus: undefined } as never;
    const est = estimateImageCost(caps, {});
    expect(est.basis).toBe('unavailable');
    expect(est.amount).toBeUndefined();
  });
});

describe('isVariantId', () => {
  it('detects variant slugs', () => {
    expect(isVariantId('openai/gpt-5:free')).toBe(true);
    expect(isVariantId('deepseek/v4:batch')).toBe(true);
    expect(isVariantId('openai/gpt-5')).toBe(false);
    expect(isVariantId('openai/gpt-4o-mini')).toBe(false); // dash, not variant
  });
});
