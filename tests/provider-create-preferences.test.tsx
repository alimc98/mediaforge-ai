import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n';
import { api, ClientApiError } from '@/lib/client/api';
import CreatePage from '@/app/create/page';
import SettingsPage from '@/app/settings/page';
import { toast } from '@/stores/toast-store';
import { deferred, makeCapability, makeSettings } from './helpers/provider-fixtures';
import type { AppSettings } from '@/lib/types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  });
}

function mockCatalog(settings: AppSettings) {
  vi.spyOn(api, 'getSettings').mockResolvedValue({ settings, mockMode: true });
  vi.spyOn(api, 'getApiKeyState').mockResolvedValue({
    state: { status: 'configured', hint: 'mock' },
    mockMode: true,
  });
  vi.spyOn(api, 'getModels').mockResolvedValue({
    providerId: settings.activeProviderId,
    mockMode: true,
    fetchedAt: '2026-11-29T00:00:00.000Z',
    lastSync: null,
    count: 4,
    capabilities: [
      makeCapability('vendor/image-old', 'Image Old'),
      makeCapability('vendor/image-new', 'Image New'),
      makeCapability('vendor/video-old', 'Video Old', 'text-to-video'),
      makeCapability('vendor/video-new', 'Video New', 'text-to-video'),
    ],
  });
}

function renderCreate(settings: AppSettings) {
  mockCatalog(settings);
  const qc = makeQueryClient();
  const view = render(
    <QueryClientProvider client={qc}>
      <I18nProvider>
        <CreatePage />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return { qc, ...view };
}

async function selectModel(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Select a model' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: new RegExp(name) }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('partial, ordered Create preferences', () => {
  it('interleaves image, video, and assistant writes without stale sibling overwrites', async () => {
    const initial = makeSettings();
    mockCatalog(initial);
    vi.spyOn(api, 'getProviders').mockResolvedValue({
      providers: [],
      activeProviderId: initial.activeProviderId,
      mockMode: true,
    });
    const writes: Array<{
      patch: Partial<AppSettings>;
      deferred: ReturnType<typeof deferred<{ settings: AppSettings }>>;
    }> = [];
    vi.spyOn(api, 'patchSettings').mockImplementation((patch) => {
      const pending = deferred<{ settings: AppSettings }>();
      writes.push({ patch, deferred: pending });
      return pending.promise;
    });
    const qc = makeQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <I18nProvider>
          <CreatePage />
          <SettingsPage />
        </I18nProvider>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Select a model' })).toHaveTextContent('Image Old'),
    );
    await selectModel('Image New');
    fireEvent.click(screen.getByRole('button', { name: 'Text → Video' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Select a model' })).toHaveTextContent('Video Old'),
    );
    await selectModel('Video New');
    fireEvent.click(await screen.findByRole('button', { name: 'Generation' }));
    fireEvent.change(await screen.findByDisplayValue('vendor/assistant-old'), {
      target: { value: 'vendor/assistant-new' },
    });

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.patch).toEqual({
      providerPreferences: { openrouter: { defaultImageModel: 'vendor/image-new' } },
    });

    const afterImage = makeSettings({
      providerPreferences: {
        ...initial.providerPreferences,
        openrouter: {
          ...(initial.providerPreferences.openrouter ?? {}),
          defaultImageModel: 'vendor/image-new',
        },
      },
    });
    writes[0]!.deferred.resolve({ settings: afterImage });
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]!.patch).toEqual({
      providerPreferences: { openrouter: { defaultVideoModel: 'vendor/video-new' } },
    });

    const afterVideo = makeSettings({
      providerPreferences: {
        ...afterImage.providerPreferences,
        openrouter: {
          ...(afterImage.providerPreferences.openrouter ?? {}),
          defaultVideoModel: 'vendor/video-new',
        },
      },
    });
    writes[1]!.deferred.resolve({ settings: afterVideo });
    await waitFor(() => expect(writes).toHaveLength(3));
    expect(writes[2]!.patch).toEqual({
      providerPreferences: { openrouter: { assistantModel: 'vendor/assistant-new' } },
    });

    const afterAssistant = makeSettings({
      providerPreferences: {
        ...afterVideo.providerPreferences,
        openrouter: {
          ...(afterVideo.providerPreferences.openrouter ?? {}),
          assistantModel: 'vendor/assistant-new',
        },
      },
    });
    writes[2]!.deferred.resolve({ settings: afterAssistant });
    await waitFor(() =>
      expect(qc.getQueryData(['settings'])).toMatchObject({
        settings: {
          providerPreferences: {
            openrouter: {
              defaultImageModel: 'vendor/image-new',
              defaultVideoModel: 'vendor/video-new',
              assistantModel: 'vendor/assistant-new',
            },
          },
        },
      }),
    );
  });

  it('keeps a rejected selection retryable and marks it saved only after success', async () => {
    const initial = makeSettings();
    const { qc } = renderCreate(initial);
    const first = deferred<{ settings: AppSettings }>();
    const patch = vi
      .spyOn(api, 'patchSettings')
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({
        settings: makeSettings({
          providerPreferences: {
            ...initial.providerPreferences,
            openrouter: {
              ...(initial.providerPreferences.openrouter ?? {}),
              defaultImageModel: 'vendor/image-new',
            },
          },
        }),
      });
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Select a model' })).toHaveTextContent('Image Old'),
    );

    await selectModel('Image New');
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(qc.getQueryData(['settings'])).toMatchObject({
      settings: { providerPreferences: { openrouter: { defaultImageModel: 'vendor/image-old' } } },
    });

    first.reject(
      new ClientApiError(500, {
        error: {
          code: 'network_error',
          message: 'save failed',
          userMessage: 'The model preference could not be saved. Try again.',
          retryable: true,
        },
      }),
    );
    await waitFor(() => expect(toast.error).toHaveBeenCalled());

    await selectModel('Image New');
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(qc.getQueryData(['settings'])).toMatchObject({
        settings: {
          providerPreferences: { openrouter: { defaultImageModel: 'vendor/image-new' } },
        },
      }),
    );
  });
});
