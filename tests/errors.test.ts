import { describe, expect, it } from 'vitest';
import { AppError, isRetryableError } from '@/lib/server/errors';

describe('AppError.fromHttpStatus', () => {
  it('maps 401 to invalid_api_key with actionable message', () => {
    const err = AppError.fromHttpStatus(401, '/chat/completions', '{"error":{"message":"No auth"}}');
    expect(err.code).toBe('invalid_api_key');
    expect(err.userMessage).toContain('API key');
    expect(err.retryable).toBe(false);
  });

  it('maps 402 to insufficient_credits', () => {
    const err = AppError.fromHttpStatus(402, '/x', '');
    expect(err.code).toBe('insufficient_credits');
    expect(err.retryable).toBe(false);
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