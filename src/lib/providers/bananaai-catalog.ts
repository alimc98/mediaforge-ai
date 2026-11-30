import type { ParameterDescriptor } from '@/lib/types';

export interface BananaAiModelSpec {
  id: string;
  name: string;
  type: 'image' | 'video';
  /** Cheapest documented credit price (image: per image; video: per second). */
  credits: number;
  /** Image models: documented credits per image for each resolution tier. */
  imageTierCredits?: Partial<Record<string, number>>;
  /** Video models: documented credits per second for each resolution. */
  creditsByResolution?: Partial<Record<string, number>>;
  /** Video models with a flat price per video, keyed by duration then resolution. */
  flatCreditsPerVideo?: Record<string, Partial<Record<string, number>>>;
  durations?: readonly number[];
  resolutions?: readonly string[];
  aspectRatios?: readonly string[];
  parameters?: ParameterDescriptor[];
}

const IMAGE_SIZES = ['1:1', '4:5', '9:16', '3:4', '16:9', '4:3'] as const;
const VIDEO_ASPECTS = ['16:9', '9:16', '1:1', 'auto'] as const;

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

function imageControlParams(
  resolutions: readonly string[],
  sizes: readonly string[] = IMAGE_SIZES,
): ParameterDescriptor[] {
  return [
    {
      key: 'resolution',
      label: 'Resolution',
      type: 'enum',
      values: [...resolutions],
      default: resolutions[0],
      group: 'standard',
      scope: 'image',
    },
    {
      key: 'aspect_ratio',
      label: 'Aspect ratio',
      type: 'enum',
      values: [...sizes],
      default: '9:16',
      group: 'standard',
      scope: 'image',
    },
  ];
}

function tieredImageModel(
  id: string,
  name: string,
  tiers: Record<string, number>,
): BananaAiModelSpec {
  const resolutions = Object.keys(tiers);
  return {
    id,
    name,
    type: 'image',
    credits: Math.min(...Object.values(tiers)),
    imageTierCredits: tiers,
    resolutions,
    aspectRatios: IMAGE_SIZES,
    parameters: imageControlParams(resolutions),
  };
}

function flatImageModel(id: string, name: string, credits: number): BananaAiModelSpec {
  return {
    id,
    name,
    type: 'image',
    credits,
    aspectRatios: IMAGE_SIZES,
    parameters: [
      {
        key: 'aspect_ratio',
        label: 'Aspect ratio',
        type: 'enum',
        values: [...IMAGE_SIZES],
        default: '9:16',
        group: 'standard',
        scope: 'image',
      },
    ],
  };
}

