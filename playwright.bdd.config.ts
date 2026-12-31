import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';
import { defineBddConfig } from 'playwright-bdd';

// The local chat command uses the same-origin Vite proxies for the split development stack.
if (process.env.RUN_PAGE_STARTER_LOCAL === '1') {
  process.env.BASE_URL ||= 'http://localhost:3000';
  const web = new URL(process.env.BASE_URL);

  process.env.APPFLOWY_BASE_URL ||= web.origin;
  process.env.APPFLOWY_GOTRUE_BASE_URL ||= new URL('/gotrue', web).href;
  process.env.APPFLOWY_WS_BASE_URL ||= new URL('/ws/v2', web).href.replace(/^http/, 'ws');
}

dotenv.config();

const testDir = defineBddConfig({
  features: 'playwright/bdd/features/**/*.feature',
  steps: 'playwright/bdd/steps/**/*.ts',
  outputDir: 'playwright/.features-gen',
});

function optInSuites(): RegExp | undefined {
  const skipped = [
    ...(process.env.CLOUD_WITHOUT_MEETING_NOTE_ROWS === '1' ? ['@meeting-note-paging'] : []),
    // Disposable local services only. These suites exercise different Cloud versions.
    ...(process.env.RUN_MEETING_CLOUD === '1' ? [] : ['@meeting-cloud']),
    ...(process.env.RUN_MEETING_LEGACY === '1' ? [] : ['@meeting-legacy']),
    // Requires a Cloud with the durable row template worker (Cloud Premium #1836).
    ...(process.env.RUN_CLOUD_TEMPLATE_SCHEDULES === '1' ? [] : ['@cloud-template-schedules']),
    // Requires the worker to resolve This page on scheduled relation properties.
    ...(process.env.RUN_CLOUD_TEMPLATE_SELF_RELATIONS === '1' ? [] : ['@cloud-template-self-relations']),
    // Requires the Cloud scheduler to persist multiple weekdays on one weekly rule.
    ...(process.env.RUN_CLOUD_TEMPLATE_WEEKDAYS === '1' ? [] : ['@cloud-template-weekdays']),
    ...(process.env.RUN_LARGE_DATABASE ? [] : ['@large-database']),
    ...(process.env.RUN_DASHBOARD_PERF ? [] : ['@dashboard-perf']),
    ...(process.env.RUN_NATHAN_EMPLOYEES ? [] : ['@nathan-employees']),
    ...(process.env.RUN_DASHBOARD_PUBLISH_FIXTURE === '1' ? [] : ['@dashboard-publish-fixture']),
    ...(process.env.RUN_REF_PAGES_TEST ? [] : ['@local-ref-pages']),
    // Needs AppFlowy-Cloud-Premium#1539 (paginated database PDFs on a chosen paper). Remove once
    // CI's Cloud image includes it.
    ...(process.env.RUN_CLOUD_DATABASE_PDF_LAYOUT ? [] : ['@cloud-database-pdf-layout']),
    // Needs a Cloud nginx.conf whose CORS allow-list has x-request-time and x-request-stream-id
    // (mention plan MEN-CLOUD-03) when Web and the API are on different origins, as in CI. Without
    // it, Web drops both headers from mention searches. Remove once CI's Cloud image includes it.
    ...(process.env.RUN_CLOUD_MENTION_STREAM_HEADERS ? [] : ['@cloud-mention-stream-headers']),
    // Needs AppFlowy-Cloud-Premium#1743 (a member's own removal also ends access that a group or a
    // space gives them). Remove once CI's Cloud image includes it.
    ...(process.env.RUN_CLOUD_OWN_REMOVAL ? [] : ['@cloud-own-removal']),
    // Needs AppFlowy-Cloud-Premium#2033 (the Share menu learns who has access only through a group).
    // Remove once CI's Cloud image includes it.
    ...(process.env.RUN_CLOUD_GROUP_ACCESS_SOURCE ? [] : ['@cloud-group-access-source']),
    // Needs AppFlowy-Cloud-Premium#2034 (sharing settings of a single page). Remove once CI's
    // Cloud image includes it.
    ...(process.env.RUN_CLOUD_PAGE_SHARING ? [] : ['@cloud-page-sharing']),
    // Needs a Cloud that gives a copied page its own views of the databases linked to its blocks.
    // Remove once CI's Cloud image includes it.
    ...(process.env.RUN_CLOUD_COPY_LINKED_DATABASES ? [] : ['@cloud-copy-linked-databases']),
    // Needs no newer Cloud any more: the app gives the dashboards of a copied page their own views.
    // Remove once this scenario has passed in CI.
    ...(process.env.RUN_CLOUD_COPIED_DASHBOARD_VIEWS ? [] : ['@cloud-copied-dashboard-views']),
    // Needs a Cloud whose server info has `enable_conditional_colors`.
    // Remove once CI's Cloud image includes it.
    ...(process.env.RUN_CLOUD_CONDITIONAL_COLOR ? [] : ['@conditional-color']),
    // Needs AppFlowy-Cloud-Premium#1744 (page verification). Remove once CI's Cloud image includes it.
    ...(process.env.RUN_CLOUD_PAGE_VERIFICATION ? [] : ['@page-verification']),
    ...(process.env.RUN_PAGE_STARTER_LOCAL === '1' ? [] : ['@page-starter-live', '@page-source-boundary']),
    // Needs a Cloud whose AI service and Search take chat mentions, which no released image has yet.
    // Remove once CI's Cloud image includes them.
    ...(process.env.RUN_CHAT_QUESTION_MENTIONS === '1' ? [] : ['@chat-question-mentions']),
    ...(process.env.APPFLOWY_E2E_MODEL_RECORDER_URL ? [] : ['@page-starter-recording', '@chat-mentions-recording']),
  ];

  return skipped.length > 0 ? new RegExp(skipped.join('|')) : undefined;
}

