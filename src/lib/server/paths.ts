/**
 * Server-side filesystem paths.
 *
 * Centralizes where MediaForge stores its data and media so that:
 *  - web deployments use project-local directories
 *  - the Electron desktop build can override with userData paths
 *    (via MEDIAFORGE_DATA_DIR / MEDIAFORGE_MEDIA_DIR env vars set by the
 *    Electron main process)
 *  - users can override via DATA_DIR / MEDIA_STORAGE_PATH env vars
 *
 * All path-traversal-sensitive operations must resolve paths through here.
 */
import fs from 'fs';
import path from 'path';

function projectRoot(): string {
  // In Next.js server runtime, process.cwd() is the project root.
  return process.cwd();
}

export function getDataDir(): string {
  const configured =
    process.env.MEDIAFORGE_DATA_DIR ?? process.env.DATA_DIR ?? path.join(projectRoot(), '.data');
  fs.mkdirSync(configured, { recursive: true });
  return configured;
}

export function getMediaDir(): string {
  const configured =
    process.env.MEDIAFORGE_MEDIA_DIR ??
    process.env.MEDIA_STORAGE_PATH ??
    path.join(projectRoot(), 'media');
  fs.mkdirSync(configured, { recursive: true });
  return configured;
}

export function isMockMode(): boolean {
  return process.env.MOCK_AI === 'true' || process.env.MOCK_AI === '1';
}

/**
 * Safely resolve a user-influenced relative path inside a base directory.
 * Throws on any attempt to escape the base directory (path traversal).
 */
export function safeJoin(base: string, relative: string): string {
  const resolved = path.resolve(base, relative);
  const normalizedBase = path.resolve(base);
  if (!resolved.startsWith(normalizedBase + path.sep) && resolved !== normalizedBase) {
    throw new Error('Path traversal detected');
  }
  return resolved;
}

/** Sanitize a filename: strip directories, dangerous chars, limit length. */
export function sanitizeFilename(name: string): string {
  const base = path.basename(name);
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_{2,}/g, '_');
  return cleaned.slice(0, 120) || 'file';
}