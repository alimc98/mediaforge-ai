import { DEFAULT_SETTINGS, type AppSettings, type ModelCapabilities } from '@/lib/types';
import type { ProviderDefinition } from '@/lib/providers/types';

export const providerDefinitions: ProviderDefinition[] = [
  {
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    builtIn: true,
    logo: '/providers/openrouter.svg',
    videoContract: 'openrouter',
    configVersion: 1,
  },
  {
    id: 'apx24',
    name: 'APX24',
    kind: 'apx24',
    baseUrl: 'https://api.apx24.ir/v1',
    builtIn: true,
    logo: '/providers/apx24.svg',
    videoContract: 'apx',
    configVersion: 1,
  },
  {
    id: 'hormouz',
    name: 'Hormouz',
    kind: 'hormouz',
    baseUrl: 'https://api.hormouz.net/v1',
    builtIn: true,
    logo: '/providers/hormouz.svg',
    videoContract: 'hormouz',
    configVersion: 1,
  },
  {
    id: 'bananaai',
    name: 'BananaAI',
    kind: 'bananaai',
    baseUrl: 'https://api.bananaai.ir/api/v1',
    builtIn: true,
    logo: '/providers/bananaai.svg',
    videoContract: 'bananaai',
    configVersion: 1,
  },
];

export const customProviderDefinition: ProviderDefinition = {
  id: 'custom_test123',
  name: 'My Custom Provider',
  kind: 'openai-compatible',
  baseUrl: 'https://custom.example.com/v1',
  builtIn: false,
  logo: '/providers/custom.svg',
  videoContract: 'none',
  configVersion: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export function makeSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    activeProviderId: 'openrouter',
    providerPreferences: {
      openrouter: {
        defaultImageModel: 'vendor/image-old',
        defaultVideoModel: 'vendor/video-old',
        assistantModel: 'vendor/assistant-old',
      },
      apx24: {
        defaultImageModel: 'vendor/apx-image-old',
        defaultVideoModel: 'vendor/apx-video-old',
        assistantModel: 'vendor/apx-assistant-old',
      },
    },
    ...overrides,
  };
}

export function makeCapability(
  id: string,
  name: string,
  generationType: 'text-to-image' | 'text-to-video' = 'text-to-image',
): ModelCapabilities {
  const video = generationType === 'text-to-video';
  return {
    id,
    name,
    provider: 'vendor',
    inputModalities: ['text'],
    outputModalities: [video ? 'video' : 'image'],
    supportsImageGeneration: !video,
    supportsVideoGeneration: video,
    supportsTextInput: true,
    supportsImageInput: false,
    supportsReferenceImages: false,
    supportsFirstFrame: false,
    supportsLastFrame: false,
    supportsAudio: false,
    supportsNegativePrompt: false,
    supportsSeed: false,
    supportsMultipleOutputs: false,
    maxOutputs: 1,
    supportedAspectRatios: [],
    supportedResolutions: [],
    supportedSizes: [],
    supportedDurations: video ? [5] : [],
    supportedQualities: [],
    supportedParameters: [],
    isVideoModel: video,
    isDedicatedImageModel: !video,
    isVariant: false,
    parameters: [],
    supportedGenerationTypes: [generationType],
  };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
