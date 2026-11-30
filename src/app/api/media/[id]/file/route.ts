import path from 'path';
import { NextRequest } from 'next/server';
import { mediaRepo } from '@/lib/server/db';
import { mediaStorage } from '@/lib/server/media-storage';
import { AppError } from '@/lib/server/errors';
import { withApiHandler } from '@/lib/server/api-helpers';

export const dynamic = 'force-dynamic';

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

/**
 * GET /api/media/:id/file — serve the stored bytes of a generated asset.
 * Generation services record this URL on every asset; the file itself
 * is resolved through the record's relative path inside the media root.
 */
export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return withApiHandler(async () => {
    const { id } = await context.params;
    const asset = mediaRepo.get(id);
    if (!asset || asset.deletedAt) {
      throw new AppError('not_found', `Media ${id} not found`, 404);
    }

    const buffer = await mediaStorage.getMediaBuffer(asset.filePath);
    const ext = path.extname(asset.filePath).slice(1).toLowerCase();
    const contentType = MIME_BY_EXT[ext] ?? 'application/octet-stream';

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(buffer.length),
        'Cache-Control': 'private, max-age=86400',
      },
    });
  });
}
