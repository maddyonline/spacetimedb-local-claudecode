import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'e2e.test.ts',
  timeout: 60000,
  use: {
    browserName: 'chromium',
    headless: true,
  },
});
