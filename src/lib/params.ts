/**
 * Dynamic parameter mapping — bridges capability descriptors and API requests.
 * No model-specific branches live here: keys come from the catalog.
 */
import type { ImageGenerationRequest, ParameterDescriptor, Quality } from '@/lib/types';
import type { Dictionary } from '@/lib/i18n/dictionaries';

/**
 * Parameter label keys — i18n-aware. Keys not present here fall back to the
 * descriptor's label (for genuinely new upstream parameters).
 */
export const PARAM_I18N_KEYS: Record<string, keyof Dictionary['params']> = {
  aspect_ratio: 'aspectRatio',
  quality: 'quality',
  background: 'background',
  output_format: 'outputFormat',
  output_compression: 'outputCompression',
  n: 'outputs',
  input_references: 'inputReferences',
  seed: 'seed',
  negative_prompt: 'negativePrompt',
  resolution: 'resolution',
  size: 'size',
  steps: 'steps',
  guidance: 'guidance',
  safety_tolerance: 'safetyTolerance',
  moderation: 'moderation',
};

/**
 * Build a label resolver from the active dictionary. The dictionary always
 * wins over the descriptor label so localized UIs never show English
 * fallbacks for known parameters.
 */
export function buildParamLabelResolver(dict: Dictionary): (d: ParameterDescriptor) => string {
  return (d: ParameterDescriptor) => {
    const i18nKey = PARAM_I18N_KEYS[d.key];
    if (i18nKey && dict.params[i18nKey]) return dict.params[i18nKey];
    return d.label;
  };
}

/** Build initial values for a model's parameter descriptors. */
export function defaultParamValues(params: ParameterDescriptor[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of params) {
    if (d.key === 'seed' && d.type === 'boolean') continue; // dedicated control
    if (d.default !== undefined) out[d.key] = d.default;
    else if (d.type === 'enum') out[d.key] = d.values?.includes('auto') ? 'auto' : d.values?.[0];
    else if (d.type === 'range') out[d.key] = d.min ?? 0;
    else if (d.type === 'boolean') out[d.key] = false;
  }
  return out;
}

/**
 * Map descriptor values onto an image generation request. Standard keys map
 * to first-class request fields; everything else goes to providerOptions
 * (provider passthrough: steps, guidance, moderation…).
 */
export function mapImageParams(
  values: Record<string, unknown>,
  params: ParameterDescriptor[],
): Partial<ImageGenerationRequest> {
  const out: Partial<ImageGenerationRequest> & { providerOptions?: Record<string, unknown> } = {};

  for (const d of params) {
    const v = values[d.key];
    if (v === undefined || v === '' || v === false) continue;
    switch (d.key) {
      case 'aspect_ratio':
        out.aspectRatio = String(v);
        break;
      case 'quality':
        out.quality = String(v) as Quality;
        break;
      case 'n':
        out.n = Number(v);
        break;
      case 'seed':
        out.seed = Number(v);
        break;
      case 'output_format':
        out.outputFormat = String(v);
        break;
      case 'background':
        out.background = String(v);
        break;
      case 'output_compression':
        out.outputCompression = Number(v);
        break;
      case 'resolution':
        out.resolution = String(v);
        break;
      case 'size':
        out.size = String(v);
        break;
      case 'negative_prompt':
        out.negativePrompt = String(v);
        break;
      case 'input_references':
      case 'seed_support':
        break; // handled via referenceImages / dedicated seed control
      default:
        out.providerOptions = { ...(out.providerOptions ?? {}), [d.key]: v };
    }
  }

  return out;
}
