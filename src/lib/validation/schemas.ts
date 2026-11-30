/**
 * Zod validation schemas for all API requests.
 * Server routes validate every incoming payload with these before use.
 */
import { z } from 'zod';

export const referenceImageSchema = z.object({
  url: z
    .string()
    .max(15_000_000, 'Image data too large (max ~10MB)')
    .refine(
      (v) => v.startsWith('data:image/') || (v.startsWith('/') && !v.includes('..')),
      'Reference must be a data URL or an app media path',
    ),
  name: z.string().max(200).optional(),
});

export const imageGenerationSchema = z.object({
  model: z.string().min(1).max(200),
  prompt: z.string().min(1, 'Prompt is required').max(10_000),
  negativePrompt: z.string().max(5_000).optional(),
  aspectRatio: z.string().max(20).optional(),
  resolution: z.string().max(20).optional(),
  size: z
    .string()
    .max(20)
    .refine((v) => /^\d{3,4}x\d{3,4}$/.test(v) || /^(512|1K|2K|4K|720p|1080p)$/i.test(v), {
      message: 'Size must be explicit pixels (e.g. 2048x2048) or a tier (512/1K/2K/4K)',
    })
    .optional(),
  quality: z.enum(['auto', 'low', 'medium', 'high', 'ultra']).optional(),
  outputFormat: z.enum(['png', 'jpeg', 'webp']).optional(),
  background: z.enum(['auto', 'opaque', 'transparent']).optional(),
  outputCompression: z.number().int().min(0).max(100).optional(),
  n: z.number().int().min(1).max(10).optional(),
  seed: z.number().int().min(0).max(2_147_483_647).optional(),
  referenceImages: z.array(referenceImageSchema).max(16).optional(),
  providerOptions: z.record(z.unknown()).optional(),
});

export const videoGenerationSchema = z.object({
  model: z.string().min(1).max(200),
  prompt: z.string().min(1, 'Prompt is required').max(10_000),
  negativePrompt: z.string().max(5_000).optional(),
  duration: z.number().min(1).max(60).optional(),
  resolution: z.string().max(20).optional(),
  size: z
    .string()
    .max(20)
    .regex(/^\d{3,4}x\d{3,4}$/, 'Size must be in WxH format')
    .optional(),
  aspectRatio: z.string().max(20).optional(),
  fps: z.number().int().min(1).max(120).optional(),
  audio: z.boolean().optional(),
  seed: z.number().int().min(0).max(2_147_483_647).optional(),
  referenceImages: z.array(referenceImageSchema).max(4).optional(),
  firstFrame: referenceImageSchema.optional(),
  lastFrame: referenceImageSchema.optional(),
  providerOptions: z.record(z.unknown()).optional(),
});

export const enhancePromptSchema = z.object({
  prompt: z.string().min(1).max(10_000),
  kind: z.enum(['image', 'video']),
  action: z.enum(['enhance', 'improve', 'rewrite', 'translate']).default('enhance'),
  targetLanguage: z.string().max(30).optional(),
});

const providerIdSchema = z
  .string()
  .regex(
    /^(?:[a-z0-9][a-z0-9-]{0,63}|custom_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
  );

export const customProviderCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    baseUrl: z.string().trim().min(1).max(2048),
  })
  .strict();

export const customProviderPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    baseUrl: z.string().trim().min(1).max(2048).optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.baseUrl !== undefined);

export const customProviderParamsSchema = z.object({ id: providerIdSchema });

const providerPreferencesSchema = z.object({
  defaultImageModel: z.string().max(200).optional(),
  defaultVideoModel: z.string().max(200).optional(),
  assistantModel: z.string().max(200).optional(),
});

export const arvanStorageSchema = z
  .object({
    endpoint: z
      .string()
      .url()
      .max(300)
      .refine((value) => value.startsWith('https://'), 'Endpoint must use https'),
    bucket: z
      .string()
      .min(3)
      .max(63)
      .regex(/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/),
    region: z
      .string()
      .max(40)
      .regex(/^[a-z0-9-]*$/)
      .optional(),
    accessKey: z.string().max(200).optional(),
    secretKey: z.string().max(200).optional(),
  })
  .strict();

export const settingsPatchSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']).optional(),
  language: z.enum(['en', 'fa']).optional(),
  activeProviderId: providerIdSchema.optional(),
  providerPreferences: z.record(providerIdSchema, providerPreferencesSchema).optional(),
  defaultGenerationType: z
    .enum(['text-to-image', 'image-to-image', 'text-to-video', 'image-to-video'])
    .optional(),
  defaultImageModel: z.string().max(200).optional(),
  defaultVideoModel: z.string().max(200).optional(),
  defaultResolution: z.string().max(20).optional(),
  defaultAspectRatio: z.string().max(20).optional(),
  defaultQuality: z.enum(['auto', 'low', 'medium', 'high', 'ultra']).optional(),
  autoEnhancePrompts: z.boolean().optional(),
  saveGenerationsAutomatically: z.boolean().optional(),
  autoDownloadCompletedMedia: z.boolean().optional(),
  maxConcurrentJobs: z.number().int().min(1).max(10).optional(),
  pollingIntervalMs: z.number().int().min(2000).max(60_000).optional(),
  autoRetryTransientFailures: z.boolean().optional(),
  localOnlyHistory: z.boolean().optional(),
  assistantModel: z.string().max(200).optional(),
});

export const apiKeySetSchema = z.object({
  providerId: providerIdSchema.optional(),
  apiKey: z.string().min(10).max(300),
});

export const promptTemplateSchema = z.object({
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(10_000),
  category: z.enum([
    'cinematic',
    'portrait',
    'product',
    'architecture',
    'fantasy',
    'anime',
    'realistic',
    'marketing',
    'social-media',
    'video',
    'other',
  ]),
  tags: z.array(z.string().max(50)).max(20).default([]),
});

export const collectionSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
});

export type ImageGenerationInput = z.infer<typeof imageGenerationSchema>;
export type VideoGenerationInput = z.infer<typeof videoGenerationSchema>;
export type EnhancePromptInput = z.infer<typeof enhancePromptSchema>;
export type SettingsPatchInput = z.infer<typeof settingsPatchSchema>;
export type PromptTemplateInput = z.infer<typeof promptTemplateSchema>;
