import { chromium, defineConfig, devices } from '@playwright/test';

import base from './playwright.integrations.config';

export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: '**/code-block*.spec.ts',
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    ...base.use,
    ...devices['Desktop Chrome'],
    // Slate resolves Redo from the user agent. Match Playwright's native keyboard.
    userAgent: undefined,
    launchOptions: { executablePath: process.env.CI ? undefined : chromium.executablePath() },
  },
  projects: [
    { name: 'chromium-light', use: { colorScheme: 'light' } },
    { name: 'chromium-dark', use: { colorScheme: 'dark' } },
  ],
});
