import { describe, expect, it } from 'vitest';
import { buildDedicatedImageRequest, buildChatImageRequest } from '@/lib/server/request-builder';
import { parseImageModelCapabilities, parseModelCapabilities } from '@/lib/openrouter/capabilities';
import { AppError } from '@/lib/server/errors';
import type { ImageGenerationInput } from '@/lib/validation/schemas';
import type { OpenRouterImageModel, OpenRouterModel } from '@/lib/types';

// Fixtures modeled on REAL catalog metadata (docs-verified).

const fluxLike: OpenRouterImageModel = {
  id: 'black-forest-labs/flux.2-max',
  name: 'FLUX.2 Max',
  description: 'Top-tier image model with editing consistency.',
  architecture: { input_modalities: ['text', 'image'], output_modalities: ['image'] },
  supported_parameters: {
    aspect_ratio: {
      type: 'enum',
      values: ['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16', '21:9', 'auto'],
    },
    output_format: { type: 'enum', values: ['png', 'jpeg'] },
    n: { type: 'range', min: 1, max: 1 },
    input_references: { type: 'range', min: 0, max: 8 },
    seed: { type: 'boolean' },
  },
  endpoints: 'mock',
};

const gptImageLike: OpenRouterImageModel = {
  id: 'openai/gpt-image-2',
  name: 'GPT Image 2',
  description: 'High-fidelity generation and editing via the Images API.',
  architecture: { input_modalities: ['text', 'image'], output_modalities: ['image'] },
  supported_parameters: {
    aspect_ratio: {
      type: 'enum',
      values: ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9', 'auto'],
    },
    quality: { type: 'enum', values: ['auto', 'low', 'medium', 'high'] },
    background: { type: 'enum', values: ['auto', 'opaque'] },
    n: { type: 'range', min: 1, max: 10 },
    input_references: { type: 'range', min: 0, max: 16 },
    output_compression: { type: 'range', min: 0, max: 100 },
  },
  endpoints: 'mock',
};

const styleRefs: OpenRouterImageModel = {
  id: 'recraft/recraft-v4-styles-pro',
  name: 'Recraft Styles Pro',
  description: 'Every request requires at least one style reference image.',
  architecture: { input_modalities: ['text', 'image'], output_modalities: ['image'] },
  supported_parameters: {
    n: { type: 'range', min: 1, max: 6 },
    input_references: { type: 'range', min: 1, max: 10 },
  },
  endpoints: 'mock',
};

const chatImageModel: OpenRouterModel = {
  id: 'google/gemini-2.5-flash-image',
  name: 'Gemini 2.5 Flash Image',
  description: 'Chat image model.',
  architecture: {
    modality: 'text+image->text+image',
    input_modalities: ['text', 'image'],
    output_modalities: ['image'],
  },
  pricing: { prompt: '0.0000003', completion: '0.0000025', image_output: '0.00003' },
  supported_parameters: ['seed', 'response_format'],
};

const capsFlux = parseImageModelCapabilities(fluxLike);
const capsGpt = parseImageModelCapabilities(gptImageLike);
const capsStyle = parseImageModelCapabilities(styleRefs);
const capsChat = parseModelCapabilities(chatImageModel);

const ref1x1 = { url: 'data:image/png;base64,iVBORw0KGgo=' };