export default defineConfig({
  testDir,
  testMatch: '**/*.spec.js',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // Opt-in suites: the 5000-row database takes minutes to seed (RUN_LARGE_DATABASE=1), and the
  // nathan@appflowy.io employees database only exists on a local server (RUN_NATHAN_EMPLOYEES=1).
  // The existing Nathan/Annie reference fixture is also local-only (RUN_REF_PAGES_TEST=1).
  grepInvert: optInSuites(),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI
    ? [['list'], ['html'], ['github'], ['json', { outputFile: 'playwright-report/report.json' }]]
    : 'list',
  timeout: 120000,
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:3000',
    viewport: { width: 1440, height: 900 },
    // Keep credentials and streaming tokens out of traces for live account fixtures.
    trace: process.env.RUN_DASHBOARD_PUBLISH_FIXTURE === '1' ||
      process.env.RUN_MEETING_CLOUD === '1' ||
      process.env.RUN_MEETING_LEGACY === '1'
      ? 'off'
      : 'on-first-retry',
    screenshot: 'only-on-failure',
    video: process.env.PLAYWRIGHT_VIDEO === 'on'
      ? { mode: 'on', size: { width: 1440, height: 900 } }
      : 'off',
    actionTimeout: 15000,
    navigationTimeout: 15000,
    bypassCSP: true,
    permissions: ['clipboard-read', 'clipboard-write'],
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        launchOptions: {
          // Optional pause between actions so recorded videos are easy to follow.
          slowMo: Number(process.env.PLAYWRIGHT_SLOW_MO) || undefined,
          args: [
            '--disable-gpu-sandbox',
            '--no-sandbox',
            '--disable-dev-shm-usage',
            '--force-device-scale-factor=1',
            // Respondent contexts share the browser's trust in CI's localhost key.
            ...(process.env.APPFLOWY_TEST_TLS_SPKI
              ? [`--ignore-certificate-errors-spki-list=${process.env.APPFLOWY_TEST_TLS_SPKI}`]
              : []),
          ],
        },
      },
    },
  ],
  expect: {
    timeout: 15000,
  },
});
