import { expect } from '@playwright/test';

import { mockGooglePicker, pickDriveFile } from '../../support/google-picker';
import { fixtureHTML, test } from '../../support/integrations-server';

declare global {
  interface Window {
    recordTestCalendarNotification(action: 'show' | 'close', title: string, tag: string): Promise<void>;
  }
}

test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

// Exercise Calendar and recording together with a simulated Google account and audio input.
test('a dismissed reminder survives reload and a rescheduled meeting creates private, transcribed notes', async ({
  page,
  integrationsURL,
  context,
}, testInfo) => {
  await context.grantPermissions(['microphone']);
  await mockGooglePicker(page);
  const event = {
    id: 'planning',
    summary: 'Product planning',
    hangoutLink: 'https://meet.google.com/abc-defg-hij',
    start: { dateTime: '' },
    end: { dateTime: new Date(Date.now() + 60 * 60_000).toISOString() },
    attendees: [{ email: 'alice@example.com', displayName: 'Alice' }],
  };
  const requests: Record<string, unknown>[] = [];
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  await context.route('https://meet.google.com/**', (route) => route.fulfill({ body: 'Meeting opened' }));
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = route.request().postDataJSON() as Record<string, unknown> | null;
    let data: unknown = {};

    if (path === '/api/server-info') data = { connections: ['google-drive', 'google-calendar'], enable_meeting: true };
    else if (path.endsWith('/settings')) data = { ai_model: '' };
    else if (path.endsWith('/settings/meeting-notes')) return route.fulfill({ status: 404 });
    else if (path.endsWith('/view/workspace'))
      data = {
        view_id: 'workspace',
        children: [
          { view_id: 'someone-else', is_space: true, is_private: true, created_by: '626259007224418305' },
          { view_id: 'unknown-creator', is_space: true, is_private: true },
        ],
      };
    else if (path === '/api/integrations/connections')
      data = {
        connections: [
          {
            id: 'drive-personal',
            provider: 'google-drive',
            account_identifier: 'personal@example.com',
            status: 'active',
          },
          { id: 'drive-work', provider: 'google-drive', account_identifier: 'work@example.com', status: 'active' },
          { id: 'calendar', provider: 'google-calendar', account_identifier: 'work@example.com', status: 'active' },
        ],
      };
    else if (path === '/api/integrations/proxy') {
      requests.push(body!);
      const endpoint = body?.endpoint as string;

      if (endpoint.startsWith('/drive/'))
        data = {
          data: { id: 'private-file', name: 'Private roadmap', mimeType: 'application/vnd.google-apps.document' },
        };
      else {
        event.start.dateTime ||= new Date(Date.now() + 60_000).toISOString();
        data = { data: endpoint.endsWith('/planning') ? event : { items: [event] } };
      }
    } else if (path.endsWith('/token')) data = { access_token: 'test-google-token' };
    else if (path.endsWith('/streaming-token')) data = { token: 'test-ephemeral-token', expires_in_seconds: 60 };
    else if (path.endsWith('/update-used-transcribe-duration')) data = { remaining_duration: 3600 };

    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ code: 0, data, message: '' }) });
  });
  await page.routeWebSocket('wss://streaming.assemblyai.com/**', (socket) => {
    socket.send(JSON.stringify({ type: 'Begin', id: 'session' }));
    let receivedAudio = false;

    socket.onMessage((message) => {
      if (typeof message === 'string' && message.includes('Terminate')) {
        socket.send(
          JSON.stringify({
            type: 'Turn',
            turn_order: 1,
            end_of_turn: true,
            transcript: 'Last decision: launch tomorrow.',
          })
        );
        socket.send(JSON.stringify({ type: 'Termination' }));
      } else if (!receivedAudio) {
        receivedAudio = true;
        socket.send(
          JSON.stringify({
            type: 'Turn',
            turn_order: 0,
            end_of_turn: true,
            transcript: 'We agreed to ship the roadmap on Friday.',
          })
        );
        socket.send(JSON.stringify({ type: 'Turn', turn_order: 1, end_of_turn: false, transcript: 'Last decision' }));
      }
    });
  });
  await page.route('**/integrations-fixture', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: fixtureHTML('integrations'),
    })
  );
  await page.goto(new URL('/integrations-fixture', integrationsURL).href);
  // This file's launch options give it a worker of its own, and so a Vite
  // server that compiles the app from nothing: allow for that first load.
  const chooseWorkAccount = page.getByRole('button', { name: 'Choose from work@example.com' });
  const reminder = page.getByText('Upcoming meeting in 1 minute', { exact: true });

  await expect(chooseWorkAccount).toBeVisible({ timeout: 60_000 });
  await expect(reminder).toBeVisible();
  const prompt = page.getByRole('status').filter({ has: reminder });

  await expect(prompt).toContainText('Product planning is starting soon');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((dark) => document.documentElement.setAttribute('data-dark-mode', String(dark)), theme === 'dark');
    await prompt.screenshot({ path: testInfo.outputPath(`reminder-${theme}.png`), animations: 'disabled' });
  }

  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(reminder).toHaveCount(0);
  await page.reload();
  await chooseWorkAccount.click();
  await pickDriveFile(page);
  await expect(page.getByTestId('selected-file')).toHaveText('Private roadmap · work@example.com');
  expect(
    requests.some(
      (request) => request.connection_id === 'drive-work' && request.endpoint === '/drive/v3/files/private-file'
    )
  ).toBe(true);
  await expect(reminder).toHaveCount(0);
  event.start.dateTime = new Date(Date.now() + 75_000).toISOString();
  await page.reload();
  await expect(reminder).toBeVisible();
  const popup = page.waitForEvent('popup');

  await page.getByRole('button', { name: 'Start transcribing', exact: true }).click();
  const meeting = await popup;

  await expect(meeting).toHaveURL(event.hangoutLink);
  await page.bringToFront();
  await expect(page.getByRole('heading', { name: /Product planning/ })).toBeVisible();
  await expect(page.getByTestId('space-permission')).toHaveText('1');
  await expect(page.getByTestId('meeting-parent')).toBeEmpty();
  await expect(page.getByTestId('document-content')).toContainText('Alice (alice@example.com)');
  await page.getByRole('button', { name: 'Start transcribing', exact: true }).click();
  await expect(page.getByText('Transcribing…', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('document-content')).toContainText('We agreed to ship the roadmap on Friday.');
  await page.getByRole('button', { name: 'Stop transcribing', exact: true }).click();
  await expect(page.getByText('Transcription saved', { exact: true })).toBeVisible();
  await expect(page.getByTestId('document-content')).toContainText('Last decision: launch tomorrow.');
  const document = JSON.parse((await page.getByTestId('document-content').textContent()) ?? '{}');
  const text = Object.values<string>(document.data.document.meta.text_map);

  expect(text.filter((value) => value.startsWith('Last decision'))).toEqual(['Last decision: launch tomorrow.']);
  await expect(page.getByRole('button', { name: 'Start transcribing', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('connected-features.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('a meeting cancelled after the reminder closes its notification and reserved Meet window', async ({
  page,
  context,
  integrationsURL,
}) => {
  const notices: { action: string; title: string; tag: string }[] = [];

  await page.exposeFunction('recordTestCalendarNotification', (action: string, title: string, tag: string) => {
    notices.push({ action, title, tag });
  });
  await page.addInitScript(() => {
    // Record the granted notification's lifecycle inside this browser context.
    Object.defineProperty(window, 'Notification', {
      value: class {
        static permission = 'granted';
        constructor(private title: string, private options: NotificationOptions) {
          void window.recordTestCalendarNotification('show', title, options.tag ?? '');
        }
        close() {
          void window.recordTestCalendarNotification('close', this.title, this.options.tag ?? '');
        }
      },
    });
  });
  let cancelled = false;
  let eventReads = 0;
  let startTime = '';
  const meetNavigations: string[] = [];

  await context.route('https://meet.google.com/**', (route) => {
    meetNavigations.push(route.request().url());
    return route.fulfill({ body: 'Test meeting' });
  });
  await page.route('**/api/server-info{,?**}', (route) =>
    route.fulfill({ json: { code: 0, data: { connections: ['google-calendar'], enable_meeting: true } } })
  );
  await page.route('**/api/integrations/connections{,?**}', (route) =>
    route.fulfill({ json: { code: 0, data: { connections: [{ id: 'calendar', provider: 'google-calendar', status: 'active' }] } } })
  );
  await page.route('**/api/integrations/proxy', (route) => {
    // A cold Vite server may take a minute to reach its first calendar read.
    startTime ||= new Date(Date.now() + 60_000).toISOString();
    const { endpoint } = route.request().postDataJSON() as { endpoint: string };
    const single = endpoint.endsWith('/planning');

    if (single) eventReads++;
    const event = {
      id: 'planning',
      summary: 'Product planning',
      hangoutLink: 'https://meet.google.com/abc-defg-hij',
      start: { dateTime: startTime },
      status: cancelled ? 'cancelled' : 'confirmed',
    };

    return route.fulfill({ json: { code: 0, data: { data: single ? event : { items: [event] } } } });
  });
  await page.route('**/integrations-fixture', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('integrations') })
  );
  await page.goto(new URL('/integrations-fixture', integrationsURL).href);
  const start = page.getByRole('button', { name: 'Start transcribing', exact: true });

  await expect(start).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => notices.map((notice) => notice.action)).toEqual(['show']);
  expect(notices[0].title).toBe('Upcoming meeting in 1 minute');
  expect(notices[0].tag).toBeTruthy();

  cancelled = true;
  const popup = page.waitForEvent('popup');

  await start.click();
  const meetWindow = await popup;

  await expect.poll(() => meetWindow.isClosed()).toBe(true);
  await expect(start).toHaveCount(0);
  await expect.poll(() => notices).toEqual([notices[0], { ...notices[0], action: 'close' }]);
  expect(eventReads).toBe(2);
  expect(meetNavigations).toEqual([]);
  await expect(page.getByTestId('document-content')).toHaveCount(0);
});
