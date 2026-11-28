import { describe, expect, it } from 'vitest';
import { parseModelCapabilities, extractProvider, isValueSupported } from '@/lib/openrouter/capabilities';
import type { OpenRouterModel } from '@/lib/types';

const imageModel: OpenRouterModel = {
  id: 'acme/image-xl',
  name: 'Acme Image XL',
  description:
    'Text-to-image model. Supports aspect ratios 1:1, 16:9, 9:16 and resolutions 512x512, 1024x1024. Supports negative prompt, seed and n.',
  context_length: 4096,
  architecture: { modality: 'text->image', input_modalities: ['text'], output_modalities: ['image'] },
  pricing: { prompt: '0.000002', completion: '0.000008', image: '0.04' },
  supported_parameters: ['negative_prompt', 'seed', 'n'],
};

const videoModel: OpenRouterModel = {
  id: 'acme/video-1',
  name: 'Acme Video 1',
  description: 'Text-to-video. Durations 4s, 6s, 8s. Resolutions 720p, 1080p. Aspect ratios 16:9, 9:16. Audio supported.',
  architecture: { modality: 'text->video', input_modalities: ['text'], output_modalities: ['video'] },
  supported_parameters: ['seed', 'duration', 'resolution', 'aspect_ratio', 'audio'],
};

const textModel: OpenRouterModel = {
  id: 'acme/chat-7b',
  name: 'Acme Chat 7B',
  description: 'General chat model.',
  architecture: { modality: 'text->text', input_modalities: ['text'], output_modalities: ['text'] },
  supported_parameters: [],
};

describe('extractProvider', () => {
  it('extracts provider from model id', () => {
    expect(extractProvider('openai/gpt-4o')).toBe('openai');
  });
  it('falls back to openrouter', () => {
    expect(extractProvider('some-model')).toBe('openrouter');
  });
});

describe('parseModelCapabilities', () => {
  it('detects image generation and generation types', () => {
    const caps = parseModelCapabilities(imageModel);
    expect(caps.supportsImageGeneration).toBe(true);
    expect(caps.supportsVideoGeneration).toBe(false);
    expect(caps.supportedGenerationTypes).toContain('text-to-image');
    expect(caps.supportedGenerationTypes).not.toContain('text-to-video');
  });

  it('parses aspect ratios, resolutions from description', () => {
    const caps = parseModelCapabilities(imageModel);
    expect(caps.supportedAspectRatios).toContain('1:1');
    expect(caps.supportedAspectRatios).toContain('16:9');
    expect(caps.supportedResolutions).toContain('1024x1024');
    expect(caps.supportedResolutions).not.toContain('3840x2160');
  });

  it('parses durations for video models', () => {
    const caps = parseModelCapabilities(videoModel);
    expect(caps.supportedDurations).toEqual([4, 6, 8]);
    expect(caps.supportedResolutions).toContain('720p');
    expect(caps.supportedResolutions).toContain('1080p');
    expect(caps.supportedGenerationTypes).toContain('text-to-video');
  });

  it('detects negative prompt and seed support', () => {
    const caps = parseModelCapabilities(imageModel);
    expect(caps.supportsNegativePrompt).toBe(true);
    expect(caps.supportsSeed).toBe(true);
  });

  it('text-only model supports no media generation', () => {
    const caps = parseModelCapabilities(textModel);
    expect(caps.supportsImageGeneration).toBe(false);
    expect(caps.supportsVideoGeneration).toBe(false);
    expect(caps.supportedGenerationTypes).toHaveLength(0);
  });

  it('parses pricing to per-million values', () => {
    const caps = parseModelCapabilities(imageModel);
    expect(caps.pricing?.promptPerMillion).toBeCloseTo(2, 5);
    expect(caps.pricing?.imagePerThousand).toBeCloseTo(40, 5);
  });
});

describe('isValueSupported', () => {
  it('allows auto and undefined', () => {
    expect(isValueSupported(['1:1'], 'auto')).toBe(true);
    expect(isValueSupported(['1:1'], undefined)).toBe(true);
  });
  it('rejects unsupported values', () => {
    expect(isValueSupported(['1:1', '16:9'], '4:3')).toBe(false);
  });
  it('allows values when capability list is empty (unknown)', () => {
    expect(isValueSupported([], '4:3')).toBe(true);
  });
});