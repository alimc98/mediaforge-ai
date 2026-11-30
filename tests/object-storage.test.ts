import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deriveRegion,
  loadObjectStorageConfig,
  resolveObjectStorageConfig,
  uploadReferenceImage,
} from '@/lib/server/object-storage';

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

beforeEach(() => {
  vi.stubEnv('ARVAN_S3_ENDPOINT', 'https://testsik.s3.ir-northwest1.arvanstorage.ir');
  vi.stubEnv('ARVAN_S3_REGION', 'ir-northwest1');
  vi.stubEnv('ARVAN_S3_BUCKET', 'testsik');
  vi.stubEnv('ARVAN_S3_ACCESS_KEY', 'test-access');
  vi.stubEnv('ARVAN_S3_SECRET_KEY', 'test-secret');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('object storage settings from the app', () => {
  it('derives the region from the endpoint host when no region is given', () => {
    expect(deriveRegion('https://testsik.s3.ir-northwest1.arvanstorage.ir')).toBe('ir-northwest1');
  });

  it('builds a config from stored endpoint, bucket, and keys when env is empty', () => {
    const config = resolveObjectStorageConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv, {
      endpoint: 'https://testsik.s3.ir-northwest1.arvanstorage.ir',
      bucket: 'testsik',
      accessKeyId: 'stored-access',
      secretAccessKey: 'stored-secret',
    });

    expect(config).toEqual({
      endpoint: 'https://testsik.s3.ir-northwest1.arvanstorage.ir',
      region: 'ir-northwest1',
      bucket: 'testsik',
      accessKeyId: 'stored-access',
      secretAccessKey: 'stored-secret',
    });
  });

  it('lets environment variables override stored settings', () => {
    const config = resolveObjectStorageConfig(
      { ARVAN_S3_BUCKET: 'env-bucket' } as unknown as NodeJS.ProcessEnv,
      {
        endpoint: 'https://testsik.s3.ir-northwest1.arvanstorage.ir',
        bucket: 'stored-bucket',
        accessKeyId: 'stored-access',
        secretAccessKey: 'stored-secret',
      },
    );

    expect(config.bucket).toBe('env-bucket');
  });
});

describe('object storage config', () => {
  it('reads all required Arvan settings from the environment', () => {
    expect(loadObjectStorageConfig()).toEqual({
      endpoint: 'https://testsik.s3.ir-northwest1.arvanstorage.ir',
      region: 'ir-northwest1',
      bucket: 'testsik',
      accessKeyId: 'test-access',
      secretAccessKey: 'test-secret',
    });
  });

  it('fails closed when any required setting is missing', () => {
    vi.stubEnv('ARVAN_S3_SECRET_KEY', '');

    expect(() => loadObjectStorageConfig()).toThrow(/ARVAN_S3_SECRET_KEY/);
  });
});

describe('uploadReferenceImage', () => {
  it('rejects a data URL that is not a supported raster image', async () => {
    await expect(
      uploadReferenceImage('data:image/svg+xml;base64,PHN2Zy8+', 'run-1'),
    ).rejects.toMatchObject({ code: 'unsupported_media_type' });
  });

  it('rejects a malformed data URL', async () => {
    await expect(uploadReferenceImage('not-a-data-url', 'run-1')).rejects.toMatchObject({
      code: 'invalid_input',
    });
  });

  it('returns a key and a presigned https URL for a valid PNG', async () => {
    const put = vi.fn().mockResolvedValue({});
    const presign = vi.fn().mockResolvedValue('https://testsik.s3.example/signed');

    const result = await uploadReferenceImage(PNG_DATA_URL, 'run-1', {
      putObject: put,
      presignGet: presign,
      now: () => new Date('2026-11-30T12:00:00Z'),
      randomId: () => 'abc123',
    });

    expect(result.url).toBe('https://testsik.s3.example/signed');
    expect(result.key).toBe('references/run-1/abc123.png');
    expect(put).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'references/run-1/abc123.png', contentType: 'image/png' }),
    );
    expect(presign).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'references/run-1/abc123.png', expiresInSeconds: 600 }),
    );
  });
});
