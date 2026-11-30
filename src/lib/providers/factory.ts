import { OpenRouterClient } from '@/lib/openrouter/client';
import { OpenRouterProviderAdapter } from '@/lib/providers/openrouter-adapter';
import { HormouzAdapter } from '@/lib/providers/hormouz-adapter';
import { BananaAiAdapter } from '@/lib/providers/bananaai-adapter';
import { OpenAICompatibleAdapter } from '@/lib/providers/openai-compatible-adapter';
import type { ProviderClient, ProviderDefinition } from '@/lib/providers/types';
import { AppError } from '@/lib/server/errors';
import { ssrfSafeFetch } from '@/lib/server/ssrf';

export function createProviderClient(
  definition: ProviderDefinition,
  apiKey: string,
): ProviderClient {
  if (definition.kind === 'openrouter') {
    return new OpenRouterProviderAdapter(
      new OpenRouterClient(apiKey, definition.baseUrl),
      definition,
    );
  }
  if (definition.kind === 'apx24') {
    return new OpenAICompatibleAdapter(
      new OpenRouterClient(apiKey, definition.baseUrl),
      definition,
    );
  }
  if (definition.kind === 'hormouz' && definition.builtIn) {
    return new HormouzAdapter(apiKey, definition);
  }
  if (definition.kind === 'bananaai' && definition.builtIn) {
    return new BananaAiAdapter(apiKey, definition);
  }
  if (definition.kind === 'openai-compatible' && !definition.builtIn) {
    const client = new OpenRouterClient(apiKey, definition.baseUrl, ssrfSafeFetch);
    return new OpenAICompatibleAdapter(client, definition, ssrfSafeFetch);
  }
  throw new AppError(
    'provider_unavailable',
    `Provider ${definition.id} is not available yet`,
    503,
    'This provider is not available in the current build.',
    false,
  );
}
