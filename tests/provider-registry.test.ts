import { describe, expect, it } from 'vitest';
import {
  APX24_PROVIDER,
  BANANAAI_PROVIDER,
  HORMOUZ_PROVIDER,
  OPENROUTER_PROVIDER,
  getProviderDefinition,
  isProviderId,
  listProviderDefinitions,
} from '@/lib/providers/registry';

describe('provider registry', () => {
  it('exposes BananaAI as an immutable built-in with its documented base URL', () => {
    expect(BANANAAI_PROVIDER).toMatchObject({
      id: 'bananaai',
      name: 'BananaAI',
      kind: 'bananaai',
      baseUrl: 'https://api.bananaai.ir/api/v1',
      builtIn: true,
      videoContract: 'bananaai',
      configVersion: 1,
      logo: '/providers/bananaai.svg',
    });
    expect(Object.isFrozen(BANANAAI_PROVIDER)).toBe(true);
  });

  it('exposes Hormouz as an immutable built-in with predictions video contract', () => {
    expect(HORMOUZ_PROVIDER).toMatchObject({
      id: 'hormouz',
      name: 'Hormouz',
      kind: 'hormouz',
      baseUrl: 'https://api.hormouz.net/v1',
      builtIn: true,
      videoContract: 'hormouz',
      configVersion: 1,
      logo: '/providers/hormouz.svg',
    });
    expect(Object.isFrozen(HORMOUZ_PROVIDER)).toBe(true);
  });

  it('exposes OpenRouter as an immutable built-in', () => {
    expect(OPENROUTER_PROVIDER).toMatchObject({
      id: 'openrouter',
      kind: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      builtIn: true,
      videoContract: 'openrouter',
      configVersion: 1,
    });
    expect(Object.isFrozen(OPENROUTER_PROVIDER)).toBe(true);
  });

  it('exposes APX24 as an immutable built-in', () => {
    expect(APX24_PROVIDER).toMatchObject({
      id: 'apx24',
      kind: 'apx24',
      baseUrl: 'https://api.apx24.ir/v1',
      builtIn: true,
      videoContract: 'apx',
      configVersion: 1,
      logo: '/providers/apx24.svg',
    });
    expect(Object.isFrozen(APX24_PROVIDER)).toBe(true);
  });

  it('returns only built-in providers', () => {
    expect(listProviderDefinitions().map((provider) => provider.id)).toEqual([
      'openrouter',
      'apx24',
      'hormouz',
      'bananaai',
    ]);
  });

  it('rejects unknown and malformed provider IDs', () => {
    expect(getProviderDefinition('openrouter')?.id).toBe('openrouter');
    expect(getProviderDefinition('apx24')?.id).toBe('apx24');
    expect(getProviderDefinition('hormouz')?.id).toBe('hormouz');
    expect(getProviderDefinition('nonexistent')).toBeUndefined();
    expect(getProviderDefinition('../openrouter')).toBeUndefined();
    expect(isProviderId('openrouter')).toBe(true);
    expect(isProviderId('apx24')).toBe(true);
    expect(isProviderId('hormouz')).toBe(true);
    expect(isProviderId('OpenRouter')).toBe(false);
    expect(isProviderId('')).toBe(false);
  });
});
