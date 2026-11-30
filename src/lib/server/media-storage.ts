/**
 * MediaStorage — storage abstraction for generated media.
 *
 * The default implementation writes to the local filesystem (desktop and
 * self-hosted web). The interface is intentionally provider-agnostic so a
 * cloud storage adapter (S3/R2) can be added for hosted deployments.
 *
 * Thumbnails: without native image dependencies, the default adapter serves
 * the original file as its own thumbnail (browsers lazy-load efficiently).
 * A sharp-based adapter can implement createThumbnail() later without
 * changing callers.
 */
import fs from 'fs';
import path from 'path';
import { getMediaDir, safeJoin, sanitizeFilename } from '@/lib/server/paths';
import { AppError } from '@/lib/server/errors';
import { logger } from '@/lib/server/logger';

export interface SavedMedia {
  /** relative path inside the media root */
  filePath: string;
  size: number;
}

export interface MediaStorage {
  saveImage(data: Buffer, ext: string): Promise<SavedMedia>;
  saveVideo(data: Buffer): Promise<SavedMedia>;
  saveFromDataUrl(dataUrl: string): Promise<SavedMedia>;
  deleteMedia(filePath: string): Promise<void>;
  getMediaBuffer(filePath: string): Promise<Buffer>;
  getMediaPath(filePath: string): string;
  createThumbnail(filePath: string): Promise<string | undefined>;
  clearCache(): Promise<void>;
}

const RASTER_EXTENSIONS: Record<string, string> = {
  png: 'png',
  jpeg: 'jpg',
  webp: 'webp',
  gif: 'gif',
};

function rasterExtFromDataUrl(dataUrl: string): string {
  const m = dataUrl.match(/^data:image\/([a-z0-9+.-]+);/i);
  const ext = m ? RASTER_EXTENSIONS[m[1]!.toLowerCase()] : undefined;
  if (!ext) {
    throw new AppError(
      'unsupported_media_type',
      'Only PNG, JPEG, WebP, or GIF images can be saved',
      502,
      'The AI provider returned an unsupported image. Use PNG, JPEG, or WebP.',
    );
  }
  return ext;
}

class LocalMediaStorage implements MediaStorage {
  async saveImage(data: Buffer, ext: string): Promise<SavedMedia> {
    return this.write(
      data,
      `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${sanitizeFilename(ext)}`,
    );
  }

  async saveVideo(data: Buffer): Promise<SavedMedia> {
    return this.write(data, `vid-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`);
  }

  async saveFromDataUrl(dataUrl: string): Promise<SavedMedia> {
    const commaIdx = dataUrl.indexOf(',');
    if (!dataUrl.startsWith('data:') || commaIdx === -1) {
      throw new AppError('invalid_input', 'Invalid data URL', 400);
    }
    const base64 = dataUrl.slice(commaIdx + 1);
    const buf = Buffer.from(base64, 'base64');
    if (buf.length === 0) throw new AppError('invalid_input', 'Empty image data', 400);
    const ext = rasterExtFromDataUrl(dataUrl);
    return this.write(buf, `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`);
  }

  private async write(data: Buffer, filename: string): Promise<SavedMedia> {
    try {
      const root = getMediaDir();
      const rel = path.join('generated', filename);
      const abs = safeJoin(root, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, data);
      logger.info('media.saved', { filename, size: data.length });
      return { filePath: rel, size: data.length };
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        'storage_error',
        `Failed to write media: ${err instanceof Error ? err.message : 'unknown'}`,
        500,
      );
    }
  }

  async deleteMedia(filePath: string): Promise<void> {
    try {
      const abs = safeJoin(getMediaDir(), filePath);
      fs.rmSync(abs, { force: true });
    } catch {
      // best-effort deletion
    }
  }

  async getMediaBuffer(filePath: string): Promise<Buffer> {
    try {
      const abs = safeJoin(getMediaDir(), filePath);
      return fs.readFileSync(abs);
    } catch {
      throw new AppError('not_found', 'Media file not found', 404);
    }
  }

  getMediaPath(filePath: string): string {
    return safeJoin(getMediaDir(), filePath);
  }

  /**
   * Default thumbnail strategy: reuse the original file. Grids use lazy
   * loading; a sharp-based adapter can downscale here later.
   */
  async createThumbnail(filePath: string): Promise<string | undefined> {
    return filePath;
  }

  async clearCache(): Promise<void> {
    // No derived cache in the default adapter — nothing to clear.
  }
}

export const mediaStorage: MediaStorage = new LocalMediaStorage();

/** Parse a data URL into a Buffer (for uploaded reference images). */
export function dataUrlToBuffer(dataUrl: string): { buffer: Buffer; mime: string } {
  const m = dataUrl.match(/^data:([a-z0-9./+-]+);base64,(.+)$/i);
  if (!m) throw new AppError('invalid_input', 'Invalid data URL', 400);
  return { mime: m[1]!, buffer: Buffer.from(m[2]!, 'base64') };
}
