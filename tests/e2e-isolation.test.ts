import { describe, expect, it } from 'vitest';
import playwrightConfig from '../playwright.config';

describe('Playwright persistence isolation', () => {
  it('uses a dedicated mock server and run-specific data/media paths without reuse', () => {
    const config = playwrightConfig as {
      use: { baseURL: string };
      webServer?: {
        command: string;
        reuseExistingServer?: boolean;
      };
    };
    const port = new URL(config.use.baseURL).port;

    expect(port).not.toBe('3000');
    expect(config.webServer?.reuseExistingServer).toBe(false);
    expect(config.webServer?.command).toContain('MOCK_AI=true');
    expect(config.webServer?.command).toMatch(/DATA_DIR=\S+/);
    expect(config.webServer?.command).toMatch(/MEDIA_STORAGE_PATH=\S+/);
  });
});
