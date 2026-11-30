/**
 * MediaForge AI — Core domain types.
 * Shared between client and server. No runtime dependencies.
 */

import type { ProviderSnapshot } from '@/lib/providers/types';

// ── Generation ──────────────────────────────────────────────────────────────

export type GenerationType =
  'text-to-image' | 'image-to-image' | 'text-to-video' | 'image-to-video';

export type MediaKind = 'image' | 'video';

export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled' | 'expired';

export type Quality = 'auto' | 'low' | 'medium' | 'high' | 'ultra';

// ── Model capabilities ──────────────────────────────────────────────────────

/** Raw model record as returned by OpenRouter /api/v1/models */
export interface OpenRouterModel {
  id: string;
  canonical_slug?: string;
  name: string;
  created?: number;
  description?: string;
  context_length?: number;
  architecture?: {
    modality?: string;
    input_modalities?: string[];
    output_modalities?: string[];
    tokenizer?: string;
  };
  pricing?: {
    prompt?: string;
    completion?: string;
    request?: string;
    image?: string;
    /** USD per output image token — the primary image-generation cost driver */
    image_output?: string;
    web_search?: string;
    internal_reasoning?: string;
    input_cache_read?: string;
    input_cache_write?: string;
    audio?: string;
  };
  top_provider?: {
    context_length?: number;
    max_completion_tokens?: number;
    is_moderated?: boolean;
  };
  supported_parameters?: string[];
  apx?: {
    endpoints?: string[];
    video_seconds_allowed?: number[] | null;
    video_seconds_default?: number | null;
    video_image_input?: 'input_reference' | false | null;
  };
}

/** Raw video model record from OpenRouter /api/v1/videos/models */
export interface OpenRouterVideoModel {
  id: string;
  canonical_slug?: string;
  name: string;
  created?: number;
  description?: string;
  supported_resolutions?: string[] | null;
  supported_aspect_ratios?: string[] | null;
  supported_sizes?: string[] | null;
  supported_durations?: number[] | null;
  supported_frame_images?: string[] | null;
  generate_audio?: boolean;
  seed?: boolean;
  pricing_skus?: Record<string, string> | null;
  allowed_passthrough_parameters?: string[] | null;
}

/** Raw model record from the dedicated /api/v1/images/models catalog */
export interface OpenRouterImageModel {
  id: string;
  canonical_slug?: string;
  name: string;
  created?: number;
  description?: string;
  architecture?: {
    input_modalities?: string[];
    output_modalities?: string[];
  };
  /** Structured parameter descriptors: { aspect_ratio: { type: 'enum', values: [...] } } */
  supported_parameters?: Record<
    string,
    { type: 'enum' | 'range' | 'boolean'; values?: string[]; min?: number; max?: number }
  >;
  supports_streaming?: boolean;
  endpoints?: string;
}

/**
 * A single model parameter descriptor, parsed from OpenRouter's structured
 * `supported_parameters`. The UI renders controls from these descriptors —
 * a new parameter upstream requires zero frontend code changes.
 */
export interface ParameterDescriptor {
  key: string;
  label: string;
  type: 'enum' | 'range' | 'boolean' | 'text';
  values?: string[];
  min?: number;
  max?: number;
  step?: number;
  default?: string | number | boolean;
  /** 'standard' = has a dedicated first-class control; 'provider' = generic renderer */
  group: 'standard' | 'provider';
  scope: 'image' | 'video';
}

/** Structured pricing line from the endpoints API. */
export interface PricingSchemeLine {
  billable: string; // e.g. 'output_image'
  unit: string; // e.g. 'megapixel' | 'second' | 'token'
  costPerUnit: number; // USD
}

/**
 * Normalized capability model consumed by the UI.
 * Everything the Create page renders is derived from this structure,
 * so new models are supported automatically.
 */