describe('Text â†’ Image (dedicated)', () => {
  it('sends only descriptor-backed parameters', () => {
    const built = buildDedicatedImageRequest(capsFlux, {
      model: capsFlux.id,
      prompt: 'a cat',
      aspectRatio: '16:9',
      outputFormat: 'png',
      seed: 42,
      quality: 'high',
      n: 3,
    } as ImageGenerationInput);
    expect(built.body.aspect_ratio).toBe('16:9');
    expect(built.body.output_format).toBe('png');
    expect(built.body.seed).toBe(42);
    expect(built.body.quality).toBeUndefined();
    expect(built.body.n).toBeUndefined();
    expect(built.dropped).toContain('quality');
    expect(built.dropped).toContain('n');
    expect(built.mode).toBe('text-to-image');
  });

  it('omits aspect_ratio when the user selects auto', () => {
    const built = buildDedicatedImageRequest(capsFlux, {
      model: capsFlux.id,
      prompt: 'a cat',
      aspectRatio: 'auto',
    } as ImageGenerationInput);
    expect(built.body.aspect_ratio).toBeUndefined();
  });

  it('drops stale resolution for models without a resolution descriptor', () => {
    const built = buildDedicatedImageRequest(capsFlux, {
      model: capsFlux.id,
      prompt: 'a cat',
      resolution: '4K',
    } as ImageGenerationInput);
    expect(built.body.resolution).toBeUndefined();
    expect(built.dropped).toContain('resolution');
  });

  it('sends quality/background/compression/n for gpt-image-2 (all declared)', () => {
    const built = buildDedicatedImageRequest(capsGpt, {
      model: capsGpt.id,
      prompt: 'a cat',
      aspectRatio: '1:1',
      quality: 'high',
      background: 'opaque',
      outputCompression: 88,
      n: 4,
    } as ImageGenerationInput);
    expect(built.body.quality).toBe('high');
    expect(built.body.background).toBe('opaque');
    expect(built.body.output_compression).toBe(88);
    expect(built.body.n).toBe(4);
  });
});

describe('Image â†’ Image (dedicated)', () => {
  it('wraps references in the correct API shape', () => {
    const built = buildDedicatedImageRequest(capsFlux, {
      model: capsFlux.id,
      prompt: 'edit this',
      referenceImages: [ref1x1],
    } as ImageGenerationInput);
    const refs = built.body.input_references as Array<Record<string, unknown>>;
    expect(refs[0]).toEqual({ type: 'image_url', image_url: { url: ref1x1.url } });
    expect(built.mode).toBe('image-to-image');
  });

  it('rejects more references than the model supports', () => {
    const nine = Array.from({ length: 9 }, () => ref1x1);
    expect(() =>
      buildDedicatedImageRequest(capsFlux, {
        model: capsFlux.id,
        prompt: 'x',
        referenceImages: nine,
      } as ImageGenerationInput),
    ).toThrowError(AppError);
  });

  it('rejects missing REQUIRED references (Recraft Styles min=1)', () => {
    expect(() =>
      buildDedicatedImageRequest(capsStyle, {
        model: capsStyle.id,
        prompt: 'x',
      } as ImageGenerationInput),
    ).toThrowError(/reference image/);
  });

  it('rejects image-to-image on models without image input', () => {
    const textOnly = { ...capsFlux, supportsImageInput: false };
    expect(() =>
      buildDedicatedImageRequest(
        textOnly as never,
        {
          model: textOnly.id,
          prompt: 'x',
          referenceImages: [ref1x1],
        } as ImageGenerationInput,
      ),
    ).toThrowError(/does not accept image input/);
  });

  it('respects input_references count limit', () => {
    const refs = Array.from({ length: 8 }, () => ref1x1);
    const built = buildDedicatedImageRequest(capsFlux, {
      model: capsFlux.id,
      prompt: 'x',
      referenceImages: refs,
    } as ImageGenerationInput);
    expect((built.body.input_references as unknown[]).length).toBe(8);
  });
});

