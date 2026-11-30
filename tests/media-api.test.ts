import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { MediaAsset } from '@/lib/types';

vi.mock('@/lib/server/db', () => ({
  mediaRepo: {
    list: vi.fn(),
    get: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    clearMetadata: vi.fn(),
  },
}));

import { DELETE as deleteMedia, GET as getMedia } from '@/app/api/media/route';
import { mediaRepo } from '@/lib/server/db';

const image: MediaAsset = {
  id: 'media-image',
  kind: 'image',
  generationId: 'generation-image',
  prompt: 'A quiet forest',
  model: 'image-model',
  provider: 'openrouter',
  createdAt: '2026-11-29T10:00:00.000Z',
  settings: {},
  url: '/api/media/media-image/file',
  filePath: 'image.png',
  favorite: false,
};

const video: MediaAsset = {
  ...image,
  id: 'media-video',
  kind: 'video',
  generationId: 'generation-video',
  prompt: 'A moving river',
  model: 'video-model',
  url: '/api/media/media-video/file',
  filePath: 'video.mp4',
};

describe('/api/media', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('filters assets by their media kind', async () => {
    vi.mocked(mediaRepo.list).mockReturnValue([video, image]);

    const response = await getMedia(new NextRequest('http://localhost/api/media?filter=images'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.media.map((asset: MediaAsset) => asset.id)).toEqual(['media-image']);
  });

  it('clears media metadata when all=1', async () => {
    const response = await deleteMedia(
      new NextRequest('http://localhost/api/media?all=1', { method: 'DELETE' }),
    );

    expect(response.status).toBe(200);
    expect(mediaRepo.clearMetadata).toHaveBeenCalledOnce();
  });
});
