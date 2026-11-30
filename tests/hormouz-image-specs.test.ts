import { describe, expect, it } from 'vitest';
import { hormouzImageSpec, HORMOUZ_IMAGE_SPECS } from '@/lib/providers/hormouz-model-specs';
import { estimateImageCost } from '@/lib/pricing';
import { makeCapability } from './helpers/provider-fixtures';
import type { ModelCapabilities } from '@/lib/types';

function hormouzCaps(id: string): ModelCapabilities {
  const base = makeCapability(id, id, 'text-to-image');
  const spec = hormouzImageSpec(id);
  return {
    ...base,
    provider: 'hormouz',
    parameters: spec?.parameters ?? [],
    supportedGenerationTypes: ['text-to-image'],
  };
}

describe('Hormouz image model specs', () => {
  it('exposes gpt-image-2.6-flare quality tiers and complexity with their verified prices', () => {
    const spec = hormouzImageSpec('openai/gpt-image-2.6-flare');
    expect(spec?.qualityPriceUsd).toEqual({
      low: 0.0289,
      medium: 0.051,
      high: 0.0618,
      xhigh: 0.1098,
      max: 0.247,
    });
    const quality = spec?.parameters.find((p) => p.key === 'quality');
    expect(quality?.values).toEqual(['auto', 'low', 'medium', 'high', 'xhigh', 'max']);
    const complexity = spec?.parameters.find((p) => p.key === 'complexity');
    expect(complexity?.values).toEqual(['low', 'medium', 'high']);
    expect(complexity?.default).toBe('high');
  });

  it('prices flare per image from its quality tier, not from the megapixel heuristic', () => {
    const caps = hormouzCaps('openai/gpt-image-2.6-flare');
    const est = estimateImageCost(caps, { n: 1, quality: 'medium' });
    expect(est.amount).toBeCloseTo(0.051, 6);
    expect(est.basis).toBe('formula');
  });

  it('prices gpt-image-2 per tier and returns nothing for an unpublished tier', () => {
    const caps = hormouzCaps('openai/gpt-image-2');
    expect(estimateImageCost(caps, { n: 1, quality: 'high' }).amount).toBeCloseTo(0.128, 6);
    expect(estimateImageCost(caps, { n: 1, quality: 'max' }).amount).toBeUndefined();
  });

  it('prices flux-pro and nano-banana-pro at their flat published per-image rate', () => {
    expect(estimateImageCost(hormouzCaps('black-forest-labs/flux-pro'), { n: 2 }).amount).toBeCloseTo(
      0.11,
      6,
    );
    expect(estimateImageCost(hormouzCaps('google/nano-banana-pro'), { n: 1 }).amount).toBeCloseTo(
      0.15,
      6,
    );
  });

  it('gives no price and no invented controls to an image model without a verified page', () => {
    const unverified = hormouzCaps('stability-ai/sdxl');
    expect(hormouzImageSpec('stability-ai/sdxl')).toBeUndefined();
    expect(estimateImageCost(unverified, { n: 1 }).amount).toBeUndefined();
    expect(unverified.parameters).toEqual([]);
  });

  it('publishes verified controls on the catalog entry so the Create page can render them', async () => {
    const { HormouzAdapter } = await import('@/lib/providers/hormouz-adapter');
    const { HORMOUZ_PROVIDER } = await import('@/lib/providers/registry');
    const adapter = new HormouzAdapter('ng-test', HORMOUZ_PROVIDER, async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200 }),
    );
    const catalog = await adapter.loadCatalog();
    const flare = catalog.capabilities.find((c) => c.id === 'openai/gpt-image-2.6-flare');
    expect(flare?.parameters.map((p) => p.key)).toEqual(['quality', 'complexity', 'output_format']);
    const flux = catalog.capabilities.find((c) => c.id === 'black-forest-labs/flux-pro');
    expect(flux?.parameters.map((p) => p.key)).toEqual(['aspect_ratio', 'steps', 'guidance']);
    const unverified = catalog.capabilities.find((c) => c.id === 'stability-ai/sdxl');
    expect(unverified?.parameters).toEqual([]);
  });

  it('sends the chosen complexity and output_format to Hormouz as flat prediction input', async () => {
    const { buildDedicatedImageRequest } = await import('@/lib/server/request-builder');
    const caps = hormouzCaps('openai/gpt-image-2.6-flare');
    const built = buildDedicatedImageRequest(caps, {
      model: caps.id,
      prompt: 'a lighthouse',
      quality: 'low',
      providerOptions: { complexity: 'low', output_format: 'webp' },
    } as never);
    expect(built.body.quality).toBe('low');
    expect(built.body.output_format).toBe('webp');
    expect(built.body.provider).toBeUndefined();
  });

  it('keeps only verified model ids in the spec table', () => {
    expect(Object.keys(HORMOUZ_IMAGE_SPECS).sort()).toEqual([
      'black-forest-labs/flux-pro',
      'google/nano-banana-pro',
      'openai/gpt-image-2',
      'openai/gpt-image-2.6-flare',
    ]);
  });
});
