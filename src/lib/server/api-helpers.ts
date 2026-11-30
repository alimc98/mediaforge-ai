/**
 * Shared helpers for API routes: structured JSON responses and uniform
 * error handling. Every route wraps its logic in withApiHandler so errors
 * always produce the ApiErrorBody envelope.
 */
import { NextResponse } from 'next/server';
import { ZodError, type ZodType, type z } from 'zod';
import { AppError } from '@/lib/server/errors';
import { getProviderDefinition } from '@/lib/server/provider-registry';
import { logger } from '@/lib/server/logger';
import type { ApiErrorBody } from '@/lib/types';

export function jsonOk<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

/**
 * Resolve an optional client-expected provider before any provider work starts.
 * Missing expectations retain legacy active-provider behavior. Registered but
 * stale expectations fail closed so one provider's catalog can never be
 * returned for another provider's query key.
 */
export function resolveExpectedProvider(
  request: Request | undefined,
  activeProviderId: string,
): string {
  const expectedProviderId = request ? new URL(request.url).searchParams.get('providerId') : null;
  if (!expectedProviderId) return activeProviderId;

  if (!getProviderDefinition(expectedProviderId)) {
    throw new AppError(
      'provider_unavailable',
      `Unknown provider ${expectedProviderId}`,
      400,
      'The selected API provider is unavailable. Choose another provider in Settings → API.',
      false,
    );
  }
  if (expectedProviderId !== activeProviderId) {
    throw new AppError(
      'provider_changed',
      `Expected provider ${expectedProviderId}, but ${activeProviderId} is active`,
      409,
      'The active API provider changed. Open Settings and try again.',
      false,
    );
  }
  return expectedProviderId;
}

export function jsonError(err: unknown): NextResponse<ApiErrorBody> {
  let appErr: AppError;
  if (err instanceof AppError) {
    appErr = err;
  } else if (err instanceof ZodError) {
    appErr = new AppError(
      'invalid_input',
      `Validation failed: ${err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      400,
      'Some inputs are invalid. Check the highlighted fields.',
    );
  } else {
    appErr = new AppError(
      'internal_error',
      err instanceof Error ? err.message : 'Unknown error',
      500,
    );
  }

  logger.error('api.error', {
    code: appErr.code,
    status: appErr.httpStatus,
    message: appErr.message,
  });

  return NextResponse.json(
    {
      error: {
        code: appErr.code,
        message: appErr.message,
        userMessage: appErr.userMessage,
        retryable: appErr.retryable,
        details: appErr.details,
      },
    },
    { status: appErr.httpStatus },
  );
}

/** Wrap a route handler with uniform error handling. */
export function withApiHandler(fn: () => Promise<Response>): Promise<Response> {
  return fn().catch((err) => jsonError(err));
}

/** Parse and validate a JSON body with a Zod schema. */
export async function parseBody<S extends ZodType>(
  request: Request,
  schema: S,
): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new AppError('invalid_input', 'Request body must be valid JSON', 400);
  }
  return schema.parse(raw) as z.infer<S>;
}
