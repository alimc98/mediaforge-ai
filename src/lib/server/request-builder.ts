/**
 * Request builder & validator — the single source of truth connecting
 * model capabilities to OpenRouter requests.
 *
 * Pipeline (server-side, before any paid call):
 *   Capabilities (from OpenRouter catalogs, cached)
 *     → user input
 *     → whitelist parameters by descriptor presence
 *     → validate values (enum membership / range bounds)
 *     → normalize (rename keys, wrap references)
 *     → final OpenRouter request body
 *
 * The SAME ModelCapabilities object drives the UI and this builder, so the
 * two can never disagree. Unknown/unsupported parameters are DROPPED (never
 * sent); invalid required state raises a local AppError — OpenRouter is
 * never called with a request we already know is invalid.
 */
import { AppError } from '@/lib/server/errors';
import type { ImageGenerationInput } from '@/lib/validation/schemas';
import type { ModelCapabilities, ParameterDescriptor } from '@/lib/types';
import { logger } from '@/lib/server/logger';

export interface BuiltRequest {
  /** Final OpenRouter request body — contains ONLY supported parameters. */
  body: Record<string, unknown>;
  /** Parameters dropped because the model does not support them (diagnostics). */
  dropped: string[];
  /** Provider passthrough keys actually sent (diagnostics). */
  passthroughSent: string[];
  /** Generation mode as validated. */
  mode: 'text-to-image' | 'image-to-image';
}

function descriptorFor(caps: ModelCapabilities, key: string): ParameterDescriptor | undefined {
  return caps.parameters.find((d) => d.key === key);
}

/**
 * Validate one descriptor-backed value:
 *  - enum: value must be a member (else dropped as unsupported)
 *  - range: value must be an integer within [min,max] (else dropped)
 * Returns the normalized value, or undefined when unsupported/absent.
 */
function validatedDescriptorValue(
  caps: ModelCapabilities,
  key: string,
  raw: unknown,
  dropped: string[],
): string | number | undefined {
  const d = descriptorFor(caps, key);
  if (!d) {
    if (raw !== undefined && raw !== '' && raw !== false) dropped.push(key);
    return undefined;
  }
  if (raw === undefined || raw === '' || raw === false) return undefined;

  if (d.type === 'enum') {
    const v = String(raw);
    if (d.values && !d.values.includes(v)) {
      dropped.push(key);
      return undefined;
    }
    return v === 'auto' ? undefined : v; // 'auto' == provider default → omit
  }
  if (d.type === 'range') {
    const n = Number(raw);
    if (!Number.isInteger(n)) {
      dropped.push(key);
      return undefined;
    }
    if ((d.min !== undefined && n < d.min) || (d.max !== undefined && n > d.max)) {
      dropped.push(key);
      return undefined;
    }
    return n;
  }
  // Boolean descriptor = "parameter is supported" (e.g. seed). Numeric values
  // (the actual seed) pass through; a raw boolean maps to omit-with-support.
  if (d.type === 'boolean') {
    if (typeof raw === 'number' && Number.isInteger(raw)) return raw;
    if (raw === true) return undefined; // supported flag only — nothing to send
    dropped.push(key);
    return undefined;
  }
  return undefined;
}

/** camelCase client field → OpenRouter request field. */
const PARAM_TO_REQUEST: Record<string, string> = {
  aspectRatio: 'aspect_ratio',
  quality: 'quality',
  background: 'background',
  outputFormat: 'output_format',
  outputCompression: 'output_compression',
  n: 'n',
  seed: 'seed',
  resolution: 'resolution',
  size: 'size',
};

/**
 * Build the final request for the DEDICATED Images API
 * (POST /api/v1/images/generations), per OpenRouter docs:
 *   - input_references: [{ type: 'image_url', image_url: { url } }]
 *   - provider passthrough: provider.options[provider_slug]
 *   - every other field only when a descriptor declares it.
 */
