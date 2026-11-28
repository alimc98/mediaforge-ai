import { test, expect } from '@playwright/test';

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
    await page.getByPlaceholder('Describe what you want to create…').fill('cinematic city at night');
    await page.getByRole('button', { name: /Start generation/i }).click();
    // Mock generation completes in ~1.2s
    await expect(page.getByText('Image generated successfully')).toBeVisible({ timeout: 20000 });
  });

  test('gallery shows generated media', async ({ page }) => {
    await page.goto('/gallery');
    await expect(page.locator('img').first()).toBeVisible({ timeout: 20000 });
  });

  test('settings page loads with API section', async ({ page }) => {
    await page.goto('/settings');
    await page.getByRole('button', { name: 'API' }).click();
    await expect(page.getByText('OpenRouter API key')).toBeVisible();
  });

  test('command palette opens with Ctrl+K', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Control+k');
    await expect(page.getByPlaceholder('Type a command…')).toBeVisible();
  });
});