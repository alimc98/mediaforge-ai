import { NextRequest } from 'next/server';
import { generationRepo, mediaRepo, promptRepo, settingsRepo, usageRepo } from '@/lib/server/db';
import { withApiHandler } from '@/lib/server/api-helpers';

export const dynamic = 'force-dynamic';

/**
 * GET /api/export — export all metadata as a JSON project file.
 * Contains NO credentials and NO binary media.
 */
export async function GET(_request: NextRequest) {
  return withApiHandler(async () => {
    const payload = {
      app: 'MediaForge AI',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: settingsRepo.get(),
      generations: generationRepo.list(),
      media: mediaRepo.list({ includeDeleted: true }),
      prompts: promptRepo.list(),
      usage: usageRepo.list(),
    };
    return new Response(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="mediaforge-export-${Date.now()}.json"`,
      },
    });
  });
}