import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

const E2E_PORT = 3107;
const runRoot = mkdtempSync(join(tmpdir(), 'mediaforge-e2e-'));
const dataDir = join(runRoot, 'data').replaceAll('\\', '/');
const mediaStoragePath = join(runRoot, 'media').replaceAll('\\', '/');
mkdirSync(dataDir, { recursive: true });
mkdirSync(mediaStoragePath, { recursive: true });

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
  },
  webServer: {
    command: `cross-env HOST=127.0.0.1 PORT=${E2E_PORT} MOCK_AI=true MEDIAFORGE_ALLOW_LOCAL_PROVIDERS=1 DATA_DIR="${dataDir}" MEDIA_STORAGE_PATH="${mediaStoragePath}" npm run dev:mock`,
    url: `http://127.0.0.1:${E2E_PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
