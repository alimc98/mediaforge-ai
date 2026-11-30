/**
 * Cost estimation.
 *
 * All figures are ESTIMATES derived from OpenRouter pricing metadata —
 * never exact billing. Basis is reported alongside the amount so the UI
 * can label confidence:
 *  - 'formula' — provider SKU × parameters (video models; near-exact)
 *  - 'estimate' — token-count heuristic (image models)
 *  - 'unavailable' — provider publishes no usable pricing
 */
import type { ModelCapabilities } from '@/lib/types';
import { hormouzImageSpec } from '@/lib/providers/hormouz-model-specs';
import { bananaAiModelSpec } from '@/lib/providers/bananaai-catalog';

/** Toman per credit without a plan, per the BananaAI pricing page. */
export const BANANAAI_TOMAN_PER_CREDIT = 1000;

function bananaAiCredits(credits: number, derivation: string): CostEstimate {
  return {
    amount: credits * BANANAAI_TOMAN_PER_CREDIT,
    basis: 'formula',
    currency: 'IRT',
    derivation: `${derivation} = ${credits} credits × ${BANANAAI_TOMAN_PER_CREDIT} T`,
  };
}

function bananaAiImageCost(modelId: string, n: number, resolution?: string): CostEstimate {
  const spec = bananaAiModelSpec(modelId);
  if (!spec) return { amount: undefined, basis: 'unavailable', derivation: 'Price not published' };
  const tiers = spec.imageTierCredits;
  const perImage = tiers ? (tiers[resolution ?? ''] ?? spec.credits) : spec.credits;
  return bananaAiCredits(perImage * n, `${n} image${n > 1 ? 's' : ''}`);
}

function bananaAiVideoCost(modelId: string, duration?: number, resolution?: string): CostEstimate {
  const spec = bananaAiModelSpec(modelId);
  if (!spec) return { amount: undefined, basis: 'unavailable', derivation: 'Price not published' };
  const res = resolution ?? '';
  if (spec.flatCreditsPerVideo) {
    const seconds = duration ?? spec.durations?.[0] ?? 0;
    const flat = spec.flatCreditsPerVideo[String(seconds)]?.[res];
    if (flat === undefined) {
      return { amount: undefined, basis: 'unavailable', derivation: 'No published price' };
    }
    return bananaAiCredits(flat, `1 video, ${seconds}s`);
  }
  const perSecond = spec.creditsByResolution?.[res] ?? spec.credits;
  const seconds = duration ?? spec.durations?.[0] ?? 5;
  return bananaAiCredits(perSecond * seconds, `${seconds}s × ${perSecond} credits/s`);
}

function hormouzImageCost(modelId: string, n: number, quality?: string): CostEstimate {
  const spec = hormouzImageSpec(modelId);
  if (!spec) return { amount: undefined, basis: 'unavailable', derivation: 'Price not published' };
  if (spec.flatPriceUsd !== undefined) {
    return {
      amount: spec.flatPriceUsd * n,
      basis: 'formula',
      derivation: `$${spec.flatPriceUsd} × ${n} image${n > 1 ? 's' : ''}`,
    };
  }
  const tier = quality && quality !== 'auto' ? quality : 'high';
  const perImage = spec.qualityPriceUsd?.[tier as keyof NonNullable<typeof spec.qualityPriceUsd>];
  if (perImage === undefined) {
    return {
      amount: undefined,
      basis: 'unavailable',
      derivation: `No published price for ${tier}`,
    };
  }
  return {
    amount: perImage * n,
    basis: 'formula',
    derivation: `$${perImage} (${tier}) × ${n} image${n > 1 ? 's' : ''}`,
  };
}

/** Approximate output-image tokens by pixel count (Gemini-style: ~1290 tokens
 *  per 1024x1024 image ⇒ ~1 token per 812 px). Adjusted per aspect ratio. */
export function estimateImageOutputTokens(resolution?: string, aspectRatio?: string): number {
  let w: number | undefined;
  let h: number | undefined;
  const resMatch = resolution?.match(/^(\d{3,4})x(\d{3,4})$/i);
  if (resMatch) {
    w = Number(resMatch[1]);
    h = Number(resMatch[2]);
  } else if (aspectRatio && aspectRatio !== 'auto') {
    const [rw, rh] = aspectRatio.split(':').map(Number);
    if (rw && rh) {
      const base = 1024;
      w = Math.round(base * Math.sqrt(rw / rh));
      h = Math.round(base * Math.sqrt(rh / rw));
    }
  }
  const pixels = (w ?? 1024) * (h ?? 1024);
  return Math.max(258, Math.round(pixels / 812));
}

