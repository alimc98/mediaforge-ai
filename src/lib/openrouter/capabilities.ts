/**
 * Model Capability Engine.
 *
 * Two catalog sources, one normalized structure:
 *  - Image models from /api/v1/models (chat-completions image generation).
 *    Capability signals: architecture.modalities, supported_parameters,
 *    description text — plus a heuristic hints supplement for known model
 *    families (OpenRouter does not expose image resolution metadata).
 *  - Video models from /api/v1/videos/models — fully structured metadata
 *    (resolutions, aspect ratios, sizes, durations, frame images, audio,
 *    seed, pricing SKUs). No guessing required.
 *
 * The UI is driven entirely by the normalized structure; unknown values are
 * never offered. New models appear automatically.
 */
import type {
  ModelCapabilities,
  OpenRouterImageModel,
  OpenRouterModel,
  OpenRouterVideoModel,
  ParameterDescriptor,
  Quality,
} from '@/lib/types';

const KNOWN_ASPECT_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '4:5', '5:4', '2:1', '1:2'] as const;

const KNOWN_QUALITIES: Quality[] = ['low', 'medium', 'high', 'ultra'];

/** Extract provider name from a model id like "openai/gpt-4o" */
export function extractProvider(modelId: string): string {
  const idx = modelId.indexOf('/');
  return idx > 0 ? modelId.slice(0, idx) : 'openrouter';
}

/** Variant ids look like "model:free", "model:batch", "model:extended". */
export function isVariantId(modelId: string): boolean {
  const slash = modelId.indexOf('/');
  const after = slash > 0 ? modelId.slice(slash + 1) : modelId;
  return after.includes(':');
}

function parsePrice(value?: string | null): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/**
 * Scan the model description for capability hints. This is intentionally
 * conservative: only values that appear in our known vocabularies are
 * surfaced, so the UI never offers an option the model does not document.
 */
function parseDescriptionHints(description: string | undefined) {
  const aspectRatios = new Set<string>();
  const resolutions = new Set<string>();
  const durations = new Set<number>();

  if (!description) return { aspectRatios, resolutions, durations };

  const text = description.toLowerCase();

  for (const ar of KNOWN_ASPECT_RATIOS) {
    // match "16:9", "aspect ratio 1:1", etc. — word-boundary-ish
    const re = new RegExp(`(^|[^0-9])${ar.replace(':', '\\:')}([^0-9]|$)`);
    if (re.test(text)) aspectRatios.add(ar);
  }

  // pixel sizes like "1024x768" or "1920 × 1080"
  const sizeMatches = text.matchAll(/(\d{3,4})\s*(?:x|×)\s*(\d{3,4})/g);
  for (const m of sizeMatches) {
    resolutions.add(`${m[1]}x${m[2]}`);
  }

  // resolution labels like "720p", "1080p", "4K"
  const labelMatches = text.matchAll(/\b(480p|576p|720p|1080p|1440p|2160p|4k)\b/g);
  for (const m of labelMatches) {
    if (m[1]) resolutions.add(m[1]);
  }

  // durations like "5s", "10 seconds", "up to 8s"
  const durationMatches = text.matchAll(/(\d{1,2})\s*(?:s\b|sec\b|second)/g);
  for (const m of durationMatches) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n >= 1 && n <= 60) durations.add(n);
  }

  return { aspectRatios, resolutions, durations };
}

