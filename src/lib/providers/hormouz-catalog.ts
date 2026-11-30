import type { GenerationType } from '@/lib/types';

export interface HormouzMediaModel {
  id: string;
  name: string;
  type: 'image' | 'video';
  generationTypes: GenerationType[];
}

// Text-to-image models from https://hormouz.net/models/image-generation.
// Utility/editing models (background removal, upscaling, erasing, restore,
// grounded segmentation) are excluded: their required inputs are not publicly
// documented, so exposing them as text-to-image would produce failing paid calls.
export const HORMOUZ_IMAGE_MODELS: readonly HormouzMediaModel[] = Object.freeze([
  {
    id: 'cjwbw/anything-v4.0',
    name: 'anything-v4.0',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'black-forest-labs/flux-2-klein-4b',
    name: 'flux-2-klein-4b',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'black-forest-labs/flux-dev',
    name: 'flux-dev',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'black-forest-labs/flux-pro',
    name: 'flux-pro',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'black-forest-labs/flux-schnell',
    name: 'flux-schnell',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'openai/gpt-image-1.5',
    name: 'gpt-image-1.5',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'openai/gpt-image-2',
    name: 'gpt-image-2',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'openai/gpt-image-2.5-flare',
    name: 'gpt-image-2.5-flare',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'openai/gpt-image-2.5-sunburst',
    name: 'gpt-image-2.5-sunburst',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'openai/gpt-image-2.6-flare',
    name: 'gpt-image-2.6-flare',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'openai/gpt-image-2.6-sunburst',
    name: 'gpt-image-2.6-sunburst',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'google/nano-banana',
    name: 'nano-banana',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'google/nano-banana-2',
    name: 'nano-banana-2',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'google/nano-banana-2-lite',
    name: 'nano-banana-2-lite',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'google/nano-banana-pro',
    name: 'nano-banana-pro',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'datacte/proteus-v0.2',
    name: 'proteus-v0.2',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'datacte/proteus-v0.3',
    name: 'proteus-v0.3',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  { id: 'stability-ai/sdxl', name: 'sdxl', type: 'image', generationTypes: ['text-to-image'] },
  {
    id: 'bytedance/seedream-5-lite',
    name: 'seedream-5-lite',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'bytedance/seedream-5-pro',
    name: 'seedream-5-pro',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'x-ai/grok-imagine-image-2.0',
    name: 'grok-imagine-image-2.0',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'prunaai/z-image-turbo',
    name: 'z-image-turbo',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'prunaai/p-image-edit',
    name: 'p-image-edit',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
  {
    id: 'black-forest-labs/flux-kontext-max',
    name: 'flux-kontext-max',
    type: 'image',
    generationTypes: ['text-to-image'],
  },
]);

// Text-to-video models whose public Hormouz pages document prompt-only input.
export const HORMOUZ_VIDEO_MODELS: readonly HormouzMediaModel[] = Object.freeze([
  {
    id: 'black-forest-labs/flux-3-video',
    name: 'flux-3-video',
    type: 'video',
    generationTypes: ['text-to-video'],
  },
  {
    id: 'bytedance/seedance-2.0',
    name: 'seedance-2.0',
    type: 'video',
    generationTypes: ['text-to-video'],
  },
]);
