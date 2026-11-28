/**
 * Structured logger.
 *
 * Rules:
 *  - Never log API keys, authorization headers, or credential material.
 *  - Redacts any key whose name matches sensitive patterns.
 *  - Designed so a transport (Sentry / OpenTelemetry) can be attached later
 *    without changing call sites.
 */

type Level = 'debug' | 'info' | 'warn' | 'error';

interface LogEntry {
  ts: string;
  level: Level;
  operation: string;
  [key: string]: unknown;
}

const SENSITIVE_PATTERNS = [/key/i, /token/i, /secret/i, /authorization/i, /password/i, /credential/i];

function looksLikeApiKey(value: string): boolean {
  return typeof value === 'string' && /sk-(or|ant|proj)?-?[A-Za-z0-9_-]{16,}/.test(value);
}

function redact(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_PATTERNS.some((p) => p.test(k))) {
      out[k] = '[REDACTED]';
    } else if (looksLikeApiKey(v as string)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = v;
    }
  }
  return out;
}

function emit(level: Level, operation: string, meta: Record<string, unknown> = {}): void {
  const entry: LogEntry = {
    ts: new Date().toISOString(),
    level,
    operation,
    ...redact(meta),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (operation: string, meta?: Record<string, unknown>) => {
    if (process.env.NODE_ENV === 'development') emit('debug', operation, meta);
  },
  info: (operation: string, meta?: Record<string, unknown>) => emit('info', operation, meta),
  warn: (operation: string, meta?: Record<string, unknown>) => emit('warn', operation, meta),
  error: (operation: string, meta?: Record<string, unknown>) => emit('error', operation, meta),
};