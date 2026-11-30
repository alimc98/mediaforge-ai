import type { ParameterDescriptor } from '@/lib/types';

/**
 * Verified Hormouz image-model facts, copied from each model's public page
 * at https://hormouz.net/models/<owner>/<name>. Only values stated on the
 * page appear here: a model with no entry gets no price and no controls.
 */
export interface HormouzImageSpec {
  /** Per-image USD price by quality tier when the page publishes tiers. */
  qualityPriceUsd?: Partial<Record<'low' | 'medium' | 'high' | 'xhigh' | 'max', number>>;
  /** Flat USD price per image/run when the page publishes one. */
  flatPriceUsd?: number;
  /** Documented input controls. */
  parameters: ParameterDescriptor[];
}

const QUALITY_TIERS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

const gptImageQuality: ParameterDescriptor = {
  key: 'quality',
  label: 'Quality',
  type: 'enum',
  values: [...QUALITY_TIERS],
  default: 'high',
  group: 'standard',
  scope: 'image',
};

export const HORMOUZ_IMAGE_SPECS: Readonly<Record<string, HormouzImageSpec>> = Object.freeze({
  'openai/gpt-image-2.6-flare': {
    qualityPriceUsd: { low: 0.0289, medium: 0.051, high: 0.0618, xhigh: 0.1098, max: 0.2470 },
    parameters: [
      gptImageQuality,
      {
        key: 'complexity',
        label: 'Planning complexity',
        type: 'enum',
        values: ['low', 'medium', 'high'],
        default: 'high',
        group: 'provider',
        scope: 'image',
      },
      {
        key: 'output_format',
        label: 'Output format',
        type: 'enum',
        values: ['png', 'jpeg', 'webp', 'gif'],
        default: 'png',
        group: 'provider',
        scope: 'image',
      },
    ],
  },
  'openai/gpt-image-2': {
    qualityPriceUsd: { low: 0.012, medium: 0.047, high: 0.128 },
    parameters: [gptImageQuality],
  },
  'black-forest-labs/flux-pro': {
    flatPriceUsd: 0.055,
    parameters: [
      {
        key: 'aspect_ratio',
        label: 'Aspect ratio',
        type: 'enum',
        values: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '9:21'],
        default: '1:1',
        group: 'standard',
        scope: 'image',
      },
      {
        key: 'steps',
        label: 'Steps',
        type: 'range',
        min: 1,
        max: 50,
        step: 1,
        default: 25,
        group: 'provider',
        scope: 'image',
      },
      {
        key: 'guidance',
        label: 'Guidance',
        type: 'range',
        min: 1,
        max: 10,
        step: 1,
        default: 3,
        group: 'provider',
        scope: 'image',
      },
    ],
  },
  'google/nano-banana-pro': {
    flatPriceUsd: 0.15,
    parameters: [],
  },
});

export function hormouzImageSpec(modelId: string): HormouzImageSpec | undefined {
  return HORMOUZ_IMAGE_SPECS[modelId];
}
