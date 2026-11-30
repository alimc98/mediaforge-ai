import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n';
import { api, ClientApiError } from '@/lib/client/api';
import SettingsPage from '@/app/settings/page';
import { toast } from '@/stores/toast-store';
import {
  customProviderDefinition as customProvider,
  deferred,
  makeSettings,
  providerDefinitions,
} from './helpers/provider-fixtures';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  });
}

function renderSettingsWithCustom(initial = makeSettings()) {
  vi.spyOn(api, 'getSettings').mockResolvedValue({ settings: initial, mockMode: true });
  vi.spyOn(api, 'getProviders').mockResolvedValue({
    providers: [
      ...providerDefinitions.map((provider) => ({
        ...provider,
        active: provider.id === initial.activeProviderId,
        keyState: { status: 'not-configured' as const },
      })),
      {
        ...customProvider,
        active: customProvider.id === initial.activeProviderId,
        keyState: { status: 'not-configured' as const },
      },
    ],
    activeProviderId: initial.activeProviderId,
    mockMode: true,
  });
  vi.spyOn(api, 'getApiKeyState').mockResolvedValue({
    state: { status: 'not-configured' },
    mockMode: true,
  });
  vi.spyOn(api, 'patchSettings').mockImplementation(async (patch) => ({
    settings: { ...initial, ...patch },
  }));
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
  fireEvent.click(await screen.findByRole('button', { name: /API/i }));
  return screen.findByRole('radiogroup', { name: /API providers/i });
}