export interface ModelCapabilities {
  id: string;
  name: string;
  provider: string;
  description?: string;
  contextLength?: number;
  /** e.g. "text->image", "text,image->text,image" */
  modality?: string;
  inputModalities: string[];
  outputModalities: string[];
  supportsImageGeneration: boolean;
  supportsVideoGeneration: boolean;
  supportsTextInput: boolean;
  supportsImageInput: boolean;
  supportsReferenceImages: boolean;
  /** Max reference images when the model declares input_references */
  maxReferenceImages?: number;
  /** Min reference images (models like Recraft Styles require ≥1) */
  minReferenceImages?: number;
  supportsFirstFrame: boolean;
  supportsLastFrame: boolean;
  supportsAudio: boolean;
  supportsNegativePrompt: boolean;
  supportsSeed: boolean;
  supportsMultipleOutputs: boolean;
  maxOutputs: number;
  supportedAspectRatios: string[];
  supportedResolutions: string[];
  /** Explicit pixel dimensions from the provider (mostly video models) */
  supportedSizes: string[];
  supportedDurations: number[];
  defaultDuration?: number;
  supportedQualities: Quality[];
  supportedParameters: string[];
  /**
   * Pricing (USD) where available. Video models expose per-second SKUs that
   * vary by resolution/audio; image models expose per-output-image token
   * pricing. Use estimateImageCost()/estimateVideoCost() for totals.
   */
  pricing?: {
    promptPerMillion?: number;
    completionPerMillion?: number;
    imageOutputPerToken?: number;
    imagePerThousand?: number;
    perRequest?: number;
  };
  /** Video pricing SKUs, e.g. { "duration_seconds_1080p": "0.28" } */
  pricingSkus?: Record<string, number>;
  /** Provider-allowed passthrough params for video models */
  allowedPassthroughParameters?: string[];
  /** True when this record came from the video catalog */
  isVideoModel: boolean;
  /** True when this record came from the dedicated images catalog */
  isDedicatedImageModel: boolean;
  /** True when the source id is a variant (":free", ":batch", ":extended") */
  isVariant: boolean;
  /**
   * Dynamic parameter descriptors parsed from structured catalog metadata.
   * Standard controls (aspect ratio, quality, n, seed…) are mirrored into
   * the typed fields above; everything else — provider options like steps,
   * guidance, moderation — is rendered generically from this list.
   */
  parameters: ParameterDescriptor[];
  /** Structured pricing (from the endpoints API) — data-driven cost math. */
  pricingScheme?: PricingSchemeLine[];
  /** Generation types this model can serve */
  supportedGenerationTypes: GenerationType[];
}

// ── Generation requests ─────────────────────────────────────────────────────

export interface ReferenceImage {
  /** data URL or server media URL */
  url: string;
  name?: string;
}

export interface ImageGenerationRequest {
  model: string;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: string;
  resolution?: string;
  /** Convenience size shorthand (e.g. "1024x1024") where the model supports it */
  size?: string;
  quality?: Quality;
  outputFormat?: string;
  background?: string;
  outputCompression?: number;
  n?: number;
  seed?: number;
  referenceImages?: ReferenceImage[];
  providerOptions?: Record<string, unknown>;
}

export interface VideoGenerationRequest {
  model: string;
  prompt: string;
  negativePrompt?: string;
  duration?: number;
  resolution?: string;
  /** Explicit pixel size (e.g. "1920x1080") when the model supports sizes */
  size?: string;
  aspectRatio?: string;
  fps?: number;
  audio?: boolean;
  seed?: number;
  referenceImages?: ReferenceImage[];
  firstFrame?: ReferenceImage;
  lastFrame?: ReferenceImage;
  providerOptions?: Record<string, unknown>;
}

// ── Jobs ────────────────────────────────────────────────────────────────────

export interface GenerationJob {
  id: string;
  /** Provider job id, when the provider returned one */
  providerJobId?: string;
  /** Provider selected for this job; absent on legacy OpenRouter jobs. */
  providerId?: string;
  /** Provider configuration pinned when the job was created. */
  providerSnapshot?: ProviderSnapshot;
  type: GenerationType;
  mediaKind: MediaKind;
  model: string;
  prompt: string;
  negativePrompt?: string;
  settings: Record<string, unknown>;
  status: JobStatus;
  /** 0..1 when the provider reports progress; otherwise undefined */
  progress?: number;
  statusMessage?: string;
  error?: {
    code: string;
    message: string;
    userMessage: string;
    retryable: boolean;
  };
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  generationId?: string;
  retryCount: number;
}

// ── Generations & media ─────────────────────────────────────────────────────

export interface MediaAsset {
  id: string;
  kind: MediaKind;
  generationId: string;
  jobId?: string;
  prompt: string;
  negativePrompt?: string;
  model: string;
  provider: string;
  createdAt: string;
  width?: number;
  height?: number;
  aspectRatio?: string;
  resolution?: string;
  duration?: number;
  seed?: number;
  settings: Record<string, unknown>;
  /** URL served by the app: /api/media/[id]/file */
  url: string;
  thumbnailUrl?: string;
  /** relative path inside the media storage root */
  filePath: string;
  favorite: boolean;
  costEstimate?: number;
  collectionId?: string;
  deletedAt?: string;
}

