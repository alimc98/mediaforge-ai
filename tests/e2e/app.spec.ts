import { test, expect, type APIRequestContext } from '@playwright/test';

const E2E_ORIGIN = 'http://127.0.0.1:3107';

/** Refuse setup/cleanup mutations unless the request fixture targets the
 * dedicated mock server created by playwright.config.ts for this run. */
async function assertIsolatedMockStore(request: APIRequestContext) {
  const response = await request.get('/api/settings');
  expect(new URL(response.url()).origin).toBe(E2E_ORIGIN);
  expect(response.ok()).toBeTruthy();
  const data = await response.json();
  expect(data.mockMode).toBe(true);
}

async function findCustomProviderId(request: APIRequestContext, name: string): Promise<string> {
  const response = await request.get('/api/providers');
  const data = (await response.json()) as { providers: Array<{ id: string; name: string }> };
  const match = data.providers.find((provider) => provider.name === name);
  expect(match, `custom provider "${name}" should exist`).toBeDefined();
  return match!.id;
}

/**
 * E2E tests run against MOCK_AI=true — no real API key or credits needed.
 */

test.describe('MediaForge AI', () => {
  test('dashboard loads', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  });

  test('models page shows mock models', async ({ page }) => {
    await page.goto('/models');
    await expect(page.getByText('Mock Image Studio XL')).toBeVisible({ timeout: 15000 });
  });

  test('generate image flow (mock)', async ({ page }) => {
    await page.goto('/create?type=text-to-image');
    await page
      .getByPlaceholder('Describe what you want to create…')
      .fill('cinematic city at night');
    await page.getByRole('button', { name: /Start generation/i }).click();
    // Mock generation completes in ~1.2s
    await expect(page.getByText('Image generated successfully')).toBeVisible({ timeout: 20000 });
  });

  test('gallery shows generated media', async ({ page }) => {
    await page.goto('/gallery');
    await expect(page.locator('img').first()).toBeVisible({ timeout: 20000 });
  });

  test('create scopes key state and model preferences to the active provider', async ({
    page,
    request,
  }) => {
    await assertIsolatedMockStore(request);
    await request.patch('/api/settings', {
      data: {
        activeProviderId: 'openrouter',
        providerPreferences: {
          openrouter: { defaultImageModel: 'mock/image-studio-xl' },
          apx24: { defaultImageModel: 'mock/gpt-studio' },
        },
      },
    });

    try {
      const openRouterKeyRequest = page.waitForRequest(
        (req) => req.url().includes('/api/apikey?') && req.url().includes('providerId=openrouter'),
      );
      await page.goto('/create?type=text-to-image');
      const selector = page.getByRole('button', { name: 'Select a model', exact: true });
      await expect(selector).toContainText('Mock Image Studio XL');
      await openRouterKeyRequest;

      await request.patch('/api/settings', { data: { activeProviderId: 'apx24' } });
      const apx24KeyRequest = page.waitForRequest(
        (req) => req.url().includes('/api/apikey?') && req.url().includes('providerId=apx24'),
      );
      await page.goto('/create?type=text-to-image');
      await expect(selector).toContainText('Mock GPT Studio');
      await apx24KeyRequest;

      let releasePreferencePatch!: () => void;
      const preferencePatchGate = new Promise<void>((resolve) => {
        releasePreferencePatch = resolve;
      });
      let signalPreferencePatch!: () => void;
      const preferencePatchIntercepted = new Promise<void>((resolve) => {
        signalPreferencePatch = resolve;
      });
      await page.route('**/api/settings', async (route) => {
        const request = route.request();
        if (
          request.method() === 'PATCH' &&
          request.url().endsWith('/api/settings') &&
          request.postDataJSON().providerPreferences?.apx24?.defaultImageModel ===
            'mock/flux-studio'
        ) {
          signalPreferencePatch();
          await preferencePatchGate;
        }
        await route.continue();
      });

      const preferencePatchResponse = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().endsWith('/api/settings') &&
          response.request().postDataJSON().providerPreferences?.apx24?.defaultImageModel ===
            'mock/flux-studio',
      );
      await selector.click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /Mock FLUX Studio/ })
        .click();
      await preferencePatchIntercepted;

      // The route gate proves a request-only wait can observe stale Settings.
      try {
        const pendingSettingsResponse = await request.get('/api/settings');
        const pendingSettings = await pendingSettingsResponse.json();
        expect(pendingSettings.settings.providerPreferences.apx24.defaultImageModel).toBe(
          'mock/gpt-studio',
        );
      } finally {
        releasePreferencePatch();
      }

      const patchResponse = await preferencePatchResponse;
      expect(patchResponse.status()).toBe(200);
      const patchBody = patchResponse.request().postDataJSON();
      expect(patchBody.providerPreferences.openrouter).toBeUndefined();

      const settingsResponse = await request.get('/api/settings');
      const settings = await settingsResponse.json();
      expect(settings.settings.providerPreferences.apx24.defaultImageModel).toBe(
        'mock/flux-studio',
      );
      expect(settings.settings.providerPreferences.openrouter.defaultImageModel).toBe(
        'mock/image-studio-xl',
      );

      await request.patch('/api/settings', { data: { activeProviderId: 'openrouter' } });
      await page.goto('/create?type=text-to-image');
      await expect(selector).toContainText('Mock Image Studio XL');
    } finally {
      await request.patch('/api/settings', { data: { activeProviderId: 'openrouter' } });
    }
  });

  test('settings shows one active provider and scoped key controls', async ({ page, request }) => {
    await assertIsolatedMockStore(request);
    await request.patch('/api/settings', { data: { activeProviderId: 'openrouter' } });

    try {
      const openRouterKeyRequest = page.waitForRequest(
        (req) => req.url().includes('/api/apikey?') && req.url().includes('providerId=openrouter'),
      );
      await page.goto('/settings');
      await page.getByRole('button', { name: 'API' }).click();
      await openRouterKeyRequest;

      const providerGroup = page.getByRole('radiogroup', { name: 'API providers' });
      const openRouter = providerGroup.getByRole('radio', { name: /OpenRouter/ });
      const apx24 = providerGroup.getByRole('radio', { name: /APX24/ });

      await expect(providerGroup).toBeVisible();
      await expect(providerGroup.getByRole('radio')).toHaveCount(4);
      await expect(openRouter).toBeVisible();
      await expect(apx24).toBeVisible();
      await expect(providerGroup.getByRole('radio', { name: /Hormouz/ })).toBeVisible();
      await expect(openRouter).toHaveAttribute('aria-checked', 'true');
      await expect(apx24).toHaveAttribute('aria-checked', 'false');
      await expect(providerGroup.locator('[role="radio"][aria-checked="true"]')).toHaveCount(1);
      await expect(openRouter).toHaveAttribute('tabindex', '0');
      await expect(apx24).toHaveAttribute('tabindex', '-1');

      const apiKeyInput = page.getByLabel('API key', { exact: true });
      await expect(apiKeyInput).toBeVisible();
      await expect(apiKeyInput).toHaveAttribute('type', 'password');

      await apiKeyInput.fill('test-key-that-is-never-saved');
      const apx24KeyRequest = page.waitForRequest(
        (req) => req.url().includes('/api/apikey?') && req.url().includes('providerId=apx24'),
      );
      await openRouter.focus();
      await page.keyboard.press('ArrowRight');
      await expect(apx24).toBeFocused();
      await expect(apx24).toHaveAttribute('aria-checked', 'true');
      await expect(openRouter).toHaveAttribute('aria-checked', 'false');
      await expect(apx24).toHaveAttribute('tabindex', '0');
      await expect(openRouter).toHaveAttribute('tabindex', '-1');
      await expect(apiKeyInput).toHaveValue('');
      await apx24KeyRequest;

      const deleteCredentialsRequest = page.waitForRequest(
        (req) =>
          req.method() === 'DELETE' &&
          req.url().includes('/api/apikey?') &&
          req.url().includes('providerId=apx24'),
      );
      await page.getByRole('button', { name: 'Privacy', exact: true }).click();
      await page.getByRole('button', { name: 'Delete stored credentials' }).click();
      await deleteCredentialsRequest;
      await page.getByRole('button', { name: 'API', exact: true }).click();
      await expect(providerGroup).toBeVisible();

      await apx24.focus();
      await page.keyboard.press('Home');
      await expect(openRouter).toBeFocused();
      await expect(openRouter).toHaveAttribute('aria-checked', 'true');
      await expect(apx24).toHaveAttribute('aria-checked', 'false');

      const bananaai = providerGroup.getByRole('radio', { name: /BananaAI/ });
      await page.keyboard.press('End');
      await expect(bananaai).toBeFocused();
      await expect(bananaai).toHaveAttribute('aria-checked', 'true');
      await expect(openRouter).toHaveAttribute('aria-checked', 'false');

      await page.keyboard.press('ArrowLeft');
      const hormouz = providerGroup.getByRole('radio', { name: /Hormouz/ });
      await expect(hormouz).toBeFocused();
      await expect(hormouz).toHaveAttribute('aria-checked', 'true');
      await expect(bananaai).toHaveAttribute('aria-checked', 'false');

      await page.keyboard.press('Home');
      await expect(openRouter).toBeFocused();
      await expect(openRouter).toHaveAttribute('aria-checked', 'true');
      await expect(apx24).toHaveAttribute('aria-checked', 'false');

      await page.keyboard.press('ArrowRight');
      await expect(apx24).toBeFocused();
      await expect(apx24).toHaveAttribute('aria-checked', 'true');
      await expect(providerGroup.locator('[role="radio"][aria-checked="true"]')).toHaveCount(1);
    } finally {
      await request.patch('/api/settings', { data: { activeProviderId: 'openrouter' } });
    }
  });

  test('command palette opens with Ctrl+K', async ({ page }) => {
    const jobsResponse = page.waitForResponse((response) => response.url().endsWith('/api/jobs'));
    await page.goto('/');
    await jobsResponse;
    await page.keyboard.press('Control+k');
    await expect(page.getByPlaceholder('Type a command…')).toBeVisible();
  });

  test('custom provider lifecycle: create, edit, activate, delete', async ({ page, request }) => {
    await assertIsolatedMockStore(request);

    // 1. Verify mockMode is true via /api/settings
    const settingsResponse = await request.get('/api/settings');
    const settings = await settingsResponse.json();
    expect(settings.mockMode).toBe(true);

    // 2. Open Settings → API
    await page.goto('/settings');
    await page.getByRole('button', { name: 'API' }).click();
    await expect(page.getByRole('radiogroup', { name: 'API providers' })).toBeVisible();

    const customName = 'E2E Custom';
    const loopbackBaseUrl = 'http://127.0.0.1:3107/v1';
    const editedName = 'E2E Custom Edited';
    const editedBaseUrl = 'http://127.0.0.1:3107/v2'; // different path to prove edit updates Base URL
    let customProviderId: string;

    // Try/finally: delete any leftover custom provider and restore openrouter as active
    try {
      // 3. Create custom provider (the form is opened on demand from the Custom provider section)
      await page.getByRole('button', { name: 'Add custom provider' }).click();
      await page.getByLabel('Name', { exact: true }).fill(customName);
      await page.getByLabel('Base URL', { exact: true }).fill(loopbackBaseUrl);
      const createResponse = page.waitForResponse(
        (resp) => resp.url().endsWith('/api/providers') && resp.request().method() === 'POST',
      );
      await page.locator('form').getByRole('button', { name: 'Add custom provider' }).click();
      await createResponse;

      // 4. Custom providers are listed separately from the four built-in radios; exactly one provider stays active (OpenRouter)
      const providerGroup = page.getByRole('radiogroup', { name: 'API providers' });
      await expect(providerGroup.getByRole('radio')).toHaveCount(4);
      const openRouterRadio = providerGroup.getByRole('radio', { name: /OpenRouter/ });
      const apx24Radio = providerGroup.getByRole('radio', { name: /APX24/ });
      await expect(openRouterRadio).toHaveAttribute('aria-checked', 'true');
      await expect(apx24Radio).toHaveAttribute('aria-checked', 'false');
      await expect(providerGroup.getByRole('radio', { name: customName })).toHaveCount(0);
      await expect(providerGroup.locator('[role="radio"][aria-checked="true"]')).toHaveCount(1);
      const customListEntry = page.locator(`[data-custom-provider-card]`, { hasText: customName });
      await expect(customListEntry).toBeVisible();
      await expect(
        customListEntry.getByRole('button', { name: 'Use this provider' }),
      ).toBeVisible();

      // 5. Edit the custom provider
      await page
        .getByTestId(`edit-custom-${await findCustomProviderId(request, customName)}`)
        .click();
      await expect(page.getByLabel('Name', { exact: true })).toHaveValue(customName);
      await page.getByLabel('Name', { exact: true }).fill(editedName);
      await page.getByLabel('Base URL', { exact: true }).fill(editedBaseUrl);
      const updateResponse = page.waitForResponse(
        (resp) =>
          /\/api\/providers\/[^/]+$/.test(resp.url()) && resp.request().method() === 'PATCH',
      );
      await page.getByRole('button', { name: 'Save custom provider' }).click();
      await updateResponse;
      // Assert the card updates (name and normalized Base URL)
      const editedCard = page.locator('[data-custom-provider-card]', { hasText: editedName });
      await expect(editedCard).toBeVisible();
      await expect(editedCard).toContainText('http://127.0.0.1:3107/v2/v1');

      customProviderId = await findCustomProviderId(request, editedName);

      // 6. Activate the custom provider from its list entry and assert the API-key query uses its provider ID
      const apiKeyRequest = page.waitForRequest(
        (req) =>
          req.url().includes('/api/apikey?') &&
          req.url().includes(`providerId=${customProviderId}`),
      );
      const editedEntry = page.locator('[data-custom-provider-card]', { hasText: editedName });
      await page.getByTestId(`activate-custom-${customProviderId}`).click();
      await apiKeyRequest;
      await expect(editedEntry.getByText('Active', { exact: true })).toBeVisible();
      await expect(openRouterRadio).toHaveAttribute('aria-checked', 'false');
      await expect(providerGroup.locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);

      // 7. Assert Delete control is disabled while active
      const deleteBtn = page.getByTestId(`delete-custom-${customProviderId}`);
      await expect(deleteBtn).toBeDisabled();
      await expect(page.getByText('Cannot delete the active custom provider')).toBeVisible();

      // 8. Switch back to OpenRouter, delete the custom provider, confirm dialog, assert it disappears
      const openRouterKeyRequest = page.waitForRequest(
        (req) => req.url().includes('/api/apikey?') && req.url().includes('providerId=openrouter'),
      );
      await openRouterRadio.click();
      await openRouterKeyRequest;
      await expect(openRouterRadio).toHaveAttribute('aria-checked', 'true');
      await expect(page.getByTestId(`activate-custom-${customProviderId}`)).toBeVisible();

      // Open delete confirmation
      await deleteBtn.click();
      await expect(page.getByRole('dialog', { name: 'Delete custom provider' })).toBeVisible();
      await expect(page.getByText(`Delete custom provider "${editedName}"?`)).toBeVisible();
      // Confirm deletion
      const deleteResponse = page.waitForResponse(
        (resp) =>
          /\/api\/providers\/[^/]+$/.test(resp.url()) && resp.request().method() === 'DELETE',
      );
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
      await deleteResponse;
      // Assert custom provider disappears from its list and built-in radios stay at four
      await expect(page.getByTestId(`delete-custom-${customProviderId}`)).not.toBeVisible();
      await expect(providerGroup.getByRole('radio')).toHaveCount(4);

      // 9. Verify mock image generation still succeeds after cleanup
      await page.goto('/create?type=text-to-image');
      await page.getByPlaceholder('Describe what you want to create…').fill('test mock generation');
      await page.getByRole('button', { name: /Start generation/i }).click();
      await expect(page.getByText('Image generated successfully')).toBeVisible({ timeout: 20000 });
    } finally {
      // Restore openrouter first: a custom provider cannot be deleted while active.
      await assertIsolatedMockStore(request);
      const restore = await request.patch('/api/settings', {
        data: { activeProviderId: 'openrouter' },
      });
      expect.soft(restore.ok()).toBeTruthy();

      // Delete any custom provider left behind by a failed run (builtIn providers are never touched).
      const leftover = await (await request.get('/api/providers')).json();
      for (const provider of leftover.providers as Array<{ id: string; builtIn: boolean }>) {
        if (provider.builtIn) continue;
        await assertIsolatedMockStore(request);
        const removed = await request.delete(`/api/providers/${encodeURIComponent(provider.id)}`);
        expect.soft(removed.ok()).toBeTruthy();
      }
    }
  });
});
