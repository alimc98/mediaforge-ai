import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  // Next uses `jsx: preserve` (its own compiler handles the runtime);
  // vitest must transform JSX itself, so pin the automatic runtime here.
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    globals: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});