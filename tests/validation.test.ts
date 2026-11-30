import { describe, expect, it } from 'vitest';
import {
  imageGenerationSchema,
  videoGenerationSchema,
  enhancePromptSchema,
  settingsPatchSchema,
  apiKeySetSchema,
} from '@/lib/validation/schemas';

describe('imageGenerationSchema', () => {
  it('accepts a valid request', () => {
    const result = imageGenerationSchema.safeParse({
      model: 'acme/image-xl',
      prompt: 'a cat',
      aspectRatio: '1:1',
      n: 2,
      seed: 42,
    });
    expect(result.success).toBe(true);
  });

  it('rejects empty prompt', () => {
    const result = imageGenerationSchema.safeParse({ model: 'm', prompt: '' });
    expect(result.success).toBe(false);
  });

  it('rejects n > 10', () => {
    const result = imageGenerationSchema.safeParse({ model: 'm', prompt: 'x', n: 11 });
    expect(result.success).toBe(false);
  });

  it('accepts n within gpt-image-2 range (up to 10)', () => {
    const result = imageGenerationSchema.safeParse({ model: 'm', prompt: 'x', n: 10 });
    expect(result.success).toBe(true);
  });

  it('rejects non-image reference URLs', () => {
    const result = imageGenerationSchema.safeParse({
      model: 'm',
      prompt: 'x',
      referenceImages: [{ url: 'http://evil.example/x.png' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects path traversal in reference paths', () => {
    const result = imageGenerationSchema.safeParse({
      model: 'm',
      prompt: 'x',
      referenceImages: [{ url: '/../../etc/passwd' }],
    });
    expect(result.success).toBe(false);
  });

  it('accepts multiple reference images (all are sent to the model)', () => {
    const refs = Array.from({ length: 5 }, (_, i) => ({
      url: `data:image/png;base64,AAAA${i}`,
      name: `ref-${i}.png`,
    }));
    const result = imageGenerationSchema.safeParse({
      model: 'm',
      prompt: 'x',
      referenceImages: refs,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.referenceImages).toHaveLength(5);
    }
  });

  it('accepts up to 14 reference images (OpenRouter-style multi-reference)', () => {
    const refs = Array.from({ length: 14 }, (_, i) => ({
      url: `data:image/png;base64,AAAA${i}`,
    }));
    const result = imageGenerationSchema.safeParse({
      model: 'm',
      prompt: 'x',
      referenceImages: refs,
    });
    expect(result.success).toBe(true);
  });

  it('rejects more than 16 reference images', () => {
    const refs = Array.from({ length: 17 }, (_, i) => ({
      url: `data:image/png;base64,AAAA${i}`,
    }));
    const result = imageGenerationSchema.safeParse({
      model: 'm',
      prompt: 'x',
      referenceImages: refs,
    });
    expect(result.success).toBe(false);
  });
});

describe('videoGenerationSchema', () => {
  it('accepts a valid request', () => {
    const result = videoGenerationSchema.safeParse({
      model: 'acme/video-1',
      prompt: 'a sunset',
      duration: 6,
      resolution: '1080p',
      audio: true,
    });
    expect(result.success).toBe(true);
  });

  it('rejects duration out of range', () => {
    const result = videoGenerationSchema.safeParse({ model: 'm', prompt: 'x', duration: 120 });
    expect(result.success).toBe(false);
  });
});

describe('enhancePromptSchema', () => {
  it('defaults action to enhance', () => {
    const result = enhancePromptSchema.parse({ prompt: 'hello', kind: 'image' });
    expect(result.action).toBe('enhance');
  });
  it('rejects unknown kind', () => {
    const result = enhancePromptSchema.safeParse({ prompt: 'x', kind: 'audio' });
    expect(result.success).toBe(false);
  });
});

describe('settingsPatchSchema', () => {
  it('accepts partial patch', () => {
    const result = settingsPatchSchema.safeParse({ theme: 'dark', maxConcurrentJobs: 4 });
    expect(result.success).toBe(true);
  });
  it('rejects invalid theme', () => {
    const result = settingsPatchSchema.safeParse({ theme: 'blue' });
    expect(result.success).toBe(false);
  });
});

describe('provider-aware settings and keys', () => {
  it('accepts an active provider and per-provider preferences', () => {
    const result = settingsPatchSchema.safeParse({
      activeProviderId: 'openrouter',
      providerPreferences: {
        openrouter: { defaultImageModel: 'vendor/image', assistantModel: 'vendor/assistant' },
      },
    });
    expect(result.success).toBe(true);
  });

  it('rejects malformed provider IDs', () => {
    expect(settingsPatchSchema.safeParse({ activeProviderId: '../openrouter' }).success).toBe(
      false,
    );
    expect(
      apiKeySetSchema.safeParse({ providerId: 'OpenRouter', apiKey: 'sk-or-valid-key' }).success,
    ).toBe(false);
    expect(
      settingsPatchSchema.safeParse({
        providerPreferences: { OpenRouter: { assistantModel: 'vendor/assistant' } },
      }).success,
    ).toBe(false);
  });

  it('accepts a provider-scoped API key', () => {
    expect(
      apiKeySetSchema.safeParse({ providerId: 'openrouter', apiKey: 'sk-or-valid-key' }).success,
    ).toBe(true);
  });
});
