import { chromium, defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './playwright/e2e/integrations',
  testMatch: '**/bookmark*.spec.ts',
  // Each theme owns its browser context and Vite worker. Run the two projects
  // together so browser installation does not consume the CI test budget.
  workers: process.env.CI ? 2 : 1,
  forbidOnly: !!process.env.CI,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    userAgent: undefined,
    // Playwright launches its managed testing browser with a temporary profile.
    launchOptions: { executablePath: chromium.executablePath() },
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'bookmark-light', use: { colorScheme: 'light' } },
    { name: 'bookmark-dark', use: { colorScheme: 'dark' } },
  ],
});