async function openCustomForm() {
  fireEvent.click(await screen.findByRole('button', { name: /add custom provider/i }));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('Custom provider CRUD in Settings', () => {
  it('keeps custom providers out of the built-in radio group and shows them in their own list', async () => {
    renderSettingsWithCustom();
    const radiogroup = await openApiSection();

    expect(within(radiogroup).queryByRole('radio', { name: /My Custom Provider/i })).toBeNull();
    expect(within(radiogroup).getAllByRole('radio')).toHaveLength(4);

    const savedEntry = await screen.findByTestId(`edit-custom-${customProvider.id}`);
    const savedCard = savedEntry.closest('[data-custom-provider-card]');
    expect(savedCard?.querySelector('img')).toHaveAttribute('src', '/providers/custom.svg');
  });

  it('hides the custom form until the user opens it and shows the fields on demand', async () => {
    renderSettingsWithCustom();
    await openApiSection();

    expect(screen.queryByLabelText(/base url/i)).toBeNull();
    await openCustomForm();
    expect(screen.getByLabelText(/base url/i)).toBeInTheDocument();
  });

  it('shows create form with accessible Name and Base URL fields', async () => {
    renderSettingsWithCustom();
    await openApiSection();
    await openCustomForm();

    const nameInput = screen.getByLabelText(/name/i);
    const baseUrlInput = screen.getByLabelText(/base url/i);

    expect(nameInput).toBeInTheDocument();
    expect(baseUrlInput).toBeInTheDocument();
    expect(nameInput.tagName).toBe('INPUT');
    expect(baseUrlInput.tagName).toBe('INPUT');
    expect(baseUrlInput).toHaveAttribute('type', 'url');
  });

  it('submitting create calls api.createCustomProvider with trimmed values', async () => {
    renderSettingsWithCustom();
    await openApiSection();
    await openCustomForm();

    const createDeferred = deferred<{ provider: typeof customProvider }>();
    vi.spyOn(api, 'createCustomProvider').mockReturnValue(createDeferred.promise);
    const patchSpy = vi.spyOn(api, 'patchSettings').mockResolvedValue({ settings: makeSettings() });

    const nameInput = screen.getByLabelText(/name/i);
    const baseUrlInput = screen.getByLabelText(/base url/i);
    const saveButton = screen.getByRole('button', { name: /add custom provider/i });

    fireEvent.change(nameInput, { target: { value: '  Test Provider  ' } });
    fireEvent.change(baseUrlInput, { target: { value: '  https://test.example.com/v1  ' } });
    fireEvent.click(saveButton);

    await waitFor(() =>
      expect(api.createCustomProvider).toHaveBeenCalledWith({
        name: 'Test Provider',
        baseUrl: 'https://test.example.com/v1',
      }),
    );

    expect(patchSpy).not.toHaveBeenCalled();
  });

  it('edit calls api.updateCustomProvider with id and patch', async () => {
    const initial = makeSettings({ activeProviderId: customProvider.id });
    renderSettingsWithCustom(initial);
    await openApiSection();

    const updateDeferred = deferred<{ provider: typeof customProvider }>();
    vi.spyOn(api, 'updateCustomProvider').mockReturnValue(updateDeferred.promise);
    const patchSpy = vi.spyOn(api, 'patchSettings').mockResolvedValue({ settings: initial });

    fireEvent.click(screen.getByTestId(`edit-custom-${customProvider.id}`));

    const nameInput = screen.getByLabelText(/name/i);
    fireEvent.change(nameInput, { target: { value: 'Updated Name' } });
    fireEvent.click(screen.getByRole('button', { name: /save custom provider/i }));

    await waitFor(() =>
      expect(api.updateCustomProvider).toHaveBeenCalledWith(customProvider.id, {
        name: 'Updated Name',
      }),
    );
    expect(patchSpy).not.toHaveBeenCalled();
  });

  it('delete calls api.deleteCustomProvider only after confirmation', async () => {
    renderSettingsWithCustom();
    await openApiSection();

    const deleteButton = await screen.findByTestId(`delete-custom-${customProvider.id}`);
    expect(deleteButton).toBeEnabled();

    const deleteDeferred = deferred<{ ok: true }>();
    vi.spyOn(api, 'deleteCustomProvider').mockReturnValue(deleteDeferred.promise);

    fireEvent.click(deleteButton);

    const confirmDialog = await screen.findByRole('dialog');
    expect(confirmDialog).toBeInTheDocument();

    const confirmButton = within(confirmDialog).getByRole('button', { name: /^delete$/i });
    fireEvent.click(confirmButton);

    await waitFor(() => expect(api.deleteCustomProvider).toHaveBeenCalledWith(customProvider.id));
  });

  it('delete is disabled for active custom provider with explanatory text', async () => {
    const initial = makeSettings({ activeProviderId: customProvider.id });
    renderSettingsWithCustom(initial);
    await openApiSection();

    expect(await screen.findByTestId(`delete-custom-${customProvider.id}`)).toBeDisabled();
    expect(screen.getByText(/cannot delete the active custom provider/i)).toBeInTheDocument();
  });

  it('built-in providers expose no edit/delete controls', async () => {
    renderSettingsWithCustom();
    await openApiSection();

    for (const provider of providerDefinitions) {
      expect(screen.queryByTestId(`edit-custom-${provider.id}`)).not.toBeInTheDocument();
      expect(screen.queryByTestId(`delete-custom-${provider.id}`)).not.toBeInTheDocument();
    }
  });

  it('successful create invalidates providers, settings, apikey, models, capabilities, endpoints and resets form', async () => {
    const { qc } = renderSettingsWithCustom();
    await openApiSection();
    await openCustomForm();

    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    const createDeferred = deferred<{ provider: typeof customProvider }>();
    vi.spyOn(api, 'createCustomProvider').mockReturnValue(createDeferred.promise);

    const nameInput = screen.getByLabelText(/name/i);
    const baseUrlInput = screen.getByLabelText(/base url/i);
    const saveButton = screen.getByRole('button', { name: /add custom provider/i });

    fireEvent.change(nameInput, { target: { value: 'New Provider' } });
    fireEvent.change(baseUrlInput, { target: { value: 'https://new.example.com/v1' } });
    fireEvent.click(saveButton);

    createDeferred.resolve({
      provider: { ...customProvider, name: 'New Provider', baseUrl: 'https://new.example.com/v1' },
    });

    await waitFor(() => expect(invalidateSpy).toHaveBeenCalledTimes(6));

    const invalidatedKeys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
    expect(invalidatedKeys).toContainEqual(['providers']);
    expect(invalidatedKeys).toContainEqual(['settings']);
    expect(invalidatedKeys).toContainEqual(['apikey']);
    expect(invalidatedKeys).toContainEqual(['models']);
    expect(invalidatedKeys).toContainEqual(['capabilities']);
    expect(invalidatedKeys).toContainEqual(['endpoints']);

    await waitFor(() => expect(screen.queryByLabelText(/base url/i)).toBeNull());
  });

  it('ClientApiError displays safe userMessage in toast and retains form input', async () => {
    renderSettingsWithCustom();
    await openApiSection();
    await openCustomForm();

    const createDeferred = deferred<{ provider: typeof customProvider }>();
    vi.spyOn(api, 'createCustomProvider').mockReturnValue(createDeferred.promise);
    const errorToast = vi.spyOn(toast, 'error').mockImplementation(() => {});

    const nameInput = screen.getByLabelText(/name/i);
    const baseUrlInput = screen.getByLabelText(/base url/i);
    const saveButton = screen.getByRole('button', { name: /add custom provider/i });

    fireEvent.change(nameInput, { target: { value: 'Test Provider' } });
    fireEvent.change(baseUrlInput, { target: { value: 'https://test.example.com/v1' } });
    fireEvent.click(saveButton);

    createDeferred.reject(
      new ClientApiError(400, {
        error: {
          code: 'invalid_base_url',
          message: 'Base URL failed validation',
          userMessage:
            'The base URL must be a public HTTPS endpoint. Localhost and private IPs are blocked.',
          retryable: false,
        },
      }),
    );

    await waitFor(() =>
      expect(errorToast).toHaveBeenCalledWith(
        'Something went wrong',
        'The base URL must be a public HTTPS endpoint. Localhost and private IPs are blocked.',
      ),
    );

    expect(nameInput).toHaveValue('Test Provider');
    expect(baseUrlInput).toHaveValue('https://test.example.com/v1');
  });

  it('keyboard radio navigation cycles only across the four built-in providers', async () => {
    renderSettingsWithCustom();
    await openApiSection();

    const openRouter = screen.getByRole('radio', { name: /OpenRouter/i });
    const apx24 = screen.getByRole('radio', { name: /APX24/i });
    const hormouz = screen.getByRole('radio', { name: /Hormouz/i });
    const bananaai = screen.getByRole('radio', { name: /BananaAI/i });

    openRouter.focus();
    fireEvent.keyDown(openRouter, { key: 'ArrowRight' });
    expect(apx24).toHaveFocus();
    expect(apx24).toHaveAttribute('aria-checked', 'true');

    fireEvent.keyDown(apx24, { key: 'ArrowRight' });
    expect(hormouz).toHaveFocus();
    expect(hormouz).toHaveAttribute('aria-checked', 'true');

    fireEvent.keyDown(hormouz, { key: 'ArrowRight' });
    expect(bananaai).toHaveFocus();
    expect(bananaai).toHaveAttribute('aria-checked', 'true');

    fireEvent.keyDown(bananaai, { key: 'ArrowRight' });
    expect(openRouter).toHaveFocus();
    expect(openRouter).toHaveAttribute('aria-checked', 'true');
  });

  it('update and delete also invalidate all query keys', async () => {
    const { qc } = renderSettingsWithCustom();
    await openApiSection();

    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const updateDeferred = deferred<{ provider: typeof customProvider }>();
    vi.spyOn(api, 'updateCustomProvider').mockReturnValue(updateDeferred.promise);

    fireEvent.click(screen.getByTestId(`edit-custom-${customProvider.id}`));

    const nameInput = screen.getByLabelText(/name/i);
    fireEvent.change(nameInput, { target: { value: 'Updated' } });
    fireEvent.click(screen.getByRole('button', { name: /save custom provider/i }));

    updateDeferred.resolve({ provider: { ...customProvider, name: 'Updated' } });

    await waitFor(() => expect(invalidateSpy).toHaveBeenCalledTimes(6));

    const invalidatedKeys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
    expect(invalidatedKeys).toContainEqual(['providers']);
    expect(invalidatedKeys).toContainEqual(['settings']);
    expect(invalidatedKeys).toContainEqual(['apikey']);
    expect(invalidatedKeys).toContainEqual(['models']);
    expect(invalidatedKeys).toContainEqual(['capabilities']);
    expect(invalidatedKeys).toContainEqual(['endpoints']);
  });

  it('delete also invalidates all query keys', async () => {
    const { qc } = renderSettingsWithCustom();
    await openApiSection();

    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    const deleteDeferred = deferred<{ ok: true }>();
    vi.spyOn(api, 'deleteCustomProvider').mockReturnValue(deleteDeferred.promise);

    fireEvent.click(await screen.findByTestId(`delete-custom-${customProvider.id}`));
    fireEvent.click(await screen.findByRole('button', { name: /^delete$/i }));

    deleteDeferred.resolve({ ok: true });

    await waitFor(() => expect(invalidateSpy).toHaveBeenCalledTimes(6));

    const invalidatedKeys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
    expect(invalidatedKeys).toContainEqual(['providers']);
    expect(invalidatedKeys).toContainEqual(['settings']);
    expect(invalidatedKeys).toContainEqual(['apikey']);
    expect(invalidatedKeys).toContainEqual(['models']);
    expect(invalidatedKeys).toContainEqual(['capabilities']);
    expect(invalidatedKeys).toContainEqual(['endpoints']);
  });
});
