import { describe, expect, it } from 'vitest';
import { AppError, isRetryableError } from '@/lib/server/errors';

describe('AppError.fromHttpStatus', () => {
  it('maps 401 to invalid_api_key with provider-neutral actionable copy', () => {
    const err = AppError.fromHttpStatus(
      401,
      '/chat/completions',
      '{"error":{"message":"No auth"}}',
    );
    expect(err.code).toBe('invalid_api_key');
    expect(err.userMessage).toContain('API key');
    expect(err.userMessage).not.toContain('OpenRouter');
    expect(err.retryable).toBe(false);
  });

  it('maps 402 to insufficient_credits without directing users to OpenRouter', () => {
    const err = AppError.fromHttpStatus(402, '/x', '');
    expect(err.code).toBe('insufficient_credits');
    expect(err.userMessage).toContain('provider');
    expect(err.userMessage).not.toContain('OpenRouter');
    expect(err.userMessage).not.toContain('openrouter.ai');
    expect(err.retryable).toBe(false);
  });

  it('uses provider-neutral copy for a missing API key', () => {
    const err = new AppError('missing_api_key', 'No API key configured', 401);
    expect(err.userMessage).toContain('provider');
    expect(err.userMessage).not.toContain('OpenRouter');
  });

  it('maps 429 to rate_limited (retryable)', () => {
    const err = AppError.fromHttpStatus(429, '/x', '');
    expect(err.code).toBe('rate_limited');
    expect(err.retryable).toBe(true);
  });

  it('maps 5xx to provider_error (retryable)', () => {
    const err = AppError.fromHttpStatus(503, '/x', '');
    expect(err.code).toBe('provider_error');
    expect(err.retryable).toBe(true);
  });

  it('maps 404 to model_unavailable', () => {
    const err = AppError.fromHttpStatus(404, '/videos/task_1', '');
    expect(err.code).toBe('model_unavailable');
    expect(err.userMessage).toContain('unavailable');
    expect(err.retryable).toBe(false);
  });

  it('maps 410 to retired-model guidance', () => {
    const err = AppError.fromHttpStatus(410, '/videos/task_1', '');
    expect(err.code).toBe('model_unavailable');
    expect(err.userMessage).toContain('retired');
    expect(err.retryable).toBe(false);
  });

  it.each([401, 402, 404, 410, 429, 503])(
    'does not expose provider response secrets for status %s',
    (status) => {
      const secret = 'sk-live-super-secret';
      const err = AppError.fromHttpStatus(
        status,
        '/models',
        JSON.stringify({ error: { message: ` rejected ${secret} ` } }),
      );

      expect(err.message).not.toContain(secret);
      expect(err.message).not.toContain('rejected');
      expect(err.userMessage).not.toContain(secret);
    },
  );

  it('does not expose secrets from a non-JSON provider response', () => {
    const secret = 'token-plaintext-secret';
    const err = AppError.fromHttpStatus(502, '/models', `upstream said ${secret}`);

    expect(err.message).not.toContain(secret);
    expect(err.message).not.toContain('upstream said');
  });

  it('maps 400 to invalid_request (not retryable)', () => {
    const err = AppError.fromHttpStatus(400, '/x', '');
    expect(err.code).toBe('invalid_request');
    expect(err.retryable).toBe(false);
  });
});

describe('isRetryableError', () => {
  it('returns true for retryable AppErrors', () => {
    expect(isRetryableError(AppError.timeout('x'))).toBe(true);
  });
  it('returns false for non-retryable AppErrors', () => {
    expect(isRetryableError(new AppError('invalid_api_key', 'x', 401))).toBe(false);
  });
  it('returns false for unknown errors', () => {
    expect(isRetryableError(new Error('boom'))).toBe(false);
  });
});
