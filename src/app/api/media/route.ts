import { NextRequest } from 'next/server';
import { mediaRepo } from '@/lib/server/db';
import { jsonOk, withApiHandler } from '@/lib/server/api-helpers';
import { AppError } from '@/lib/server/errors';

export const dynamic = 'force-dynamic';

/**
 * GET /api/media — list media assets with optional filtering.
 */
export async function GET(request: NextRequest) {
  return withApiHandler(async () => {
    const filter = request.nextUrl.searchParams.get('filter') ?? 'all';
    const search = request.nextUrl.searchParams.get('search') ?? '';
    const collection = request.nextUrl.searchParams.get('collection') ?? '';

    let media = mediaRepo.list();

    // Filter by kind
    if (filter === 'images') media = media.filter((m) => m.kind === 'image');
    else if (filter === 'videos') media = media.filter((m) => m.kind === 'video');

    // Filter by collection
    if (collection && collection !== 'all') {
      media = media.filter((m) => m.collectionId === collection);
    }

    // Search by prompt or model
    if (search) {
      const q = search.toLowerCase();
      media = media.filter(
        (m) =>
          m.prompt.toLowerCase().includes(q) ||
          m.model.toLowerCase().includes(q) ||
          (m.provider?.toLowerCase().includes(q) ?? false),
      );
    }

    // Sort by newest first
    media.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return jsonOk({ media });
  });
}

/**
 * PATCH /api/media/:id — update a media asset (favorite, collection).
 */
export async function PATCH(request: NextRequest) {
  return withApiHandler(async () => {
    const id = request.nextUrl.pathname.split('/').pop();
    if (!id) throw new AppError('invalid_input', 'Missing media ID', 400);

    const body = await request.json();
    const media = mediaRepo.get(id);
    if (!media) throw new AppError('not_found', 'Media not found', 404);

    const updated = mediaRepo.update(id, body);
    return jsonOk({ media: updated });
  });
}

/**
 * DELETE /api/media/:id — delete a media asset.
 * DELETE /api/media?all=1 — delete all media.
 */
export async function DELETE(request: NextRequest) {
  return withApiHandler(async () => {
    const { searchParams } = new URL(request.url);
    const id = request.nextUrl.pathname.split('/').pop();

    if (searchParams.get('all') === '1') {
      mediaRepo.clearMetadata();
      return jsonOk({ ok: true });
    }

    if (!id) throw new AppError('invalid_input', 'Missing media ID', 400);

    mediaRepo.delete(id);
    return jsonOk({ ok: true });
  });
}