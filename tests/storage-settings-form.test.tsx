import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, fireEvent, waitFor, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { I18nProvider } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import SettingsPage from '@/app/settings/page';
import { UiProvider } from './helpers/ui-provider';
import { makeSettings, providerDefinitions } from './helpers/provider-fixtures';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
}

function renderSettings() {
  const qc = makeQueryClient();
  return render(
    createElement(
      QueryClientProvider,
      { client: qc },
      createElement(
        I18nProvider,
        null,
        createElement(UiProvider, null, createElement(SettingsPage)),
      ),
    ),
  );
}

function mockSettingsPage(storage: Record<string, unknown>) {
  const initial = makeSettings();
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
  vi.spyOn(api, 'getStorage').mockResolvedValue({
    storage: {
      endpoint: '',
      bucket: '',
      region: '',
      accessKeyHint: null,
      secretKeyHint: null,
      configured: false,
      ...storage,
    },
  } as never);
}

async function openStorageSection() {
  fireEvent.click(await screen.findByRole('button', { name: 'Storage' }));
  await screen.findByText('Reference image storage (Arvan)');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Arvan storage form in Settings', () => {
  it('shows not-configured status and empty fields when nothing is saved', async () => {
    mockSettingsPage({});
    renderSettings();
    await openStorageSection();

    await screen.findByText('Not configured yet');
    expect((screen.getByLabelText('Endpoint') as HTMLInputElement).value).toBe('');
  });

  it('saves endpoint, bucket, and typed keys, then clears the secret fields', async () => {
    mockSettingsPage({});
    const save = vi.spyOn(api, 'saveStorage').mockResolvedValue({
      storage: {
        endpoint: 'https://testsik.s3.ir-northwest1.arvanstorage.ir',
        bucket: 'testsik',
        region: 'ir-northwest1',
        accessKeyHint: 'AKIA…0001',
        secretKeyHint: 'SECR…0001',
        configured: true,
      },
    });
    renderSettings();
    await openStorageSection();

    fireEvent.change(screen.getByLabelText('Endpoint'), {
      target: { value: 'https://testsik.s3.ir-northwest1.arvanstorage.ir' },
    });
    fireEvent.change(screen.getByLabelText('Bucket'), { target: { value: 'testsik' } });
    fireEvent.change(screen.getByLabelText('Access key'), { target: { value: 'AKIA-TEST-1' } });
    fireEvent.change(screen.getByLabelText('Secret key'), { target: { value: 'SECRET-TEST-1' } });
    const saveButton = screen.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(saveButton).toBeEnabled());
    fireEvent.click(saveButton);

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        endpoint: 'https://testsik.s3.ir-northwest1.arvanstorage.ir',
        bucket: 'testsik',
        accessKey: 'AKIA-TEST-1',
        secretKey: 'SECRET-TEST-1',
      }),
    );
    await waitFor(() =>
      expect((screen.getByLabelText('Secret key') as HTMLInputElement).value).toBe(''),
    );
  });

  it('never pre-fills a secret field with a stored key value', async () => {
    mockSettingsPage({
      endpoint: 'https://testsik.s3.ir-northwest1.arvanstorage.ir',
      bucket: 'testsik',
      region: 'ir-northwest1',
      accessKeyHint: 'AKIA…0001',
      secretKeyHint: 'SECR…0001',
      configured: true,
    });
    renderSettings();
    await openStorageSection();

    await screen.findByText('Configured');
    expect((screen.getByLabelText('Access key') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Secret key') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Endpoint') as HTMLInputElement).value).toBe(
      'https://testsik.s3.ir-northwest1.arvanstorage.ir',
    );
  });
});
