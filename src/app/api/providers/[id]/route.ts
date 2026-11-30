import { deleteCustomProvider, updateCustomProvider } from '@/lib/server/custom-provider-service';
import { jsonOk, parseBody, withApiHandler } from '@/lib/server/api-helpers';
import { customProviderParamsSchema, customProviderPatchSchema } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

/** PATCH /api/providers/[id] — update a custom provider definition. */
export async function PATCH(request: Request, context: RouteContext) {
  return withApiHandler(async () => {
    const { id } = customProviderParamsSchema.parse(await context.params);
    const patch = await parseBody(request, customProviderPatchSchema);
    const provider = await updateCustomProvider(id, patch);
    return jsonOk({ provider });
  });
}

/** DELETE /api/providers/[id] — delete an unused custom provider and its scoped state. */
export async function DELETE(_request: Request, context: RouteContext) {
  return withApiHandler(async () => {
    const { id } = customProviderParamsSchema.parse(await context.params);
    await deleteCustomProvider(id);
    return jsonOk({ ok: true as const });
  });
}