export interface Generation {
  id: string;
  type: GenerationType;
  mediaKind: MediaKind;
  model: string;
  provider: string;
  prompt: string;
  negativePrompt?: string;
  settings: Record<string, unknown>;
  status: JobStatus;
  createdAt: string;
  completedAt?: string;
  /** wall-clock duration in ms */
  durationMs?: number;
  error?: GenerationJob['error'];
  mediaIds: string[];
  costEstimate?: number;
  collectionId?: string;
}

// ── Prompts ─────────────────────────────────────────────────────────────────

export type PromptCategory =
  | 'cinematic'
  | 'portrait'
  | 'product'
  | 'architecture'
  | 'fantasy'
  | 'anime'
  | 'realistic'
  | 'marketing'
  | 'social-media'
  | 'video'
  | 'other';

export interface PromptTemplate {
  id: string;
  title: string;
  content: string;
  category: PromptCategory;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PromptHistoryEntry {
  id: string;
  prompt: string;
  model?: string;
  type?: GenerationType;
  createdAt: string;
}

// ── Usage ───────────────────────────────────────────────────────────────────

export interface UsageRecord {
  id: string;
  generationId: string;
  model: string;
  mediaKind: MediaKind;
  /** USD estimate — OpenRouter usage data is an estimate, never exact billing */
  costEstimate?: number;
  createdAt: string;
}

// ── Collections ─────────────────────────────────────────────────────────────

export interface Collection {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
}

// ── Settings ────────────────────────────────────────────────────────────────

export type ThemePreference = 'system' | 'light' | 'dark';
export type Language = 'en' | 'fa';

export interface ProviderPreferences {
  defaultImageModel?: string;
  defaultVideoModel?: string;
  assistantModel?: string;
}

export interface AppSettings {
  /** Exactly one provider is selected for new requests. */
  activeProviderId: string;
  providerPreferences: Record<string, ProviderPreferences>;
  theme: ThemePreference;
  language: Language;
  defaultGenerationType: GenerationType;
  defaultImageModel?: string;
  defaultVideoModel?: string;
  defaultResolution: string;
  defaultAspectRatio: string;
  defaultQuality: Quality;
  autoEnhancePrompts: boolean;
  saveGenerationsAutomatically: boolean;
  /** Non-secret Arvan storage settings. Access and secret keys live in the encrypted credential store. */
  arvanStorage?: { endpoint: string; bucket: string; region: string };
  autoDownloadCompletedMedia: boolean;
  maxConcurrentJobs: number;
  pollingIntervalMs: number;
  autoRetryTransientFailures: boolean;
  localOnlyHistory: boolean;
  assistantModel: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  activeProviderId: 'openrouter',
  providerPreferences: {
    openrouter: { assistantModel: 'z-ai/glm-5.3-flash' },
  },
  theme: 'system',
  language: 'en',
  defaultGenerationType: 'text-to-image',
  defaultResolution: 'auto',
  defaultAspectRatio: '1:1',
  defaultQuality: 'auto',
  autoEnhancePrompts: false,
  saveGenerationsAutomatically: true,
  autoDownloadCompletedMedia: false,
  maxConcurrentJobs: 3,
  pollingIntervalMs: 5000,
  autoRetryTransientFailures: true,
  localOnlyHistory: false,
  assistantModel: 'z-ai/glm-5.3-flash',
};

// ── API key status ──────────────────────────────────────────────────────────

export type ApiKeyStatus = 'not-configured' | 'configured' | 'invalid';

export interface ApiKeyState {
  status: ApiKeyStatus;
  /** masked hint, e.g. "sk-or-…abcd" — never the full key */
  hint?: string;
  lastValidatedAt?: string;
}

// ── API envelope ────────────────────────────────────────────────────────────

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    userMessage: string;
    retryable: boolean;
    details?: unknown;
  };
}

export interface PromptEnhancement {
  original: string;
  enhanced: string;
  notes?: string;
}

/** Metadata about the last model-catalog synchronization. */
export interface ModelsSyncMeta {
  syncedAt: string;
  imageCount: number;
  videoCount: number;
  chatCount: number;
  durationMs: number;
  trigger: 'auto' | 'manual';
}

/** Application version info for the update checker. */
export interface AppVersionInfo {
  currentVersion: string;
  latestVersion?: string;
  updateAvailable: boolean;
  releaseNotesUrl?: string;
  checkedAt?: string;
  error?: string;
}
