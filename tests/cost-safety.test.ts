import { describe, expect, it, vi } from 'vitest';
import { OpenRouterClient } from '@/lib/openrouter/client';
import { AppError } from '@/lib/server/errors';
import { parseImageModelCapabilities } from '@/lib/openrouter/capabilities';
import { buildDedicatedImageRequest } from '@/lib/server/request-builder';
import type { ImageGenerationInput } from '@/lib/validation/schemas';

/**
 * Cost-safety: a 4xx from OpenRouter (unsupported parameter etc.) must NOT
 * be retried — exactly one HTTP call, then a non-retryable AppError.
 */
describe('No automatic retry on 4xx', () => {
  it('makes exactly one call on 400 and throws non-retryable error', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ error: { message: 'quality is not supported', code: 400 } }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new OpenRouterClient('sk-or-test');
    let err: AppError | null = null;
    try {
      await client.generateImageWithBody('x/y', { model: 'x/y', prompt: 'p' });
    } catch (e) {
      err = e as AppError;
    }

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(err).not.toBeNull();
    expect(err!.code).toBe('invalid_request');
    expect(err!.retryable).toBe(false);
    vi.unstubAllGlobals();
  });

  it('makes exactly one call on 401 (invalid key) — no retry', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'bad key' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new OpenRouterClient('sk-or-test');
    await expect(client.generateImageWithBody('x/y', { model: 'x/y', prompt: 'p' })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe('Local validation prevents paid calls', () => {
  it('request builder throws before any OpenRouter interaction', () => {
    const caps = parseImageModelCapabilities({
      id: 'x/y',
      name: 'X',
      architecture: { input_modalities: ['text'], output_modalities: ['image'] },
      supported_parameters: {},
    });
    expect(() =>
      buildDedicatedImageRequest(caps, {
        model: 'x/y',
        prompt: 'x',
        referenceImages: [{ url: 'data:image/png;base64,x' }],
      } as unknown as ImageGenerationInput),
    ).toThrowError(AppError);
  });
});
