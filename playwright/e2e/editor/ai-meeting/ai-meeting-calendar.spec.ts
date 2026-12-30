import { expect, test } from '@playwright/test';

import { calendarMeetingPage, createCalendarMeetingPage } from '../../../../src/application/integrations/meeting-page-payload';
import type {
  CreateSpaceWithInitialPageResponse,
  SpacePermissionResponse,
  View,
} from '../../../../src/application/types';
import { signInAndWaitForApp } from '../../../support/auth-flow-helpers';
import { apiGet, apiPost, browserAccessToken } from '../../../support/dashboard-shared-helpers';
import { SidebarSelectors } from '../../../support/selectors';
import { mockServerInfoPreservingCapabilities } from '../../../support/server-info-helpers';
import { generateRandomEmail } from '../../../support/test-config';

declare global {
  interface Window {
    reportMeetingCapture(source: string): Promise<void>;
  }
}

test('a connected Google Calendar shows reminders without automatically starting capture', async ({
  page,
  request,
}) => {
  await mockServerInfoPreservingCapabilities(page, { ai_enabled: true, enable_meeting: true });
  await page.route('**/api/integrations/connections{,?**}', (route) =>
    route.fulfill({
      json: { code: 0, data: { connections: [{ id: 'calendar', provider: 'google-calendar', status: 'active' }] } },
    })
  );

  const calendarReads: string[] = [];
  const captureRequests: string[] = [];

  await page.exposeFunction('reportMeetingCapture', (source: string) => {
    captureRequests.push(source);
  });
  await page.addInitScript(() => {
    for (const method of ['getUserMedia', 'getDisplayMedia'] as const) {
      if (navigator.mediaDevices?.[method]) {
        Object.defineProperty(navigator.mediaDevices, method, {
          value: async () => {
            await window.reportMeetingCapture(method);
            throw new DOMException('Capture disabled in this test', 'NotAllowedError');
          },
        });
      }
    }
  });
  await page.route('**/api/integrations/proxy', (route) => {
    const { endpoint } = route.request().postDataJSON() as { endpoint: string };

    if (!endpoint.startsWith('/calendar/')) return route.fallback();
    calendarReads.push(endpoint);
    const event = {
      id: 'planning',
      summary: 'Product planning',
      hangoutLink: 'https://meet.google.com/abc-defg-hij',
      start: { dateTime: new Date(Date.now() + 60_000).toISOString() },
    };

    return route.fulfill({
      json: { code: 0, data: { data: endpoint.endsWith('/planning') ? event : { items: [event] } } },
    });
  });
  page.on('request', (req) => {
    if (/\/v2\/(streaming-token|update-used-transcribe-duration)$/.test(new URL(req.url()).pathname)) {
      captureRequests.push(new URL(req.url()).pathname);
    }
  });

  await signInAndWaitForApp(page, request, generateRandomEmail());
  const reminder = page.getByText('Upcoming meeting in 1 minute', { exact: true });
  const startButton = page.getByRole('button', { name: 'Start transcribing', exact: true });

  await expect(reminder).toBeVisible({ timeout: 30_000 });
  await expect(startButton).toBeVisible();

  await page.reload();
  await expect(SidebarSelectors.pageHeader(page)).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(reminder).toBeVisible({ timeout: 30_000 });
  await expect(startButton).toBeVisible();
  expect(calendarReads.length).toBeGreaterThan(0);
  expect(captureRequests).toEqual([]);
});

test('Cloud accepts the first calendar notes page in a new private space and Web reopens the attendee notes', async ({
  page,
  request,
}) => {
  await mockServerInfoPreservingCapabilities(page, { ai_enabled: true, enable_meeting: true });
  await signInAndWaitForApp(page, request, generateRandomEmail());
  await expect(page).toHaveURL(/\/app\/[0-9a-f-]{36}/);
  const workspaceId = new URL(page.url()).pathname.split('/')[2];
  const token = await browserAccessToken(page);
  const notes = calendarMeetingPage(
    {
      workspaceId,
      connectionId: 'calendar',
      id: 'planning',
      summary: 'Planning',
      start: Date.now(),
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      attendees: [{ email: 'attendee@example.test' }],
    },
    'Planning notes',
    'Attendees'
  );

  // Send the production payload to the real endpoint; the component fixture accepts any payload.
  const created = await createCalendarMeetingPage(
    {
      createSpaceWithInitialPage: (payload) =>
        apiPost<CreateSpaceWithInitialPageResponse>(request, token, `/api/workspace/${workspaceId}/v2/space`, payload),
    },
    undefined,
    notes,
    'Meeting'
  );

  await page.goto(`/app/${workspaceId}/${created.view_id}`);
  const block = page.locator('.ai-meeting-block');

  await expect(block.getByText('attendee@example.test', { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(block.getByText('attendee@example.test', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(block.getByRole('button', { name: 'Open in AppFlowy', exact: true })).toBeEnabled();
  await block.getByRole('button', { name: 'Transcription options', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Start in browser', exact: true })).toBeEnabled();
  await page.keyboard.press('Escape');

  const view = await apiGet<View>(request, token, `/api/workspace/${workspaceId}/view/${created.view_id}?depth=0`);

  expect(view.parent_view_id).toBeTruthy();
  const space = await apiGet<SpacePermissionResponse>(
    request,
    token,
    `/api/workspace/${workspaceId}/spaces/${view.parent_view_id}/permission`
  );

  expect(space.permission.visibility).toBe('private');
});