describe('Provider passthrough parameters', () => {
  it('keys provider options by provider slug per docs', () => {
    const caps = {
      ...capsFlux,
      allowedPassthroughParameters: ['steps', 'guidance', 'safety_tolerance'],
    };
    const built = buildDedicatedImageRequest(caps, {
      model: caps.id,
      prompt: 'x',
      providerOptions: { steps: 40, guidance: 3, bogus: 1 },
    } as ImageGenerationInput);
    const provider = built.body.provider as { options: Record<string, Record<string, unknown>> };
    expect(provider.options['black-forest-labs']?.steps).toBe(40);
    expect(provider.options['black-forest-labs']?.guidance).toBe(3);
    expect(built.passthroughSent).toEqual(['steps', 'guidance']);
    expect(built.dropped).toContain('bogus');
  });

  it('does not let a Hormouz passthrough value overwrite a validated body field', () => {
    const caps = {
      ...capsFlux,
      provider: 'hormouz',
      allowedPassthroughParameters: ['output_format'],
      parameters: [
        ...capsFlux.parameters,
        {
          key: 'output_format',
          label: 'Output format',
          type: 'enum' as const,
          values: ['png', 'jpeg'],
          default: 'png',
          group: 'standard' as const,
          scope: 'image' as const,
        },
      ],
    };
    const built = buildDedicatedImageRequest(caps, {
      model: caps.id,
      prompt: 'x',
      outputFormat: 'png',
      providerOptions: { output_format: 'exe' },
    } as ImageGenerationInput);

    expect(built.body.output_format).toBe('png');
    expect(built.passthroughSent).not.toContain('output_format');
    expect(built.dropped).toContain('output_format');
  });

  it('drops passthrough params not in allowed_passthrough_parameters', () => {
    const caps = { ...capsFlux, allowedPassthroughParameters: [] };
    const built = buildDedicatedImageRequest(caps, {
      model: caps.id,
      prompt: 'x',
      providerOptions: { steps: 40 },
    } as ImageGenerationInput);
    expect(built.body.provider).toBeUndefined();
    expect(built.dropped).toContain('steps');
  });
});

describe('Chat-completions image models', () => {
  it('builds multimodal content parts for image-to-image; drops Images-API params', () => {
    const built = buildChatImageRequest(capsChat, {
      model: capsChat.id,
      prompt: 'watercolor this',
      referenceImages: [ref1x1],
      aspectRatio: '16:9',
      quality: 'high',
      n: 2,
      seed: 42,
    } as ImageGenerationInput);
    const messages = built.body.messages as Array<{ content: Array<Record<string, unknown>> }>;
    const parts = messages[0]?.content ?? [];
    expect(parts[0]?.type).toBe('text');
    expect(parts[1]?.type).toBe('image_url');
    expect(built.body.modalities).toEqual(['image', 'text']);
    expect(built.body.seed).toBe(42);
    expect(built.dropped).toContain('aspect_ratio');
    expect(built.dropped).toContain('quality');
    expect(built.dropped).toContain('n');
  });

  it('sends plain text content for text-to-image', () => {
    const built = buildChatImageRequest(capsChat, {
      model: capsChat.id,
      prompt: 'a cat',
    } as ImageGenerationInput);
    const messages = built.body.messages as Array<{ content: Array<Record<string, unknown>> }>;
    expect(messages[0]?.content).toEqual([{ type: 'text', text: 'a cat' }]);
  });
});

describe('Model switching removes stale settings', () => {
  it('final request contains ONLY the new model settings', () => {
    const gptBuilt = buildDedicatedImageRequest(capsGpt, {
      model: capsGpt.id,
      prompt: 'x',
      quality: 'high',
      n: 4,
    } as ImageGenerationInput);
    expect(gptBuilt.body.quality).toBe('high');

    const fluxBuilt = buildDedicatedImageRequest(capsFlux, {
      model: capsFlux.id,
      prompt: 'x',
      quality: 'high',
      n: 4,
    } as ImageGenerationInput);
    expect(fluxBuilt.body.quality).toBeUndefined();
    expect(fluxBuilt.body.n).toBeUndefined();
    expect(fluxBuilt.dropped).toContain('quality');
    expect(fluxBuilt.dropped).toContain('n');
  });
});

describe('Parameter value validation', () => {
  it('drops enum values outside the model list', () => {
    const built = buildDedicatedImageRequest(capsGpt, {
      model: capsGpt.id,
      prompt: 'x',
      quality: 'ultra',
    } as ImageGenerationInput);
    expect(built.body.quality).toBeUndefined();
    expect(built.dropped).toContain('quality');
  });

  it('drops range values out of bounds', () => {
    const built = buildDedicatedImageRequest(capsGpt, {
      model: capsGpt.id,
      prompt: 'x',
      outputCompression: 150,
    } as ImageGenerationInput);
    expect(built.body.output_compression).toBeUndefined();
    expect(built.dropped).toContain('output_compression');
  });
});