export interface CostEstimate {
  amount: number | undefined;
  basis: 'formula' | 'estimate' | 'unavailable';
  /** Currency of `amount`. Absent means USD (OpenRouter, APX24, Hormouz). */
  currency?: 'USD' | 'IRT';
  /** Human-readable derivation, e.g. "1290 tokens × $0.00003" */
  derivation: string;
}

/** Estimate the cost of one image-generation request. */
export function estimateImageCost(
  caps: ModelCapabilities,
  opts: { n?: number; resolution?: string; aspectRatio?: string; quality?: string } = {},
): CostEstimate {
  const n = opts.n && opts.n > 0 ? opts.n : 1;

  if (caps.provider === 'hormouz') {
    return hormouzImageCost(caps.id, n, opts.quality);
  }
  if (caps.provider === 'bananaai') {
    return bananaAiImageCost(caps.id, n, opts.resolution);
  }

  // 1) Data-driven pricing scheme from the endpoints API (dedicated image
  //    models): cost = megapixels × rate per output image.
  const scheme = caps.pricingScheme?.find((p) => p.billable === 'output_image');
  if (scheme) {
    const { w, h } = dimsFrom(opts.resolution, opts.aspectRatio);
    const megapixels = (w * h) / 1_000_000;
    const qualityMultiplier = qualityMultiplierFor(opts.quality);
    const amount = scheme.costPerUnit * megapixels * qualityMultiplier * n;
    return {
      amount,
      basis: qualityMultiplier === 1 ? 'formula' : 'estimate',
      derivation: `${megapixels.toFixed(2)} MP × $${scheme.costPerUnit}/MP × ${n} image${n > 1 ? 's' : ''}${
        qualityMultiplier !== 1 ? ` × ${qualityMultiplier} (quality)` : ''
      }`,
    };
  }

  // 2) Per-output-token pricing (chat-completions image models).
  const perToken = caps.pricing?.imageOutputPerToken;
  if (perToken !== undefined) {
    const tokens = estimateImageOutputTokens(opts.resolution, opts.aspectRatio);
    const qualityMultiplier = qualityMultiplierFor(opts.quality);
    const amount = perToken * tokens * qualityMultiplier * n;
    return {
      amount,
      basis: 'estimate',
      derivation: `${n} × ${tokens} output tokens × $${perToken}/token${
        qualityMultiplier !== 1 ? ` × ${qualityMultiplier} (quality)` : ''
      }`,
    };
  }

  // 3) Per-request pricing.
  if (caps.pricing?.perRequest !== undefined) {
    const amount = caps.pricing.perRequest * n;
    return {
      amount,
      basis: 'formula',
      derivation: `${n} request(s) × $${caps.pricing.perRequest}`,
    };
  }

  return {
    amount: undefined,
    basis: 'unavailable',
    derivation: 'provider publishes no image pricing',
  };
}

/** Heuristic multiplier for quality settings — labeled as estimate. */
function qualityMultiplierFor(quality?: string): number {
  switch (quality) {
    case 'low':
      return 0.7;
    case 'high':
      return 1.5;
    case 'ultra':
      return 2;
    default:
      return 1; // auto/medium/undefined
  }
}

function dimsFrom(resolution?: string, aspectRatio?: string): { w: number; h: number } {
  const resMatch = resolution?.match(/^(\d{3,4})x(\d{3,4})$/i);
  if (resMatch) return { w: Number(resMatch[1]), h: Number(resMatch[2]) };
  const resLabel = resolution?.toLowerCase();
  if (resLabel === '1k') return { w: 1024, h: 1024 };
  if (resLabel === '2k') return { w: 2048, h: 2048 };
  if (resLabel === '4k') return { w: 3840, h: 2160 };
  if (resLabel === '720p') return { w: 1280, h: 720 };
  if (resLabel === '1080p') return { w: 1920, h: 1080 };
  if (aspectRatio && aspectRatio !== 'auto') {
    const [rw, rh] = aspectRatio.split(':').map(Number);
    if (rw && rh) {
      const base = 1024;
      return {
        w: Math.round(base * Math.sqrt(rw / rh)),
        h: Math.round(base * Math.sqrt(rh / rw)),
      };
    }
  }
  return { w: 1024, h: 1024 };
}

