import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mediaStorage } from '@/lib/server/media-storage';

let mediaDir: string;

beforeEach(() => {
  mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediaforge-storage-'));
  vi.stubEnv('MEDIA_STORAGE_PATH', mediaDir);
});

afterEach(() => {
  fs.rmSync(mediaDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe('media storage raster-only saves', () => {
  it.each([
    'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+',
    'data:text/html;base64,PGgxPng8L2gxPg==',
  ])('rejects non-raster data URL %s without writing to disk', async (dataUrl) => {
    await expect(mediaStorage.saveFromDataUrl(dataUrl)).rejects.toMatchObject({
      code: 'unsupported_media_type',
    });
    expect(fs.readdirSync(mediaDir)).toEqual([]);
  });

  it('still saves PNG data URLs', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
    const saved = await mediaStorage.saveFromDataUrl(`data:image/png;base64,${png}`);

    expect(saved.filePath).toMatch(/\.png$/);
  });
});