export function parseModelCapabilities(model: OpenRouterModel): ModelCapabilities {
  const inputModalities = (model.architecture?.input_modalities ?? []).map((m) => m.toLowerCase());
  const outputModalities = (model.architecture?.output_modalities ?? []).map((m) => m.toLowerCase());

  // Fallback: derive modalities from the "a+b->c+d" modality string when the
  // structured arrays are missing (some catalog entries provide only this).
  const modalityStr = model.architecture?.modality ?? '';
  if (outputModalities.length === 0 && modalityStr.includes('->')) {
    const [inPart, outPart] = modalityStr.split('->');
    for (const token of (outPart ?? '').split('+')) {
      const t = token.trim().toLowerCase();
      if (t && !outputModalities.includes(t)) outputModalities.push(t);
    }
    for (const token of (inPart ?? '').split('+')) {
      const t = token.trim().toLowerCase();
      if (t && !inputModalities.includes(t)) inputModalities.push(t);
    }
  }

  const supportsImageGeneration = outputModalities.includes('image');
  const supportsVideoGeneration = outputModalities.includes('video');
  const supportsImageInput = inputModalities.includes('image');
  const supportsVideoInput = inputModalities.includes('video');
  // Every image-capable model accepts a text prompt; if the catalog omits
  // input modalities entirely, assume text is allowed rather than hiding
  // the model from the UI.
  const supportsTextInput = inputModalities.length === 0 || inputModalities.includes('text');

  const params = (model.supported_parameters ?? []).map((p) => p.toLowerCase());
  const has = (p: string) => params.includes(p);

  const hints = parseDescriptionHints(model.description);
  const supportsMultipleOutputs = has('n') || has('num_outputs');

  const supportedGenerationTypes: ModelCapabilities['supportedGenerationTypes'] = [];
  if (supportsImageGeneration) {
    supportedGenerationTypes.push('text-to-image');
    if (supportsImageInput) supportedGenerationTypes.push('image-to-image');
  }
  if (supportsVideoGeneration) {
    if (supportsTextInput) supportedGenerationTypes.push('text-to-video');
    if (supportsImageInput || supportsVideoInput) supportedGenerationTypes.push('image-to-video');
  }

  const promptPrice = parsePrice(model.pricing?.prompt);
  const completionPrice = parsePrice(model.pricing?.completion);
  const imageOutPrice = parsePrice(model.pricing?.image_output);
  const imagePrice = parsePrice(model.pricing?.image);

  const pricing = model.pricing
    ? {
        promptPerMillion: promptPrice !== undefined ? promptPrice * 1_000_000 : undefined,
        completionPerMillion: completionPrice !== undefined ? completionPrice * 1_000_000 : undefined,
        imageOutputPerToken: imageOutPrice,
        imagePerThousand: imagePrice !== undefined ? imagePrice * 1_000 : undefined,
        perRequest: parsePrice(model.pricing?.request),
      }
    : undefined;

  const base: ModelCapabilities = {
    id: model.id,
    name: model.name,
    provider: extractProvider(model.id),
    description: model.description,
    contextLength: model.context_length,
    modality: model.architecture?.modality,
    inputModalities,
    outputModalities,
    supportsImageGeneration,
    supportsVideoGeneration,
    supportsTextInput,
    supportsImageInput,
    supportsReferenceImages: supportsImageInput,
    supportsFirstFrame: false,
    supportsLastFrame: false,
    supportsAudio: false,
    supportsNegativePrompt: has('negative_prompt') || /negative prompt/i.test(model.description ?? ''),
    supportsSeed: has('seed'),
    supportsMultipleOutputs,
    maxOutputs: supportsMultipleOutputs ? 4 : 1,
    supportedAspectRatios: [...hints.aspectRatios],
    supportedResolutions: [...hints.resolutions],
    supportedSizes: [],
    supportedDurations: [...hints.durations].sort((a, b) => a - b),
    supportedQualities: /quality/i.test(model.description ?? '') ? KNOWN_QUALITIES : [],
    supportedParameters: params,
    pricing,
    isVideoModel: false,
    isDedicatedImageModel: false,
    isVariant: isVariantId(model.id),
    parameters: [],
    supportedGenerationTypes,
  };

  return base;
}

/**
 * Parse a model from the dedicated /api/v1/images/models catalog.
 * This catalog carries structured `supported_parameters` (enums with values,
 * ranges with min/max, booleans) — the authoritative source for the dynamic
 * parameter UI. Standard keys are mirrored into typed capability fields;
 * everything else is kept as generic descriptors.
 */
