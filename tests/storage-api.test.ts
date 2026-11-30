import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetDbCacheForTests } from '@/lib/server/db';
import { PUT, GET } from '@/app/api/storage/route';

let dataDir: string;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediaforge-storage-api-'));
  vi.stubEnv('DATA_DIR', dataDir);
  vi.stubEnv('MEDIAFORGE_DATA_DIR', dataDir);
  vi.stubEnv('CREDENTIAL_SECRET', 'test-credential-secret');
  _resetDbCacheForTests();
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  _resetDbCacheForTests();
});

function put(body: unknown): Request {
  return new Request('http://localhost/api/storage', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('storage settings API', () => {
  it('saves endpoint and bucket, derives the region, and never returns secret keys', async () => {
    const res = await PUT(
      put({
        endpoint: 'https://testsik.s3.ir-northwest1.arvanstorage.ir',
        bucket: 'testsik',
        accessKey: 'AKIA-TEST-ACCESS-0001',
        secretKey: 'SECRET-TEST-VALUE-0001',
      }),
    );
    const text = await res.text();
    const body = JSON.parse(text);

    expect(res.status).toBe(200);
    expect(body.storage).toMatchObject({
      endpoint: 'https://testsik.s3.ir-northwest1.arvanstorage.ir',
      bucket: 'testsik',
      region: 'ir-northwest1',
      configured: true,
    });
    expect(text).not.toContain('AKIA-TEST-ACCESS-0001');
    expect(text).not.toContain('SECRET-TEST-VALUE-0001');
  });

  it('keeps the stored secret when a later save leaves the secret fields empty', async () => {
    await PUT(
      put({
        endpoint: 'https://testsik.s3.ir-northwest1.arvanstorage.ir',
        bucket: 'testsik',
        accessKey: 'AKIA-TEST-ACCESS-0002',
        secretKey: 'SECRET-TEST-VALUE-0002',
      }),
    );
    const res = await PUT(
      put({
        endpoint: 'https://testsik.s3.ir-northwest1.arvanstorage.ir',
        bucket: 'testsik-2',
      }),
    );
    const body = await res.json();

    expect(body.storage.bucket).toBe('testsik-2');
    expect(body.storage.configured).toBe(true);
  });

  it('rejects a non-https endpoint before saving anything', async () => {
    const res = await PUT(put({ endpoint: 'http://testsik.example.com', bucket: 'testsik' }));

    expect(res.status).toBe(400);
  });

  it('GET reports not configured until the keys are saved', async () => {
    const res = await GET();
    const body = await res.json();

    expect(body.storage.configured).toBe(false);
    expect(body.storage.secretKeyHint).toBeNull();
  });
});
