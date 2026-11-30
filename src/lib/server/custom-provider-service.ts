import type {
  CustomProviderInput,
  CustomProviderPatch,
  ProviderDefinition,
} from '@/lib/providers/types';
import { credentialStore } from '@/lib/server/credentials';
import { customProviderRepo, jobRepo, providerModelCacheRepo, settingsRepo } from '@/lib/server/db';
import { AppError } from '@/lib/server/errors';
import { getProviderDefinition } from '@/lib/server/provider-registry';
import { validateCustomBaseUrl } from '@/lib/server/ssrf';

function immutableProviderError(): AppError {
  return new AppError(
    'immutable_provider',
    'Built-in providers cannot be modified',
    400,
    'Built-in API providers cannot be edited or deleted.',
    false,
  );
}

function providerInUseError(): AppError {
  return new AppError(
    'provider_in_use',
    'Provider is active or has active jobs',
    409,
    'Switch to another provider and wait for active jobs to finish before deleting this provider.',
    false,
  );
}

function providerNotFoundError(id: string): AppError {
  return new AppError('not_found', `Custom provider ${id} was not found`, 404, undefined, false);
}

function mutableCustomProvider(id: string): ProviderDefinition {
  const provider = getProviderDefinition(id);
  if (!provider) throw providerNotFoundError(id);
  if (provider.builtIn) throw immutableProviderError();
  return provider;
}

function definitionFor(id: string): ProviderDefinition {
  const provider = getProviderDefinition(id);
  if (!provider) throw providerNotFoundError(id);
  return provider;
}

export async function createCustomProvider(
  input: CustomProviderInput,
): Promise<ProviderDefinition> {
  const baseUrl = await validateCustomBaseUrl(input.baseUrl);
  const created = customProviderRepo.create({ name: input.name, baseUrl });
  return definitionFor(created.id);
}

export async function updateCustomProvider(
  id: string,
  patch: CustomProviderPatch,
): Promise<ProviderDefinition> {
  const current = mutableCustomProvider(id);
  const baseUrl =
    patch.baseUrl === undefined ? undefined : await validateCustomBaseUrl(patch.baseUrl);
  const updated = customProviderRepo.update(id, {
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(baseUrl === undefined ? {} : { baseUrl }),
  });
  if (!updated) throw providerNotFoundError(id);

  if (updated.configVersion !== current.configVersion) {
    providerModelCacheRepo.clear(id);
  }
  return definitionFor(id);
}

export async function deleteCustomProvider(id: string): Promise<void> {
  mutableCustomProvider(id);

  const settings = settingsRepo.get();
  if (settings.activeProviderId === id) throw providerInUseError();

  const hasActiveJobs = jobRepo
    .active()
    .some(
      (job) =>
        (job.providerId === id || job.providerSnapshot?.providerId === id) &&
        (job.status === 'queued' || job.status === 'processing'),
    );
  if (hasActiveJobs) throw providerInUseError();

  credentialStore.removeApiKey(id);
  const providerPreferences = { ...(settings.providerPreferences ?? {}) };
  delete providerPreferences[id];
  settingsRepo.update({ providerPreferences });
  providerModelCacheRepo.clear(id);
  customProviderRepo.delete(id);
}
