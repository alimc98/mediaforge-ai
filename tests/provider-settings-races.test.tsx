import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n';
import { api, ClientApiError } from '@/lib/client/api';
import SettingsPage from '@/app/settings/page';
import { toast } from '@/stores/toast-store';
import { deferred, makeSettings, providerDefinitions } from './helpers/provider-fixtures';
import type { AppSettings } from '@/lib/types';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  });
}

function renderSettings(initial = makeSettings()) {
  vi.spyOn(api, 'getSettings').mockResolvedValue({ settings: initial, mockMode: true });
  vi.spyOn(api, 'getProviders').mockResolvedValue({
    providers: providerDefinitions.map((provider) => ({
      ...provider,
      active: provider.id === initial.activeProviderId,
      keyState: { status: 'not-configured' as const },
    })),
    activeProviderId: initial.activeProviderId,
    mockMode: true,
  });
  vi.spyOn(api, 'getApiKeyState').mockResolvedValue({
    state: { status: 'not-configured' },
    mockMode: true,
  });
  const qc = makeQueryClient();
  window.localStorage.setItem('mf-language', initial.language);
  const view = render(
    <QueryClientProvider client={qc}>
      <I18nProvider initialLanguage={initial.language}>
        <SettingsPage />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return { qc, ...view, initial };
}

async function openApiSection() {
  fireEvent.click(await screen.findByRole('button', { name: 'API' }));
  return screen.findByRole('radiogroup', { name: 'API providers' });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('ordered Settings writes and provider switching', () => {
  it('queues a language change before a provider switch and applies both responses', async () => {
    const { qc, initial } = renderSettings();
    const writes: Array<{
      patch: Partial<AppSettings>;
      deferred: ReturnType<typeof deferred<{ settings: AppSettings }>>;
    }> = [];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}')));
    vi.spyOn(api, 'patchSettings').mockImplementation((patch) => {
      const pending = deferred<{ settings: AppSettings }>();
      writes.push({ patch, deferred: pending });
      return pending.promise;
    });

    fireEvent.change(await screen.findByDisplayValue('English'), { target: { value: 'fa' } });
    fireEvent.click(screen.getByRole('button', { name: 'API' }));
    fireEvent.click(await screen.findByRole('radio', { name: /APX24/ }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.patch).toEqual({ language: 'fa' });
    writes[0]!.deferred.resolve({ settings: { ...initial, language: 'fa' } });

    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]!.patch).toEqual({ activeProviderId: 'apx24' });
    writes[1]!.deferred.resolve({
      settings: { ...initial, language: 'fa', activeProviderId: 'apx24' },
    });

    await waitFor(() =>
      expect(qc.getQueryData(['settings'])).toMatchObject({
        settings: { language: 'fa', activeProviderId: 'apx24' },
      }),
    );
  });

  it('queues rapid keyboard switches in call order and computes from the latest requested provider', async () => {
    const { qc, initial } = renderSettings();
    const writes: Array<{
      patch: Partial<AppSettings>;
      deferred: ReturnType<typeof deferred<{ settings: AppSettings }>>;
    }> = [];
    vi.spyOn(api, 'patchSettings').mockImplementation((patch) => {
      const pending = deferred<{ settings: AppSettings }>();
      writes.push({ patch, deferred: pending });
      return pending.promise;
    });
    await openApiSection();
    const openRouter = screen.getByRole('radio', { name: /OpenRouter/ });
    const apx24 = screen.getByRole('radio', { name: /APX24/ });
    const input = screen.getByLabelText('API key', { exact: true });
    fireEvent.change(input, { target: { value: 'dummy-openrouter-draft' } });

    openRouter.focus();
    fireEvent.keyDown(openRouter, { key: 'ArrowRight' });
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(apx24).toHaveFocus();
    expect(apx24).toHaveAttribute('aria-checked', 'true');
    expect(input).toBeDisabled();

    fireEvent.keyDown(apx24, { key: 'ArrowLeft' });
    expect(openRouter).toHaveFocus();
    expect(openRouter).toHaveAttribute('aria-checked', 'true');
    expect(writes).toHaveLength(1);

    writes[0]!.deferred.resolve({
      settings: { ...initial, activeProviderId: 'apx24' },
    });
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]!.patch).toEqual({ activeProviderId: 'openrouter' });
    expect(openRouter).toHaveAttribute('aria-checked', 'true');

    writes[1]!.deferred.resolve({ settings: initial });
    await waitFor(() =>
      expect(qc.getQueryData(['settings'])).toMatchObject({
        settings: { activeProviderId: 'openrouter' },
      }),
    );
    await waitFor(() => expect(input).not.toBeDisabled());
    expect(input).toHaveValue('dummy-openrouter-draft');
    expect(openRouter).toHaveAttribute('tabindex', '0');
    expect(apx24).toHaveAttribute('tabindex', '-1');
  });

  it('rolls a failed final switch back to the last successfully saved provider', async () => {
    const { qc, initial } = renderSettings();
    const writes: Array<{
      patch: Partial<AppSettings>;
      deferred: ReturnType<typeof deferred<{ settings: AppSettings }>>;
    }> = [];
    vi.spyOn(api, 'patchSettings').mockImplementation((patch) => {
      const pending = deferred<{ settings: AppSettings }>();
      writes.push({ patch, deferred: pending });
      return pending.promise;
    });
    vi.spyOn(toast, 'error').mockImplementation(() => {});
    await openApiSection();
    const openRouter = screen.getByRole('radio', { name: /OpenRouter/ });
    const apx24 = screen.getByRole('radio', { name: /APX24/ });
    const input = screen.getByLabelText('API key', { exact: true });
    fireEvent.change(input, { target: { value: 'dummy-openrouter-draft' } });

    fireEvent.click(apx24);
    fireEvent.click(openRouter);
    await waitFor(() => expect(writes).toHaveLength(1));
    writes[0]!.deferred.resolve({
      settings: { ...initial, activeProviderId: 'apx24' },
    });
    await waitFor(() => expect(writes).toHaveLength(2));

    writes[1]!.deferred.reject(
      new ClientApiError(500, {
        error: {
          code: 'network_error',
          message: 'switch failed',
          userMessage: 'The provider switch failed. Try again.',
          retryable: true,
        },
      }),
    );

    await waitFor(() => expect(apx24).toHaveAttribute('aria-checked', 'true'));
    expect(apx24).toHaveFocus();
    expect(apx24).toHaveAttribute('tabindex', '0');
    expect(openRouter).toHaveAttribute('aria-checked', 'false');
    expect(openRouter).toHaveAttribute('tabindex', '-1');
    expect(input).toHaveValue('');
    expect(input).not.toBeDisabled();
    expect(qc.getQueryData(['settings'])).toMatchObject({
      settings: { activeProviderId: 'apx24' },
    });
  });

  it('rolls back a failed switch including cache, draft, checked state, tabindex, and focus', async () => {
    const { qc, initial } = renderSettings();
    const pending = deferred<{ settings: AppSettings }>();
    vi.spyOn(api, 'patchSettings').mockReturnValue(pending.promise);
    const errorToast = vi.spyOn(toast, 'error').mockImplementation(() => {});
    await openApiSection();
    const openRouter = screen.getByRole('radio', { name: /OpenRouter/ });
    const apx24 = screen.getByRole('radio', { name: /APX24/ });
    const input = screen.getByLabelText('API key', { exact: true });
    fireEvent.change(input, { target: { value: 'dummy-openrouter-draft' } });

    openRouter.focus();
    fireEvent.keyDown(openRouter, { key: 'ArrowRight' });
    expect(apx24).toHaveFocus();
    expect(apx24).toHaveAttribute('aria-checked', 'true');
    expect(input).toBeDisabled();

    pending.reject(
      new ClientApiError(500, {
        error: {
          code: 'network_error',
          message: 'switch failed',
          userMessage: 'The provider switch failed. Try again.',
          retryable: true,
        },
      }),
    );

    await waitFor(() => expect(openRouter).toHaveAttribute('aria-checked', 'true'));
    expect(openRouter).toHaveFocus();
    expect(openRouter).toHaveAttribute('tabindex', '0');
    expect(apx24).toHaveAttribute('aria-checked', 'false');
    expect(apx24).toHaveAttribute('tabindex', '-1');
    expect(input).toHaveValue('dummy-openrouter-draft');
    expect(input).not.toBeDisabled();
    expect(qc.getQueryData(['settings'])).toMatchObject({
      settings: { activeProviderId: initial.activeProviderId },
    });
    expect(errorToast).toHaveBeenCalledWith(
      'Something went wrong',
      'The provider switch failed. Try again.',
    );
  });

  it('does not let a late provider A key success clear provider B input', async () => {
    const { initial } = renderSettings();
    const keySave = deferred<{ state: { status: 'configured'; hint: string } }>();
    vi.spyOn(api, 'setApiKey').mockReturnValue(keySave.promise);
    vi.spyOn(api, 'patchSettings').mockResolvedValue({
      settings: { ...initial, activeProviderId: 'apx24' },
    });
    const successToast = vi.spyOn(toast, 'success').mockImplementation(() => {});
    await openApiSection();
    const input = screen.getByLabelText('API key', { exact: true });
    fireEvent.change(input, { target: { value: 'dummy-openrouter-key' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.setApiKey).toHaveBeenCalledWith('openrouter', 'dummy-openrouter-key'),
    );

    fireEvent.click(screen.getByRole('radio', { name: /APX24/ }));
    await waitFor(() => expect(input).not.toBeDisabled());
    fireEvent.change(input, { target: { value: 'dummy-apx24-key' } });

    keySave.resolve({ state: { status: 'configured', hint: 'dummy…xxxx' } });

    await waitFor(() => expect(successToast).toHaveBeenCalled());
    expect(input).toHaveValue('dummy-apx24-key');
  });

  it('disables Privacy deletion during a switch and targets the displayed provider afterward', async () => {
    const { initial } = renderSettings();
    const pending = deferred<{ settings: AppSettings }>();
    vi.spyOn(api, 'patchSettings').mockReturnValue(pending.promise);
    vi.spyOn(api, 'removeApiKey').mockResolvedValue({ state: { status: 'not-configured' } });
    await openApiSection();
    fireEvent.click(screen.getByRole('radio', { name: /APX24/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));
    const deleteButton = screen.getByRole('button', { name: 'Delete stored credentials' });
    expect(deleteButton).toBeDisabled();

    pending.resolve({ settings: { ...initial, activeProviderId: 'apx24' } });
    await waitFor(() => expect(deleteButton).not.toBeDisabled());
    fireEvent.click(deleteButton);

    await waitFor(() => expect(api.removeApiKey).toHaveBeenCalledWith('apx24'));
  });

  it('sends only the changed assistant preference field', async () => {
    renderSettings();
    vi.spyOn(api, 'patchSettings').mockResolvedValue({
      settings: makeSettings({
        providerPreferences: {
          openrouter: {
            defaultImageModel: 'vendor/image-old',
            defaultVideoModel: 'vendor/video-old',
            assistantModel: 'vendor/assistant-new',
          },
        },
      }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Generation' }));
    fireEvent.change(await screen.findByDisplayValue('vendor/assistant-old'), {
      target: { value: 'vendor/assistant-new' },
    });

    await waitFor(() =>
      expect(api.patchSettings).toHaveBeenCalledWith({
        providerPreferences: { openrouter: { assistantModel: 'vendor/assistant-new' } },
      }),
    );
  });

  it('shows no OpenRouter assistant default for APX24 without a provider preference', async () => {
    renderSettings(
      makeSettings({
        activeProviderId: 'apx24',
        providerPreferences: { openrouter: { assistantModel: 'vendor/openrouter-assistant' } },
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Generation' }));

    const input = screen.getByRole('textbox', {
      name: 'Assistant model (prompt intelligence)',
    });
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute(
      'placeholder',
      'Enter a text model ID supported by this provider',
    );
    expect(screen.getByText(/APX24 requires an explicit model/i)).toBeInTheDocument();
  });

  it('shows the legacy global assistant model only for OpenRouter without a provider preference', async () => {
    renderSettings(
      makeSettings({
        assistantModel: 'legacy/global-assistant',
        providerPreferences: {},
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Generation' }));

    expect(
      screen.getByRole('textbox', { name: 'Assistant model (prompt intelligence)' }),
    ).toHaveValue('legacy/global-assistant');
  });
});