// Image prices in credits per output image, from https://api.bananaai.ir/md/pricing.md.
export const BANANAAI_IMAGE_MODELS: readonly BananaAiModelSpec[] = Object.freeze([
  tieredImageModel('nano-banana-2', 'Nano Banana 2', { '1K': 13.4, '2K': 20.1, '4K': 30.1 }),
  tieredImageModel('nano-banana-2-1', 'Nano Banana 2.1', { '1K': 6.7, '2K': 10.1, '4K': 15.1 }),
  tieredImageModel('nano-pro', 'Nano Banana Pro', { '1K': 30.1, '2K': 30.1, '4K': 40.1 }),
  flatImageModel('nano-lite', 'Nano Banana Lite', 6.7),
  flatImageModel('grok-speed', 'Grok Imagine', 6.7),
  flatImageModel('grok-quality', 'Grok Imagine Pro', 8.4),
  tieredImageModel('gpt-image-2-5-flare', 'GPT Image 2.5 Flare', {
    '1K': 10.1,
    '2K': 16.7,
    '4K': 26.7,
  }),
  tieredImageModel('gpt-image-2-5-sunburst', 'GPT Image 2.5 Sunburst', {
    '1K': 10.1,
    '2K': 16.7,
    '4K': 26.7,
  }),
  tieredImageModel('seedream-5-pro', 'Seedream 5 Pro', { '1K': 11.7, '2K': 23.4 }),
  tieredImageModel('flux-3-image', 'FLUX 3 Image', {
    '768': 11.2,
    '1K': 13.4,
    '1.5K': 20.1,
    '2K': 26.7,
    '4K': 162.4,
  }),
  tieredImageModel('seedream-5-5', 'Seedream 5.5', { '1K': 5.4, '1.5K': 5.4, '2K': 9.4 }),
  tieredImageModel('gpt-image-2-6-flare', 'GPT Image 2.6 Flare', {
    '1K': 2.9,
    '2K': 10.1,
    '4K': 13.4,
  }),
  tieredImageModel('gpt-image-2-6-sunburst', 'GPT Image 2.6 Sunburst', {
    '1K': 2.9,
    '2K': 10.1,
    '4K': 13.4,
  }),
  flatImageModel('grok-imagine-2', 'Grok Imagine 2.0', 5.1),
  tieredImageModel('flux-3-image-klein', 'FLUX 3 Image Klein', {
    '768': 2.2,
    '1K': 2.5,
    '1.5K': 3,
    '2K': 3.8,
    '4K': 9.7,
  }),
  tieredImageModel('seedream-5-flash', 'Seedream 5 Flash', { '1K': 4.6, '1.5K': 4.6, '2K': 4.6 }),
  tieredImageModel('seedream-5-lite', 'Seedream 5 Lite', { '2K': 9.4, '4K': 9.4 }),
  tieredImageModel('wan-2-7-image', 'Wan 2.7 Image', { '1K': 7.3, '2K': 7.3 }),
  tieredImageModel('wan-2-7-image-pro', 'Wan 2.7 Image Pro', {
    '1K': 18.2,
    '2K': 18.2,
    '4K': 18.2,
  }),
  flatImageModel('midjourney', 'Midjourney', 18.4),
  flatImageModel('imagen-4', 'Imagen 4', 13.4),
]);

