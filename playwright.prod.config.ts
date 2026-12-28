import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Same specs against the production build (`astro build` + `astro preview`).
// Port 4392 stays clear of the dev server used by `pnpm test:e2e`.
export default defineConfig({
  ...base,
  retries: 1,
  use: { ...base.use, baseURL: 'http://127.0.0.1:4392' },
  webServer: {
    command: 'pnpm build && pnpm preview --host 127.0.0.1 --port 4392',
    url: 'http://127.0.0.1:4392',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
