/**
 * Application error taxonomy.
 *
 * Every error surfaced to the UI carries:
 *  - code: stable machine identifier
 *  - message: technical detail (safe to log, never contains secrets)
 *  - userMessage: human-friendly explanation with actionable guidance
 *  - retryable: whether automatic retry makes sense
 */
export class AppError extends Error {
  readonly code: string;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly httpStatus: number;
  readonly details?: unknown;

  constructor(
    code: string,
    message: string,
    httpStatus = 500,
    userMessage?: string,
    retryable = false,
    details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.userMessage =
      userMessage ?? DEFAULT_USER_MESSAGES[code] ?? 'Something went wrong. Please try again.';
    this.retryable = retryable;
    this.details = details;
  }

  static timeout(message: string): AppError {
    return new AppError(
      'timeout',
      message,
      504,
      'The request took too long. Please try again — if it keeps happening, try a different model or a shorter prompt.',
      true,
    );
  }

  static network(message: string): AppError {
    return new AppError(
      'network_error',
      message,
      503,
      'Could not reach the AI service. Check your internet connection and try again.',
      true,
    );
  }

  static fromHttpStatus(status: number, path: string, _bodyText: string): AppError {
    switch (status) {
      case 401:
      case 403:
        return new AppError(
          'invalid_api_key',
          `Auth failed on ${path}`,
          401,
          'Your API key is missing or invalid. Check it in Settings → API.',
          false,
        );
      case 402:
        return new AppError(
          'insufficient_credits',
          `Credits exhausted on ${path}`,
          402,
          'Your API provider account has insufficient credits. Add credits in your provider account.',
          false,
        );
      case 404:
        return new AppError(
          'model_unavailable',
          `Not found on ${path}`,
          404,
          'This model is currently unavailable. It may have been removed — pick another model.',
          false,
        );
      case 410:
        return new AppError(
          'model_unavailable',
          `Model retired on ${path}`,
          410,
          'This model has been retired by the provider. Pick another model.',
          false,
        );
      case 408:
        return AppError.timeout(`Timeout on ${path}`);
      case 429:
        return new AppError(
          'rate_limited',
          `Rate limited on ${path}`,
          429,
          'You are being rate-limited. Wait a moment before trying again.',
          true,
        );
      case 400:
        return new AppError(
          'invalid_request',
          `Bad request on ${path}`,
          400,
          'The generation request was rejected. Some settings may not be supported by this model — adjust them and retry.',
          false,
        );
      default:
        if (status >= 500) {
          return new AppError(
            'provider_error',
            `Provider error ${status} on ${path}`,
            502,
            'The AI provider had a temporary problem. Retrying may help.',
            true,
          );
        }
        return new AppError(
          'request_failed',
          `Request failed (${status}) on ${path}`,
          status,
          'The request could not be completed. Please review your settings and try again.',
          false,
        );
    }
  }
}

export const DEFAULT_USER_MESSAGES: Record<string, string> = {
  missing_api_key: 'No API key is configured for the active provider. Add one in Settings → API.',
  assistant_model_required:
    'Choose an assistant model for the active provider in Settings → Generation.',
  no_image_output:
    'The model did not return an image. Try a different model or rephrase your prompt.',
  no_job_id: 'The video provider did not accept the job. Try again or choose another model.',
  unsupported_parameter:
    'This model does not support one of the selected settings. Adjust the highlighted options.',
  unsupported_value:
    'The selected value is not supported by this model. Choose one of the listed options.',
  invalid_input: 'Some inputs are invalid. Check the highlighted fields.',
  not_found: 'The requested item could not be found.',
  media_too_large: 'The file is too large. Use a file under the size limit.',
  unsupported_media_type: 'This file type is not supported. Use PNG, JPEG, WebP, or GIF.',
  storage_error:
    'Could not save the file to local storage. Check available disk space and permissions.',
  mock_mode: 'Mock mode is enabled — no real API calls are made.',
};

/** Determine if an unknown error is retryable */
export function isRetryableError(err: unknown): boolean {
  if (err instanceof AppError) return err.retryable;
  return false;
}
