import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import { defineConfig, devices } from '@playwright/test';

const executable = path.join(
  homedir(),
  'Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
);

// Playwright owns a fresh temporary profile. Never connect to an existing browser.
if (!process.env.CI && !existsSync(executable))
  throw new Error('An isolated Chrome for Testing installation is required.');
export default defineConfig({
  testDir: './playwright/e2e/integrations',
  testMatch: ['block-link.spec.ts', 'simple-table-integrity.spec.ts'],
  // These tests use the real clipboard. Keep themes serial to avoid competing writes.
  workers: 1,
  forbidOnly: !!process.env.CI,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    // Keep Slate's modifier/Redo detection consistent with the actual browser platform.
    userAgent: undefined,
    permissions: ['clipboard-read', 'clipboard-write'],
    launchOptions: { executablePath: process.env.CI ? undefined : executable },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'block-link-light', use: { colorScheme: 'light' } },
    { name: 'block-link-dark', use: { colorScheme: 'dark' } },
  ],
});
