import type { QueryClient } from '@tanstack/react-query';
import { api, isProviderChangedError } from '@/lib/client/api';
import { toast } from '@/stores/toast-store';

/** Reconcile a stale provider snapshot and surface actionable feedback once. */
export function reconcileProviderChanged(
  queryClient: QueryClient,
  error: unknown,
  errorTitle: string,
): boolean {
  if (!isProviderChangedError(error)) return false;
  void queryClient.invalidateQueries({ queryKey: ['settings'] });
  toast.error(errorTitle, error.userMessage);
  return true;
}

/** Provider-bound catalog query used by every provider-scoped query key. */
export async function getProviderModels(
  queryClient: QueryClient,
  providerId: string,
  errorTitle: string,
): Promise<Awaited<ReturnType<typeof api.getModels>>> {
  try {
    return await api.getModels(false, providerId);
  } catch (error) {
    reconcileProviderChanged(queryClient, error, errorTitle);
    throw error;
  }
}
