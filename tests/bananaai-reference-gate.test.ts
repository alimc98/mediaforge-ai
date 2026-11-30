import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/server/errors';

const mocks = vi.hoisted(() => ({
  uploadReferenceImage: vi.fn(),
  generateImage: vi.fn(),
  createGeneration: vi.fn(),
  s3DeleteOps: vi.fn(() => ({ deleteObject: vi.fn() })),
  storageOpsFor: vi.fn(() => ({})),
  loadObjectStorageConfig: vi.fn(() => ({})),
  loadArvanStorageConfig: vi.fn(() => ({})),
  deleteReferenceObjects: vi.fn(async () => undefined),
}));

vi.mock('@/lib/server/object-storage', () => ({
  uploadReferenceImage: mocks.uploadReferenceImage,
  deleteReferenceObjects: mocks.deleteReferenceObjects,
  loadObjectStorageConfig: mocks.loadObjectStorageConfig,
  storageOpsFor: mocks.storageOpsFor,
  s3DeleteOps: mocks.s3DeleteOps,
}));

vi.mock('@/lib/server/storage-settings', () => ({
  loadArvanStorageConfig: mocks.loadArvanStorageConfig,
}));

import { uploadBananaAiReferences } from '@/lib/server/service';

describe('video reference upload happens before any job or generation exists', () => {
  it('creates no video generation when the first-frame upload fails', async () => {
    mocks.uploadReferenceImage.mockRejectedValueOnce(
      new AppError('storage_not_configured', 'ARVAN_S3_BUCKET is not set', 500),
    );
    const { createVideoJob } = await import('@/lib/server/service');
    const repo = await import('@/lib/server/db');
    const before = repo.generationRepo.list().length;

    await expect(
      createVideoJob({
        model: 'grok-imagine-video',
        prompt: 'orbit the product',
        firstFrame: { url: 'data:image/png;base64,AAAA' },
      } as never),
    ).rejects.toMatchObject({ code: 'storage_not_configured' });

    expect(repo.generationRepo.list().length).toBe(before);
  });
});

describe('reference upload happens before any generation record exists', () => {
  it('does not create a generation or prompt history when storage is not configured', async () => {
    mocks.uploadReferenceImage.mockRejectedValueOnce(
      new AppError('storage_not_configured', 'ARVAN_S3_BUCKET is not set', 500),
    );
    const { generateImage } = await import('@/lib/server/service');
    const repo = await import('@/lib/server/db');
    const before = repo.generationRepo.list().length;

    await expect(
      generateImage({
        model: 'nano-banana-2',
        prompt: 'a cat',
        referenceImages: [{ url: 'data:image/png;base64,AAAA' }],
      } as never),
    ).rejects.toMatchObject({ code: 'storage_not_configured' });

    expect(repo.generationRepo.list().length).toBe(before);
  });
});

beforeEach(() => {
  mocks.uploadReferenceImage.mockReset();
  mocks.generateImage.mockReset();
  mocks.createGeneration.mockReset();
});

describe('BananaAI reference upload gate', () => {
  it('propagates an Arvan upload failure instead of returning a partial reference list', async () => {
    mocks.uploadReferenceImage
      .mockResolvedValueOnce({ key: 'references/r/1.png', url: 'https://signed/1' })
      .mockRejectedValueOnce(new AppError('storage_error', 'upload failed', 500));

    const uploaded: string[] = [];
    await expect(
      uploadBananaAiReferences(
        [{ url: 'data:image/png;base64,AAAA' }, { url: 'data:image/png;base64,BBBB' }],
        'run-1',
        uploaded,
      ),
    ).rejects.toMatchObject({ code: 'storage_error' });

    expect(uploaded).toEqual(['references/r/1.png']);
  });

  it('returns one presigned URL per reference when every upload succeeds', async () => {
    mocks.uploadReferenceImage
      .mockResolvedValueOnce({ key: 'references/r/1.png', url: 'https://signed/1' })
      .mockResolvedValueOnce({ key: 'references/r/2.png', url: 'https://signed/2' });

    const uploaded: string[] = [];
    const urls = await uploadBananaAiReferences(
      [{ url: 'data:image/png;base64,AAAA' }, { url: 'data:image/png;base64,BBBB' }],
      'run-1',
      uploaded,
    );

    expect(urls).toEqual(['https://signed/1', 'https://signed/2']);
    expect(uploaded).toEqual(['references/r/1.png', 'references/r/2.png']);
  });
});