export function parseImageModelCapabilities(model: OpenRouterImageModel): ModelCapabilities {
  const inputModalities = (model.architecture?.input_modalities ?? ['text']).map((m) => m.toLowerCase());
  const outputModalities = (model.architecture?.output_modalities ?? ['image']).map((m) => m.toLowerCase());

  const supportsImageGeneration = outputModalities.includes('image');
  const supportsImageInput = inputModalities.includes('image');

  const params = model.supported_parameters ?? {};
  const descriptors: ParameterDescriptor[] = [];

  // Human labels for known keys; unknown keys fall back to the raw key.
  const LABELS: Record<string, string> = {
    aspect_ratio: 'Aspect ratio',
    quality: 'Quality',
    background: 'Background',
    output_format: 'Output format',
    output_compression: 'Compression (0-100)',
    n: 'Outputs',
    input_references: 'Reference images',
    seed: 'Seed',
    negative_prompt: 'Negative prompt',
    resolution: 'Resolution',
    size: 'Size',
    steps: 'Steps',
    guidance: 'Guidance',
    safety_tolerance: 'Safety tolerance',
    moderation: 'Moderation',
  };

  // Keys with dedicated first-class controls (rendered in the settings panel
  // rather than the generic parameter list).
  const STANDARD_KEYS = new Set([
    'aspect_ratio',
    'quality',
    'background',
    'output_format',
    'output_compression',
    'n',
    'input_references',
    'seed',
    'negative_prompt',
    'resolution',
    'size',
  ]);

  for (const [key, def] of Object.entries(params)) {
    descriptors.push({
      key,
      label: LABELS[key] ?? key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      type: def.type === 'enum' ? 'enum' : def.type === 'range' ? 'range' : 'boolean',
      values: def.values,
      min: def.min,
      max: def.max,
      step: def.type === 'range' && (def.max ?? 10) - (def.min ?? 0) <= 10 ? 1 : undefined,
      group: STANDARD_KEYS.has(key) ? 'standard' : 'provider',
      scope: 'image',
    });
  }

  const descriptor = (key: string) => descriptors.find((d) => d.key === key);

  const arDesc = descriptor('aspect_ratio');
  const qDesc = descriptor('quality');
  const nDesc = descriptor('n');
  const refDesc = descriptor('input_references');
  const seedDesc = descriptor('seed');
  const resDesc = descriptor('resolution');
  const sizeDesc = descriptor('size');

  const supportedGenerationTypes: ModelCapabilities['supportedGenerationTypes'] = [];
  if (supportsImageGeneration) {
    supportedGenerationTypes.push('text-to-image');
    if (supportsImageInput) supportedGenerationTypes.push('image-to-image');
  }

  const base: ModelCapabilities = {
    id: model.id,
    name: model.name,
    provider: extractProvider(model.id),
    description: model.description,
    inputModalities,
    outputModalities,
    supportsImageGeneration,
    supportsVideoGeneration: false,
    supportsTextInput: true,
    supportsImageInput,
    supportsReferenceImages: supportsImageInput && (refDesc ? (refDesc.max ?? 0) > 0 : true),
    maxReferenceImages: refDesc?.max,
    minReferenceImages: refDesc?.min,
    supportsFirstFrame: false,
    supportsLastFrame: false,
    supportsAudio: false,
    supportsNegativePrompt: Boolean(descriptor('negative_prompt')),
    supportsSeed: seedDesc !== undefined || hasOwn(params, 'seed'),
    supportsMultipleOutputs: nDesc !== undefined && (nDesc.max ?? 1) > 1,
    maxOutputs: nDesc?.max ?? 1,
    supportedAspectRatios: arDesc?.values ?? [],
    supportedResolutions: resDesc?.values ?? [],
    supportedSizes: sizeDesc?.values ?? [],
    supportedDurations: [],
    supportedQualities: [],
    supportedParameters: descriptors.map((d) => d.key),
    pricing: undefined,
    isVideoModel: false,
    isDedicatedImageModel: true,
    isVariant: isVariantId(model.id),
    parameters: descriptors,
    supportedGenerationTypes,
  };

  // quality enum → typed quality list (map openai 'auto/low/medium/high' etc.)
  if (qDesc?.values) {
    base.supportedQualities = qDesc.values.filter((v): v is Quality =>
      ['auto', 'low', 'medium', 'high', 'ultra'].includes(v),
    );
  }

  return base;
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Parse a video model from /api/v1/videos/models — fully structured
 * metadata, so this mapping is direct (no description guessing).
 */
export function parseVideoModelCapabilities(model: OpenRouterVideoModel): ModelCapabilities {
  const frameImages = model.supported_frame_images ?? [];
  const desc = model.description ?? '';

  const durations = (model.supported_durations ?? []).filter((d) => Number.isFinite(d) && d > 0).sort((a, b) => a - b);
  const aspectRatios = model.supported_aspect_ratios ?? [];
  const resolutions = model.supported_resolutions ?? [];
  const sizes = model.supported_sizes ?? [];

  const skus: Record<string, number> = {};
  for (const [k, v] of Object.entries(model.pricing_skus ?? {})) {
    const price = parsePrice(v);
    if (price !== undefined) skus[k] = price;
  }

  // HeyGen-style models have no frame-image field but are inherently
  // image-to-video (they animate a photo). Only applies when the catalog
  // provides no frame-image structure — models listing frame fields are
  // regular t2v/i2v models.
  const needsImage = frameImages.length === 0 && /animates?.*(photo|image)|talking-head|image-to-video model/i.test(desc);
  const supportsFirstFrame = frameImages.includes('first_frame') || (frameImages.length === 0 && needsImage);
  const supportsLastFrame = frameImages.includes('last_frame');
  const supportsReferenceImages = needsImage || /reference[- ](guided|image)/i.test(desc);
  const supportsImageInput = needsImage || supportsFirstFrame || supportsReferenceImages;

  const pricingSkusEmpty = Object.keys(skus).length === 0;

  // Provider passthrough parameters → generic descriptors (rendered under
  // "Provider options"). Standard video fields have dedicated controls, so
  // they are NOT duplicated here.
  const videoDescriptors: ParameterDescriptor[] = (model.allowed_passthrough_parameters ?? [])
    .filter((k) => !['aspectRatio', 'negativePrompt', 'resolution', 'duration', 'seed', 'audio'].includes(k))
    .map((k) => ({
      key: k,
      label: k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      type: 'text' as const,
      group: 'provider' as const,
      scope: 'video' as const,
    }));

  return {
    id: model.id,
    name: model.name,
    provider: extractProvider(model.id),
    description: model.description,
    inputModalities: needsImage || supportsFirstFrame ? ['text', 'image'] : ['text'],
    outputModalities: ['video'],
    supportsImageGeneration: false,
    supportsVideoGeneration: true,
    supportsTextInput: true,
    supportsImageInput,
    supportsReferenceImages,
    supportsFirstFrame,
    supportsLastFrame,
    supportsAudio: model.generate_audio === true,
    supportsNegativePrompt: false,
    supportsSeed: model.seed === true,
    supportsMultipleOutputs: false,
    maxOutputs: 1,
    supportedAspectRatios: aspectRatios,
    supportedResolutions: resolutions,
    supportedSizes: sizes,
    supportedDurations: durations,
    supportedQualities: [],
    supportedParameters: model.allowed_passthrough_parameters ?? [],
    pricing: pricingSkusEmpty ? undefined : {},
    pricingSkus: pricingSkusEmpty ? undefined : skus,
    allowedPassthroughParameters: model.allowed_passthrough_parameters ?? [],
    isVideoModel: true,
    isDedicatedImageModel: false,
    isVariant: isVariantId(model.id),
    parameters: videoDescriptors,
    supportedGenerationTypes: [
      ...(needsImage ? [] : (['text-to-video'] as const)),
      ...(supportsImageInput ? (['image-to-video'] as const) : []),
    ],
  };
}

/** Filter models to those that can serve a given generation type */
export function modelsForGenerationType(models: ModelCapabilities[], type: string): ModelCapabilities[] {
  return models.filter((m) => m.supportedGenerationTypes.includes(type as never));
}

/** True when a value is in the model's supported list (or list is empty = unknown/free-form) */
export function isValueSupported(supported: string[], value: string | undefined): boolean {
  if (!value || value === 'auto') return true;
  if (supported.length === 0) return true; // capability unknown — allow, server validates
  return supported.includes(value);
}