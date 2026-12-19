import { chromium, defineConfig } from '@playwright/test';

process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';
if (process.env.DEBUG) throw new Error('Disable debug logging for private presentation checks.');

export default defineConfig({
  testDir: 'playwright/live-presentation/quality',
  testMatch: 'matrix.quality.ts',
  workers: 1,
  retries: 0,
  reporter: 'list',
  timeout: 18_000_000,
  expect: { timeout: 30_000 },
  use: {
    baseURL: process.env.PRESENTATION_LIVE_WEB_ORIGIN,
    launchOptions: { executablePath: chromium.executablePath() },
    viewport: { width: 1440, height: 960 },
    trace: 'off',
    video: 'off',
    screenshot: 'off',
    actionTimeout: 30_000,
    navigationTimeout: 30_000,
  },
});