export function buildDedicatedImageRequest(
  caps: ModelCapabilities,
  input: ImageGenerationInput,
): BuiltRequest {
  const dropped: string[] = [];
  const body: Record<string, unknown> = { model: caps.id, prompt: input.prompt };

  // ── Generation mode & input modality validation (local, pre-call) ──
  if (!caps.supportsImageGeneration) {
    throw new AppError(
      'unsupported_parameter',
      `Model ${caps.id} cannot generate images`,
      400,
      'This model cannot generate images. Select an image model.',
    );
  }
  const refCount = input.referenceImages?.length ?? 0;
  const mode: BuiltRequest['mode'] = refCount > 0 ? 'image-to-image' : 'text-to-image';
  if (mode === 'image-to-image') {
    if (!caps.supportsImageInput) {
      throw new AppError(
        'unsupported_parameter',
        `Model ${caps.id} does not accept image input`,
        400,
        'This model does not support reference images. Remove the uploaded image or pick an image-to-image model.',
      );
    }
    const maxRefs = caps.maxReferenceImages ?? descriptorFor(caps, 'input_references')?.max ?? 4;
    if (refCount > maxRefs) {
      throw new AppError(
        'unsupported_value',
        `Too many reference images (${refCount} > ${maxRefs})`,
        400,
        `This model supports at most ${maxRefs} reference image(s).`,
      );
    }
  }
  // min references (e.g. Recraft Styles requires ≥1) — validated locally so
  // no paid request is attempted with a known-invalid config.
  const minRefs = caps.minReferenceImages ?? descriptorFor(caps, 'input_references')?.min ?? 0;
  if (minRefs > 0 && refCount < minRefs) {
    throw new AppError(
      'unsupported_value',
      `Requires ${minRefs} reference image(s)`,
      400,
      `This model requires at least ${minRefs} reference image(s). Upload one to continue.`,
    );
  }

  // ── Descriptor-backed parameters (whitelist + value validation) ──
  const aspectRatio = validatedDescriptorValue(caps, 'aspect_ratio', input.aspectRatio, dropped);
  if (aspectRatio) body.aspect_ratio = aspectRatio;

  const quality = validatedDescriptorValue(caps, 'quality', input.quality, dropped);
  if (quality) body.quality = quality;

  const background = validatedDescriptorValue(caps, 'background', input.background, dropped);
  if (background) body.background = background;

  const outputFormat = validatedDescriptorValue(caps, 'output_format', input.outputFormat, dropped);
  if (outputFormat) body.output_format = outputFormat;

  const outputCompression = validatedDescriptorValue(
    caps,
    'output_compression',
    input.outputCompression,
    dropped,
  );
  if (outputCompression !== undefined) body.output_compression = outputCompression;

  const resolution = validatedDescriptorValue(caps, 'resolution', input.resolution, dropped);
  if (resolution) body.resolution = resolution;

  const size = validatedDescriptorValue(caps, 'size', input.size, dropped);
  if (size) body.size = size;

  const n = validatedDescriptorValue(caps, 'n', input.n, dropped);
  if (typeof n === 'number' && n > 1) body.n = n; // n=1 is the provider default — omit

  const seed = validatedDescriptorValue(caps, 'seed', input.seed, dropped);
  if (seed !== undefined) body.seed = seed;

  // Legacy client fields (camelCase) — validated through the same
  // descriptor whitelist so stale settings can never leak through.
  for (const [clientKey, raw] of Object.entries({
    aspectRatio: input.aspectRatio,
    resolution: input.resolution,
    quality: input.quality,
    n: input.n,
    seed: input.seed,
    outputFormat: input.outputFormat,
    background: input.background,
    outputCompression: input.outputCompression,
    size: input.size,
  })) {
    const requestKey = PARAM_TO_REQUEST[clientKey]!;
    if (body[requestKey] === undefined && raw !== undefined && raw !== '') {
      validatedDescriptorValue(caps, requestKey, raw, dropped);
    }
  }

  // ── References: correct shape per docs ──
  // input_references: [{ type: 'image_url', image_url: { url } }] — data
  // URLs and HTTP(S) URLs are both accepted.
  if (refCount > 0 && caps.supportsImageInput) {
    body.input_references = input.referenceImages!.map((r) => ({
      type: 'image_url',
      image_url: { url: r.url },
    }));
  }

  // ── Provider passthrough: provider.options[provider_slug] ──
  const passthroughSent: string[] = [];
  if (input.providerOptions && Object.keys(input.providerOptions).length > 0) {
    const providerSlug = caps.provider;
    const allowed = new Set([
      ...(caps.allowedPassthroughParameters ?? []),
      ...caps.parameters.filter((d) => d.group === 'provider').map((d) => d.key),
    ]);
    const filtered: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input.providerOptions)) {
      if (!allowed.has(k) || v === undefined || v === '') {
        dropped.push(k);
        continue;
      }
      const descriptor = descriptorFor(caps, k);
      if (descriptor) {
        if (body[k] !== undefined) {
          dropped.push(k);
          continue;
        }
        const normalized = validatedDescriptorValue(caps, k, v, dropped);
        if (normalized === undefined) continue;
        body[k] = normalized;
        passthroughSent.push(k);
        continue;
      }
      filtered[k] = v;
      passthroughSent.push(k);
    }
    if (Object.keys(filtered).length > 0) {
      if (caps.provider === 'hormouz') {
        for (const [k, v] of Object.entries(filtered)) {
          if (body[k] === undefined) body[k] = v;
          else dropped.push(k);
        }
      } else {
        body.provider = { options: { [providerSlug]: filtered } };
      }
    }
  }

  logger.debug('request_builder.dedicated', {
    model: caps.id,
    mode,
    sent: Object.keys(body),
    dropped,
    passthroughSent,
  });

  return { body, dropped, passthroughSent, mode };
}

