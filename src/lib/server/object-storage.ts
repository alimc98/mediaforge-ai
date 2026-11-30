import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AppError } from '@/lib/server/errors';

const PRESIGN_TTL_SECONDS = 600;
const RASTER_TYPES: Record<string, { ext: string }> = {
  'image/png': { ext: 'png' },
  'image/jpeg': { ext: 'jpg' },
  'image/webp': { ext: 'webp' },
};

export interface ObjectStorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface UploadedReference {
  key: string;
  url: string;
}

export interface ObjectStorageOps {
  putObject(args: { key: string; body: Buffer; contentType: string }): Promise<unknown>;
  presignGet(args: { key: string; expiresInSeconds: number }): Promise<string>;
  now?: () => Date;
  randomId?: () => string;
}

const REQUIRED_ENV = [
  'ARVAN_S3_ENDPOINT',
  'ARVAN_S3_REGION',
  'ARVAN_S3_BUCKET',
  'ARVAN_S3_ACCESS_KEY',
  'ARVAN_S3_SECRET_KEY',
] as const;

export function deriveRegion(endpoint: string): string | undefined {
  const host = new URL(endpoint).hostname;
  const match = host.match(/\.s3\.([a-z0-9-]+)\.arvanstorage\.ir$/i);
  return match?.[1];
}

export interface StoredObjectStorageSettings {
  endpoint?: string;
  region?: string;
  bucket?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export function resolveObjectStorageConfig(
  env: NodeJS.ProcessEnv,
  stored: StoredObjectStorageSettings,
): ObjectStorageConfig {
  const pick = (envName: (typeof REQUIRED_ENV)[number], fallback: string | undefined) =>
    env[envName]?.trim() || fallback?.trim() || undefined;

  const endpoint = pick('ARVAN_S3_ENDPOINT', stored.endpoint);
  const region =
    pick('ARVAN_S3_REGION', stored.region) ?? (endpoint ? deriveRegion(endpoint) : undefined);
  const bucket = pick('ARVAN_S3_BUCKET', stored.bucket);
  const accessKeyId = pick('ARVAN_S3_ACCESS_KEY', stored.accessKeyId);
  const secretAccessKey = pick('ARVAN_S3_SECRET_KEY', stored.secretAccessKey);

  const values: Array<[(typeof REQUIRED_ENV)[number], string | undefined]> = [
    ['ARVAN_S3_ENDPOINT', endpoint],
    ['ARVAN_S3_REGION', region],
    ['ARVAN_S3_BUCKET', bucket],
    ['ARVAN_S3_ACCESS_KEY', accessKeyId],
    ['ARVAN_S3_SECRET_KEY', secretAccessKey],
  ];
  const missing = values.filter(([, value]) => !value).map(([name]) => name);
  if (missing.length > 0) {
    throw new AppError(
      'storage_not_configured',
      `Object storage is missing: ${missing.join(', ')}`,
      500,
      'Reference image storage is not configured. Fill in the storage settings in Settings → Storage.',
    );
  }
  return {
    endpoint: endpoint!,
    region: region!,
    bucket: bucket!,
    accessKeyId: accessKeyId!,
    secretAccessKey: secretAccessKey!,
  };
}

export function loadObjectStorageConfig(env: NodeJS.ProcessEnv = process.env): ObjectStorageConfig {
  return resolveObjectStorageConfig(env, {});
}

export function storageOpsFor(config: ObjectStorageConfig): ObjectStorageOps {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
  return {
    async putObject({ key, body, contentType }) {
      return client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
      );
    },
    presignGet({ key, expiresInSeconds }) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket: config.bucket, Key: key }), {
        expiresIn: expiresInSeconds,
      });
    },
  };
}

function parseRasterDataUrl(dataUrl: string): { contentType: string; body: Buffer } {
  const match = dataUrl.match(/^data:([a-z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    throw new AppError('invalid_input', 'Reference image is not a valid data URL', 400);
  }
  const contentType = match[1]!.toLowerCase();
  if (!RASTER_TYPES[contentType]) {
    throw new AppError(
      'unsupported_media_type',
      `Reference image type ${contentType} is not supported`,
      400,
      'Upload a PNG, JPEG, or WebP image as the reference.',
    );
  }
  return { contentType, body: Buffer.from(match[2]!, 'base64') };
}

export async function uploadReferenceImage(
  dataUrl: string,
  runId: string,
  ops: ObjectStorageOps = storageOpsFor(loadObjectStorageConfig()),
): Promise<UploadedReference> {
  const { contentType, body } = parseRasterDataUrl(dataUrl);
  const ext = RASTER_TYPES[contentType]!.ext;
  const id = (ops.randomId ?? randomUUID)();
  const key = `references/${runId}/${id}.${ext}`;

  await ops.putObject({ key, body, contentType });
  const url = await ops.presignGet({ key, expiresInSeconds: PRESIGN_TTL_SECONDS });
  return { key, url };
}

export async function deleteReferenceObjects(
  keys: string[],
  ops: { deleteObject(key: string): Promise<unknown> },
): Promise<void> {
  for (const key of keys) {
    await ops.deleteObject(key).catch(() => undefined);
  }
}

export function s3DeleteOps(config: ObjectStorageConfig): {
  deleteObject(key: string): Promise<unknown>;
} {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
  return {
    deleteObject: (key) =>
      client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key })),
  };
}