/** Nominal tokens-per-second used when a video model bills per video token
 *  instead of per second. Documented heuristic, clearly labeled as estimate. */
const VIDEO_TOKENS_PER_SECOND = 2000;

/** Estimate the cost of one video-generation request. */
export function estimateVideoCost(
  caps: ModelCapabilities,
  opts: { duration?: number; resolution?: string; audio?: boolean } = {},
): CostEstimate {
  const duration = opts.duration && opts.duration > 0 ? opts.duration : undefined;
  if (caps.provider === 'bananaai') {
    return bananaAiVideoCost(caps.id, duration, opts.resolution);
  }
  const skus = caps.pricingSkus;

  if (!skus || Object.keys(skus).length === 0) {
    return {
      amount: undefined,
      basis: 'unavailable',
      derivation: 'provider publishes no video pricing',
    };
  }

  const res = (opts.resolution ?? '').toLowerCase();
  const audio = opts.audio === true;
  const dur =
    duration ?? (caps.supportedDurations.length > 0 ? Math.min(...caps.supportedDurations) : 5);

  // Resolution bucket normalization: API uses 480p/720p/1080p/1024p/4K,
  // UI may also show pixel sizes — map common ones.
  const resKey = res.includes('4k')
    ? '4k'
    : res.includes('1080')
      ? '1080p'
      : res.includes('1024')
        ? '1024p'
        : res.includes('720')
          ? '720p'
          : res.includes('480')
            ? '480p'
            : '';

  // 1) Exact per-second SKUs — preferred: duration_seconds[_<res>][_with|without_audio][_4k]
  const candidates: string[] = [];
  if (resKey) {
    candidates.push(`duration_seconds_${resKey === '4k' ? '4k' : resKey}`);
    if (audio) candidates.push(`duration_seconds_with_audio${resKey === '4k' ? '_4k' : ''}`);
    else candidates.push(`duration_seconds_without_audio${resKey === '4k' ? '_4k' : ''}`);
  } else if (audio) {
    candidates.push('duration_seconds_with_audio');
  } else {
    candidates.push('duration_seconds_without_audio');
  }
  candidates.push('duration_seconds');

  for (const key of candidates) {
    if (skus[key] !== undefined) {
      const amount = skus[key] * dur;
      return { amount, basis: 'formula', derivation: `${dur}s × $${skus[key]}/s (${key})` };
    }
  }

  // 2) Any duration_seconds_* SKU — pick the cheapest matching tier and note it.
  const skuEntries = Object.entries(skus).filter(([k]) => k.startsWith('duration_seconds'));
  if (skuEntries.length > 0) {
    const [, rate] = skuEntries.sort((a, b) => a[1] - b[1])[0]!;
    const amount = rate * dur;
    return { amount, basis: 'estimate', derivation: `${dur}s × $${rate}/s (lowest tier)` };
  }

  // 3) Per-token billing — heuristic.
  if (skus['video_tokens'] !== undefined) {
    const tokens = dur * VIDEO_TOKENS_PER_SECOND;
    const amount = tokens * skus['video_tokens'];
    return {
      amount,
      basis: 'estimate',
      derivation: `≈${dur}s × ${VIDEO_TOKENS_PER_SECOND} tok/s × $${skus['video_tokens']}/token`,
    };
  }

  return { amount: undefined, basis: 'unavailable', derivation: 'no matching pricing SKU' };
}

/** Lowest advertised per-second rate in Toman for BananaAI video cards. */
export function bananaAiVideoPerSecondToman(caps: ModelCapabilities): number | undefined {
  if (caps.provider !== 'bananaai') return undefined;
  const spec = bananaAiModelSpec(caps.id);
  if (!spec || spec.flatCreditsPerVideo) return undefined;
  const rates = Object.values(spec.creditsByResolution ?? {}).filter(
    (v): v is number => typeof v === 'number',
  );
  if (rates.length === 0) return undefined;
  return Math.min(...rates) * BANANAAI_TOMAN_PER_CREDIT;
}

/** Lowest advertised per-second rate for display on model cards. */
export function videoPerSecondFrom(caps: ModelCapabilities): number | undefined {
  const skus = caps.pricingSkus;
  if (!skus) return undefined;
  const rates = Object.entries(skus)
    .filter(([k]) => k.startsWith('duration_seconds'))
    .map(([, v]) => v);
  if (rates.length === 0) return undefined;
  return Math.min(...rates);
}