/**
 * Build the request for CHAT-COMPLETIONS image models
 * (POST /api/v1/chat/completions with modalities). Image-to-image passes
 * the reference as standard multimodal content parts — NOT a made-up field.
 * Only parameters present in the model's `supported_parameters` list are
 * sent; Images-API-only parameters are dropped with diagnostics.
 */
export function buildChatImageRequest(
  caps: ModelCapabilities,
  input: ImageGenerationInput,
): BuiltRequest & { messages: Array<{ role: string; content: unknown }> } {
  const dropped: string[] = [];
  const refCount = input.referenceImages?.length ?? 0;
  const mode: BuiltRequest['mode'] = refCount > 0 ? 'image-to-image' : 'text-to-image';

  if (!caps.supportsImageGeneration) {
    throw new AppError(
      'unsupported_parameter',
      `Model ${caps.id} cannot generate images`,
      400,
      'This model cannot generate images. Select an image model.',
    );
  }
  if (mode === 'image-to-image' && !caps.supportsImageInput) {
    throw new AppError(
      'unsupported_parameter',
      `Model ${caps.id} does not accept image input`,
      400,
      'This model does not support reference images. Remove the uploaded image or pick an image-to-image model.',
    );
  }

  const contentParts: Array<Record<string, unknown>> = [{ type: 'text', text: input.prompt }];
  if (mode === 'image-to-image') {
    for (const r of input.referenceImages!) {
      contentParts.push({ type: 'image_url', image_url: { url: r.url } });
    }
  }

  const body: Record<string, unknown> = {
    model: caps.id,
    messages: [{ role: 'user', content: contentParts }],
    modalities: ['image', 'text'],
  };

  const chatSupported = new Set((caps.supportedParameters ?? []).map((p) => p.toLowerCase()));

  // Seed: only when the chat model declares it in supported_parameters.
  if (input.seed !== undefined && chatSupported.has('seed')) {
    body.seed = input.seed;
  } else if (input.seed !== undefined) {
    dropped.push('seed');
  }

  // Negative prompt: only when capabilities declare support.
  if (input.negativePrompt) {
    if (caps.supportsNegativePrompt) body.negative_prompt = input.negativePrompt;
    else dropped.push('negative_prompt');
  }

  // Chat-completions image models take NONE of these Images-API parameters —
  // always dropped (with diagnostics) rather than sent (prevents 400s).
  for (const [label, raw] of Object.entries({
    aspect_ratio: input.aspectRatio,
    resolution: input.resolution,
    size: input.size,
    quality: input.quality,
    background: input.background,
    output_format: input.outputFormat,
    output_compression: input.outputCompression,
    n: input.n,
  })) {
    if (raw !== undefined && raw !== '' && raw !== 'auto' && raw !== 1) dropped.push(label);
  }

  logger.debug('request_builder.chat', {
    model: caps.id,
    mode,
    sent: Object.keys(body),
    dropped,
  });

  return {
    body,
    messages: body.messages as Array<{ role: string; content: unknown }>,
    dropped,
    passthroughSent: [],
    mode,
  };
}
