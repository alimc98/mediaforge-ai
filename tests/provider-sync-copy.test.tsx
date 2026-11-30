import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import SettingsPage from '@/app/settings/page';
import { makeSettings } from './helpers/provider-fixtures';

afterEach(() => vi.restoreAllMocks());

it('renders the active-provider model-sync explanation through Persian dictionaries', async () => {
  const settings = makeSettings();
  vi.spyOn(api, 'getSettings').mockResolvedValue({ settings, mockMode: true });
  vi.spyOn(api, 'getModels').mockResolvedValue({
    providerId: settings.activeProviderId,
    mockMode: true,
    fetchedAt: '2026-11-29T00:00:00.000Z',
    lastSync: null,
    count: 0,
    capabilities: [],
  });
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={qc}>
      <I18nProvider initialLanguage="fa">
        <SettingsPage />
      </I18nProvider>
    </QueryClientProvider>,
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Models' }));

  expect(await screen.findByText(/فهرست مدل‌های تصویر، ویدیو و گفتگو/)).toBeVisible();
  expect(screen.queryByText(/Model catalogs \(image, video, chat\)/)).toBeNull();
});
