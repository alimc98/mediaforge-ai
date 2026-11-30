import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import ModelsPage from '@/app/models/page';
import SettingsPage from '@/app/settings/page';
import { ModelSelector } from '@/components/create/model-selector';
import { toast } from '@/stores/toast-store';
import {
  deferred,
  makeCapability,
  makeSettings,
  providerDefinitions,
} from './helpers/provider-fixtures';
import type { AppSettings, ModelsSyncMeta } from '@/lib/types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  });
}

function renderWithQuery(client: QueryClient, children: React.ReactNode) {
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider>{children}</I18nProvider>
    </QueryClientProvider>,
  );
}

function catalog(providerId: string) {
  return {
    providerId,
    mockMode: true,
    fetchedAt: '2026-11-29T00:00:00.000Z',
    lastSync: null,
    count: 1,
    capabilities: [
      makeCapability(
        `${providerId}/image`,
        `${providerId === 'apx24' ? 'APX' : 'OpenRouter'} catalog model`,
      ),
    ],
  };
}

function mockSettings(settings = makeSettings()) {
  vi.spyOn(api, 'getSettings').mockResolvedValue({ settings, mockMode: true });
  vi.spyOn(api, 'getProviders').mockResolvedValue({
    providers: providerDefinitions.map((provider) => ({
      ...provider,
      active: provider.id === settings.activeProviderId,
      keyState: { status: 'not-configured' as const },
    })),
    activeProviderId: settings.activeProviderId,
    mockMode: true,
  });
  vi.spyOn(api, 'getApiKeyState').mockResolvedValue({
    state: { status: 'not-configured' },
    mockMode: true,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('provider-scoped catalog behavior', () => {
  it('labels the Models page and each model card with the owning gateway, not the model vendor', async () => {
    const qc = makeQueryClient();
    mockSettings(makeSettings({ activeProviderId: 'apx24' }));
    vi.spyOn(api, 'getModels').mockResolvedValue(catalog('apx24'));
    renderWithQuery(qc, <ModelsPage />);

    expect(await screen.findByText('APX catalog model')).toBeVisible();
    const header = screen.getByText('Provider', { exact: false, selector: 'p' });
    expect(header).toHaveTextContent('Provider: APX24');
    expect(screen.getByText(/Belongs to APX24/)).toBeVisible();
    expect(screen.getByText(/APX24 · vendor/)).toBeVisible();
  });

  it('names the owning gateway in the Create model picker, separate from the model vendor', async () => {
    const qc = makeQueryClient();
    mockSettings(makeSettings({ activeProviderId: 'apx24' }));
    vi.spyOn(api, 'getModels').mockResolvedValue(catalog('apx24'));
    renderWithQuery(qc, <ModelSelector providerId="apx24" value={undefined} onChange={() => {}} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Select a model' }));
    expect(await screen.findByText('APX catalog model')).toBeVisible();
    expect(screen.getByText(/Belongs to APX24/)).toBeVisible();
  });

  it('requests and renders the provider represented by each selector key', async () => {
    const qc = makeQueryClient();
    vi.spyOn(api, 'getModels').mockImplementation(async (_refresh, expectedProviderId) =>
      catalog(expectedProviderId ?? 'openrouter'),
    );
    const view = renderWithQuery(
      qc,
      <ModelSelector providerId="openrouter" value={undefined} onChange={() => {}} />,
    );

    await waitFor(() => expect(api.getModels).toHaveBeenCalledWith(false, 'openrouter'));
    fireEvent.click(screen.getByRole('button', { name: 'Select a model' }));
    expect(await screen.findByText('OpenRouter catalog model')).toBeVisible();

    view.rerender(
      <QueryClientProvider client={qc}>
        <I18nProvider>
          <ModelSelector providerId="apx24" value={undefined} onChange={() => {}} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(api.getModels).toHaveBeenCalledWith(false, 'apx24'));
    expect(await screen.findByText('APX catalog model')).toBeVisible();
    expect(qc.getQueryData(['models', 'openrouter'])).toMatchObject({ providerId: 'openrouter' });
    expect(qc.getQueryData(['models', 'apx24'])).toMatchObject({ providerId: 'apx24' });
  });

  it('does not cache a delayed B response under A and reconciles Settings', async () => {
    const qc = makeQueryClient();
    mockSettings();
    const invalidate = vi.spyOn(qc, 'invalidateQueries');
    const errorToast = vi.spyOn(toast, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(catalog('apx24')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    renderWithQuery(qc, <ModelsPage />);

    await waitFor(() => expect(qc.getQueryState(['models', 'openrouter'])?.status).toBe('error'));
    expect(qc.getQueryData(['models', 'openrouter'])).toBeUndefined();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['settings'] });
    expect(errorToast).toHaveBeenCalledWith(
      'Something went wrong',
      expect.stringMatching(/provider|Settings/i),
    );
  });

  it('applies a mid-refresh provider switch result to the operation provider key only', async () => {
    const qc = makeQueryClient();
    const initial = makeSettings();
    mockSettings(initial);
    const refresh = deferred<ReturnType<typeof catalog>>();
    vi.spyOn(api, 'getModels').mockImplementation(async (isRefresh, expectedProviderId) => {
      if (isRefresh) return refresh.promise;
      return catalog(expectedProviderId ?? initial.activeProviderId);
    });
    renderWithQuery(qc, <ModelsPage />);

    await screen.findByText('OpenRouter catalog model');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh catalog' }));
    await waitFor(() => expect(api.getModels).toHaveBeenCalledWith(true, 'openrouter'));

    const switched = { ...initial, activeProviderId: 'apx24' };
    qc.setQueryData(['settings'], { settings: switched, mockMode: true });
    await screen.findByText('APX catalog model');
    const apxCache = qc.getQueryData(['models', 'apx24']);

    refresh.resolve(catalog('openrouter'));

    await waitFor(() =>
      expect(qc.getQueryData(['models', 'openrouter'])).toMatchObject({
        providerId: 'openrouter',
        fetchedAt: '2026-11-29T00:00:00.000Z',
      }),
    );
    expect(qc.getQueryData(['models', 'apx24'])).toEqual(apxCache);
  });

  it('invalidates the provider returned by a sync even when Settings switches mid-sync', async () => {
    const qc = makeQueryClient();
    const initial = makeSettings();
    mockSettings(initial);
    vi.spyOn(api, 'getModels').mockImplementation(async (_refresh, expectedProviderId) =>
      catalog(expectedProviderId ?? initial.activeProviderId),
    );
    const sync = deferred<{
      providerId: string;
      sync: ModelsSyncMeta;
      previous: null;
    }>();
    vi.spyOn(api, 'syncModels').mockReturnValue(sync.promise);
    renderWithQuery(qc, <SettingsPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Models' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Update Models' }));
    await waitFor(() => expect(api.syncModels).toHaveBeenCalledWith('openrouter'));

    qc.setQueryData(['settings'], {
      settings: { ...initial, activeProviderId: 'apx24' },
      mockMode: true,
    });
    const invalidate = vi.spyOn(qc, 'invalidateQueries');
    sync.resolve({
      providerId: 'openrouter',
      sync: {
        syncedAt: '2026-11-29T00:00:00.000Z',
        imageCount: 1,
        videoCount: 0,
        chatCount: 0,
        durationMs: 1,
        trigger: 'manual',
      },
      previous: null,
    });

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['models', 'openrouter'], exact: true }),
    );
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['models', 'apx24'], exact: true });
  });
});
