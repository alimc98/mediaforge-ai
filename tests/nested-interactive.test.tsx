import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, fireEvent, waitFor, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@/lib/i18n';
import { api } from '@/lib/client/api';
import { ModelSelector } from '@/components/create/model-selector';
import SettingsPage from '@/app/settings/page';
import { UiProvider } from './helpers/ui-provider';
import { makeCapability, makeSettings, providerDefinitions } from './helpers/provider-fixtures';
import { createElement } from 'react';

function findNestedInteractive(root: HTMLElement): string | null {
  const interactive = 'button, a[href], select, input, textarea';
  const els = Array.from(root.querySelectorAll(interactive));
  for (const el of els) {
    for (const other of els) {
      if (other !== el && el.contains(other)) {
        return `${el.tagName.toLowerCase()} contains ${other.tagName.toLowerCase()}`;
      }
    }
  }
  return null;
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function renderSelector(providerId: string) {
  vi.spyOn(api, 'getModels').mockResolvedValue({
    providerId,
    mockMode: true,
    fetchedAt: '2026-11-29T00:00:00.000Z',
    lastSync: null,
    count: 1,
    capabilities: [makeCapability(`${providerId}/image`, `${providerId} real image model`)],
  });
  const qc = makeQueryClient();
  return {
    qc,
    ...render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          I18nProvider,
          null,
          createElement(
            UiProvider,
            null,
            createElement(ModelSelector, { providerId, value: undefined, onChange: () => {} }),
          ),
        ),
      ),
    ),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ModelSelector nested-interactive / hydration safety', () => {
  it('queries the model catalog under the required provider-scoped key', async () => {
    const { qc, unmount } = renderSelector('apx24');

    await waitFor(() => expect(qc.getQueryData(['models', 'apx24'])).toBeDefined());
    expect(qc.getQueryData(['models'])).toBeUndefined();

    unmount();
  });

  it('trigger button has no nested interactive elements', () => {
    const { container, unmount } = renderSelector('openrouter');
    const issue = findNestedInteractive(container);
    expect(issue).toBeNull();
    unmount();
  });

  it('renders populated select and favorite actions as keyboard-accessible siblings', async () => {
    const { container, getByRole, findByRole, unmount } = renderSelector('openrouter');

    fireEvent.click(getByRole('button', { name: /select a model/i }));
    const modelRow = await findByRole('button', { name: /openrouter real image model/i });
    const favorite = getByRole('button', { name: /favorite model/i });
    const row = modelRow.closest('li');

    expect(modelRow.tagName).toBe('BUTTON');
    expect(modelRow).toHaveAttribute('type', 'button');
    expect(modelRow.tabIndex).toBe(0);
    expect(favorite.tagName).toBe('BUTTON');
    expect(favorite).toHaveAttribute('type', 'button');
    expect(favorite.tabIndex).toBe(0);
    expect(row).not.toBeNull();
    expect(modelRow.parentElement).toBe(favorite.parentElement);
    expect(modelRow.contains(favorite)).toBe(false);
    expect(favorite.contains(modelRow)).toBe(false);
    expect(findNestedInteractive(container)).toBeNull();

    unmount();
  });
});

describe('Settings provider radiogroup nested-interactive safety', () => {
  it('renders provider cards without nested controls and retains keyboard radio behavior', async () => {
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
    vi.spyOn(api, 'patchSettings').mockResolvedValue({
      settings: { ...initial, activeProviderId: 'apx24' },
    });
    const qc = makeQueryClient();
    const { container, findByRole, getByRole, unmount } = render(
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

    fireEvent.click(await screen.findByRole('button', { name: 'API' }));
    const group = await findByRole('radiogroup', { name: 'API providers' });
    const openRouter = getByRole('radio', { name: /OpenRouter/ });
    const apx24 = getByRole('radio', { name: /APX24/ });

    expect(findNestedInteractive(group)).toBeNull();
    expect(openRouter).toHaveAttribute('aria-checked', 'true');
    expect(openRouter).toHaveAttribute('tabindex', '0');
    expect(apx24).toHaveAttribute('aria-checked', 'false');
    expect(apx24).toHaveAttribute('tabindex', '-1');

    openRouter.focus();
    fireEvent.keyDown(openRouter, { key: 'ArrowRight' });
    expect(apx24).toHaveFocus();
    await waitFor(() => expect(apx24).toHaveAttribute('aria-checked', 'true'));
    expect(openRouter).toHaveAttribute('tabindex', '-1');
    expect(apx24).toHaveAttribute('tabindex', '0');

    unmount();
  });

  it('keeps one built-in radio tab-reachable while a custom provider is active', async () => {
    const customId = 'custom_11111111-2222-4333-8444-555555555555';
    const initial = makeSettings({ activeProviderId: customId });
    vi.spyOn(api, 'getSettings').mockResolvedValue({ settings: initial, mockMode: true });
    vi.spyOn(api, 'getProviders').mockResolvedValue({
      providers: [
        ...providerDefinitions.map((provider) => ({
          ...provider,
          active: false,
          keyState: { status: 'not-configured' as const },
        })),
        {
          ...providerDefinitions[0]!,
          id: customId,
          name: 'Local Custom',
          kind: 'openai-compatible' as const,
          builtIn: false,
          active: true,
          keyState: { status: 'not-configured' as const },
        },
      ],
      activeProviderId: customId,
      mockMode: true,
    });
    vi.spyOn(api, 'getApiKeyState').mockResolvedValue({
      state: { status: 'not-configured' },
      mockMode: true,
    });
    const qc = makeQueryClient();
    const { findByRole, getAllByRole, unmount } = render(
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

    fireEvent.click(await screen.findByRole('button', { name: 'API' }));
    await findByRole('radiogroup', { name: 'API providers' });
    const builtInRadios = getAllByRole('radio');
    const tabStops = builtInRadios.filter((radio) => radio.getAttribute('tabindex') === '0');

    expect(tabStops).toHaveLength(1);

    unmount();
  });
});