// Video prices and durations from https://api.bananaai.ir/md/videos/generations.md
// and https://api.bananaai.ir/md/pricing.md. Image-to-video-only models are
// excluded: reference-image URLs are blocked in this integration phase.
export const BANANAAI_VIDEO_MODELS: readonly BananaAiModelSpec[] = Object.freeze([
  {
    id: 'kling-v3-turbo',
    name: 'Kling 3 Turbo',
    type: 'video',
    credits: 30.9,
    creditsByResolution: { '720p': 30.9, '1080p': 37.6 },
    durations: range(3, 15),
    resolutions: ['720p', '1080p'],
  },
  {
    id: 'seedance-2',
    name: 'Seedance 2.0',
    type: 'video',
    credits: 23.1,
    creditsByResolution: { '480p': 23.1, '720p': 48.2, '1080p': 119.4, '4k': 240.8 },
    durations: range(4, 15),
    resolutions: ['480p', '720p', '1080p', '4k'],
    parameters: [
      {
        key: 'generate_audio',
        label: 'Generate audio',
        type: 'boolean',
        default: false,
        group: 'provider',
        scope: 'video',
      },
    ],
  },
  {
    id: 'seedance-2-5',
    name: 'Seedance 2.5',
    type: 'video',
    credits: 33.2,
    creditsByResolution: { '480p': 33.2, '720p': 72.5, '1080p': 180.1 },
    durations: range(4, 30),
    resolutions: ['480p', '720p', '1080p'],
  },
  {
    id: 'seedance-2-5-flash',
    name: 'Seedance 2.5 Flash',
    type: 'video',
    credits: 21.1,
    creditsByResolution: { '480p': 21.1, '720p': 47.4 },
    durations: range(4, 30),
    resolutions: ['480p', '720p'],
  },
  {
    id: 'seedance-2-fast',
    name: 'Seedance 2.0 Fast',
    type: 'video',
    credits: 13.3,
    creditsByResolution: { '480p': 13.3, '720p': 28.6 },
    durations: range(4, 15),
    resolutions: ['480p', '720p'],
  },
  {
    id: 'seedance-2-mini',
    name: 'Seedance 2.0 Mini',
    type: 'video',
    credits: 6.1,
    creditsByResolution: { '480p': 6.1, '720p': 13 },
    durations: range(4, 15),
    resolutions: ['480p', '720p'],
  },
  {
    id: 'wan-3',
    name: 'Wan 3.0',
    type: 'video',
    credits: 11,
    creditsByResolution: { '480p': 11, '720p': 22, '1080p': 43.9 },
    durations: range(2, 30),
    resolutions: ['480p', '720p', '1080p'],
  },
  {
    id: 'wan-3-prime',
    name: 'Wan 3.0 Prime',
    type: 'video',
    credits: 17.8,
    creditsByResolution: { '480p': 17.8, '720p': 35.5, '1080p': 68.7 },
    durations: range(2, 30),
    resolutions: ['480p', '720p', '1080p'],
  },
  {
    id: 'grok-imagine-video',
    name: 'Grok Imagine Video',
    type: 'video',
    credits: 3.5,
    creditsByResolution: { '480p': 3.5, '720p': 6.4 },
    durations: range(6, 15),
    resolutions: ['480p', '720p'],
  },
  {
    id: 'kling-4',
    name: 'Kling 4.0',
    type: 'video',
    credits: 53.7,
    creditsByResolution: { '720p': 53.7, '1080p': 78.3 },
    durations: range(3, 30),
    resolutions: ['720p', '1080p'],
  },
  {
    id: 'kling-4-flash',
    name: 'Kling 4.0 Flash',
    type: 'video',
    credits: 28.6,
    creditsByResolution: { '720p': 28.6 },
    durations: range(3, 20),
    resolutions: ['720p'],
  },
  {
    id: 'flux-3-video',
    name: 'FLUX 3 Video',
    type: 'video',
    credits: 16.4,
    creditsByResolution: { draft: 16.4, '720p': 46.5, '1080p': 77.4 },
    durations: range(5, 20),
    resolutions: ['draft', '720p', '1080p'],
  },
  {
    id: 'gemini-omni-1-2',
    name: 'Gemini Omni 1.2 Flash',
    type: 'video',
    credits: 5.4,
    creditsByResolution: { '360p': 5.4, '720p': 8.1, '1080p': 8.1, '4k': 18.7 },
    durations: range(3, 15),
    resolutions: ['360p', '720p', '1080p', '4k'],
  },
  {
    id: 'minimax-h3',
    name: 'MiniMax H3',
    type: 'video',
    credits: 19.1,
    creditsByResolution: { '768p': 19.1, '2k': 30.5 },
    durations: range(4, 15),
    resolutions: ['768p', '2k'],
  },
  {
    id: 'vidu-q4',
    name: 'Vidu Q4',
    type: 'video',
    credits: 15,
    creditsByResolution: { '540p': 15, '720p': 30.5, '1080p': 34.2, '2k': 54.2, '4k': 111 },
    durations: range(3, 16),
    resolutions: ['540p', '720p', '1080p', '2k', '4k'],
  },
  {
    id: 'happyhorse-1-1',
    name: 'HappyHorse 1.1',
    type: 'video',
    credits: 43.4,
    creditsByResolution: { '720p': 43.4, '1080p': 57.4 },
    durations: range(3, 15),
    resolutions: ['720p', '1080p'],
  },
  {
    id: 'veo-3.1',
    name: 'Google Veo 3.1',
    type: 'video',
    credits: 51.2,
    flatCreditsPerVideo: {
      '4': { '720p': 51.2, '1080p': 60.1, '4k': 251.3 },
      '6': { '720p': 100.1, '1080p': 109, '4k': 302.4 },
      '8': { '720p': 420.3, '1080p': 427, '4k': 620.4 },
    },
    durations: [4, 6, 8],
    resolutions: ['720p', '1080p', '4k'],
    aspectRatios: ['16:9', '9:16'],
  },
]);

export function bananaAiModelSpec(id: string): BananaAiModelSpec | undefined {
  return [...BANANAAI_IMAGE_MODELS, ...BANANAAI_VIDEO_MODELS].find((m) => m.id === id);
}

export function bananaAiVideoAspects(spec: BananaAiModelSpec): string[] {
  return [...(spec.aspectRatios ?? VIDEO_ASPECTS)];
}
