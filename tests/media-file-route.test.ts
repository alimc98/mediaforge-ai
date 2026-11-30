import fs from 'fs';
import os from 'os';
import path from 'path';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { MediaAsset } from '@/lib/types';

vi.mock('@/lib/server/db', () => ({
  mediaRepo: { get: vi.fn() },
}));

import { GET as getFile } from '@/app/api/media/[id]/file/route';
import { mediaRepo } from '@/lib/server/db';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
let mediaRoot: string;

function asset(overrides: Partial<MediaAsset>): MediaAsset {
  return {
    id: 'media-image',
    kind: 'image',
    generationId: 'gen-1',
    prompt: 'p',
    model: 'm',
    provider: 'hormouz',
    createdAt: '2026-11-30T00:00:00.000Z',
    settings: {},
    url: '/api/media/media-image/file',
    filePath: 'generated/img-1.png',
    favorite: false,
    ...overrides,
  };
}

function call(id: string) {
  return getFile(new NextRequest(`http://localhost/api/media/${id}/file`), {
    params: Promise.resolve({ id }),
  });
}

beforeEach(() => {
  mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-media-route-'));
  fs.mkdirSync(path.join(mediaRoot, 'generated'), { recursive: true });
  fs.writeFileSync(path.join(mediaRoot, 'generated', 'img-1.png'), PNG);
  vi.stubEnv('MEDIA_STORAGE_PATH', mediaRoot);
  vi.mocked(mediaRepo.get).mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(mediaRoot, { recursive: true, force: true });
});

describe('GET /api/media/[id]/file', () => {
  it('serves the stored file bytes with the MIME type of the stored extension', async () => {
    vi.mocked(mediaRepo.get).mockReturnValue(asset({}));

    const res = await call('media-image');

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);
  });

  it('returns 404 for an unknown media id', async () => {
    vi.mocked(mediaRepo.get).mockReturnValue(undefined);

    const res = await call('missing');

    expect(res.status).toBe(404);
  });

  it('returns 404 and never reads outside the media root for a traversal path', async () => {
    const outside = path.join(path.dirname(mediaRoot), 'secret.txt');
    fs.writeFileSync(outside, 'secret');
    vi.mocked(mediaRepo.get).mockReturnValue(asset({ filePath: '../secret.txt' }));

    const res = await call('media-image');

    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Type')).not.toBe('application/octet-stream');
    expect(await res.text()).not.toContain('secret');
    fs.rmSync(outside, { force: true });
  });

  it('returns 404 when the record exists but its file is missing on disk', async () => {
    vi.mocked(mediaRepo.get).mockReturnValue(asset({ filePath: 'generated/gone.png' }));

    const res = await call('media-image');

    expect(res.status).toBe(404);
  });
});
