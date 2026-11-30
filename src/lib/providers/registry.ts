import type { ProviderDefinition } from '@/lib/providers/types';

export const OPENROUTER_PROVIDER: ProviderDefinition = Object.freeze({
  id: 'openrouter',
  name: 'OpenRouter',
  kind: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  builtIn: true,
  logo: '/providers/openrouter.svg',
  videoContract: 'openrouter',
  configVersion: 1,
});

export const APX24_PROVIDER: ProviderDefinition = Object.freeze({
  id: 'apx24',
  name: 'APX24',
  kind: 'apx24',
  baseUrl: 'https://api.apx24.ir/v1',
  builtIn: true,
  logo: '/providers/apx24.svg',
  videoContract: 'apx',
  configVersion: 1,
});

export const HORMOUZ_PROVIDER: ProviderDefinition = Object.freeze({
  id: 'hormouz',
  name: 'Hormouz',
  kind: 'hormouz',
  baseUrl: 'https://api.hormouz.net/v1',
  builtIn: true,
  logo: '/providers/hormouz.svg',
  videoContract: 'hormouz',
  configVersion: 1,
});

export const BANANAAI_PROVIDER: ProviderDefinition = Object.freeze({
  id: 'bananaai',
  name: 'BananaAI',
  kind: 'bananaai',
  baseUrl: 'https://api.bananaai.ir/api/v1',
  builtIn: true,
  logo: '/providers/bananaai.svg',
  videoContract: 'bananaai',
  configVersion: 1,
});

const PROVIDERS: readonly ProviderDefinition[] = Object.freeze([
  OPENROUTER_PROVIDER,
  APX24_PROVIDER,
  HORMOUZ_PROVIDER,
  BANANAAI_PROVIDER,
]);
const PROVIDER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isProviderId(value: string): boolean {
  return PROVIDER_ID.test(value);
}

export function getProviderDefinition(id: string): ProviderDefinition | undefined {
  if (!isProviderId(id)) return undefined;
  return PROVIDERS.find((provider) => provider.id === id);
}

export function listProviderDefinitions(): ProviderDefinition[] {
  return [...PROVIDERS];
}
