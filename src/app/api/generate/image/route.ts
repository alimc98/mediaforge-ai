import { generateImage } from '@/lib/server/service';
import { imageGenerationSchema } from '@/lib/validation/schemas';
import { jsonOk, parseBody, withApiHandler } from '@/lib/server/api-helpers';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * POST /api/generate/image
 * Body: ImageGenerationRequest (validated against model capabilities server-side)
 */
export async function POST(request: Request) {
  return withApiHandler(async () => {
    const input = await parseBody(request, imageGenerationSchema);
    const result = await generateImage(input);
    return jsonOk(result, 201);
  });
}