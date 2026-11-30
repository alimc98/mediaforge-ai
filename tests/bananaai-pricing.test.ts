import { describe, expect, it } from 'vitest';
import { BANANAAI_PROVIDER } from '@/lib/providers/registry';
import { BananaAiAdapter } from '@/lib/providers/bananaai-adapter';
import {
  BANANAAI_TOMAN_PER_CREDIT,
  bananaAiVideoPerSecondToman,
  estimateImageCost,
  estimateVideoCost,
} from '@/lib/pricing';
import type { ModelCapabilities } from '@/lib/types';

async function capsFor(id: string): Promise<ModelCapabilities> {
  const adapter = new BananaAiAdapter('bn-key', BANANAAI_PROVIDER, async () => new Response());
  const catalog = await adapter.loadCatalog();
  const caps = catalog.capabilities.find((c) => c.id === id);
  if (!caps) throw new Error(`missing ${id}`);
  return caps;
}

describe('BananaAI Toman pricing', () => {
  it('uses the plan-free rate of 1000 Toman per credit', () => {
    expect(BANANAAI_TOMAN_PER_CREDIT).toBe(1000);
  });

  it('prices a per-resolution image in Toman from its documented credits', async () => {
    const caps = await capsFor('nano-banana-2');
    const est = estimateImageCost(caps, { resolution: '2K', n: 1 });

    expect(est.currency).toBe('IRT');
    expect(est.basis).toBe('formula');
    expect(est.amount).toBe(20.1 * BANANAAI_TOMAN_PER_CREDIT);
  });

  it('prices a flat-rate image from its documented credits', async () => {
    const caps = await capsFor('nano-lite');
    const est = estimateImageCost(caps, { n: 1 });

    expect(est.currency).toBe('IRT');
    expect(est.amount).toBeCloseTo(6.7 * BANANAAI_TOMAN_PER_CREDIT, 6);
  });

  it('prices a per-second video from the selected resolution and duration', async () => {
    const caps = await capsFor('wan-3');
    const est = estimateVideoCost(caps, { duration: 5, resolution: '1080p' });

    expect(est.currency).toBe('IRT');
    expect(est.amount).toBeCloseTo(5 * 43.9 * BANANAAI_TOMAN_PER_CREDIT, 6);
  });

  it('prices Veo 3.1 as a flat per-video amount keyed by duration and resolution', async () => {
    const caps = await capsFor('veo-3.1');
    const est = estimateVideoCost(caps, { duration: 8, resolution: '1080p' });

    expect(est.amount).toBe(427 * BANANAAI_TOMAN_PER_CREDIT);
    expect(est.derivation).toContain('1 video, 8s');
  });

  it('returns the cheapest Toman per-second rate for a video card', async () => {
    const caps = await capsFor('grok-imagine-video');

    expect(bananaAiVideoPerSecondToman(caps)).toBeCloseTo(3.5 * BANANAAI_TOMAN_PER_CREDIT, 6);
  });

  it('does not produce a Toman card rate for Veo, which is priced per video', async () => {
    const caps = await capsFor('veo-3.1');

    expect(bananaAiVideoPerSecondToman(caps)).toBeUndefined();
  });

  it('leaves non-BananaAI estimates in USD', async () => {
    const caps: ModelCapabilities = {
      ...(await capsFor('nano-banana-2')),
      provider: 'openrouter',
      pricingScheme: undefined,
      pricing: { perRequest: 0.02 },
    };
    const est = estimateImageCost(caps, { n: 1 });

    expect(est.currency).toBeUndefined();
    expect(est.amount).toBe(0.02);
  });
});
