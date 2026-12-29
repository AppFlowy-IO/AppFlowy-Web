import { expect } from '@playwright/test';
import protobuf from 'protobufjs/minimal.js';

import { allowConnection, startConnection, test, WORKSPACE_ID } from '../../support/connections';
import { fixtureHTML } from '../../support/integrations-server';

test('Outlook uses OAuth and saves selected calendars across panel reloads', async ({ page, connectionApp }) => {
  connectionApp.providers.push('outlook-calendar');
  await connectionApp.open();
  await expect(page.getByTestId('connect-icloud-calendar')).toBeDisabled();
  await expect(page.getByRole('status')).toContainText('iCloud Calendar. Ask your administrator');
  await allowConnection(await startConnection(page, 'outlook-calendar'));

  const email = 'outlook-calendar-1@example.test';
  const row = page.getByRole('row').filter({ hasText: email });
  const choose = row.getByRole('button', { name: 'Choose calendars' });

  await expect(choose).toBeEnabled();
  const connection = connectionApp.connections[0];

  await page.route('**/api/integrations/calendars/list', (route) => {
    expect(route.request().postDataJSON()).toEqual({ workspace_id: WORKSPACE_ID, connection_id: connection.id });
    return route.fulfill({
      json: {
        code: 0,
        data: [
          { id: 'main', name: 'Personal schedule', is_primary: true },
          { id: 'work+/id=', name: 'Team schedule', is_primary: false },
        ],
      },
    });
  });
  await choose.click();
  const main = page.getByRole('checkbox', { name: 'Personal schedule' });
  const team = page.getByRole('checkbox', { name: 'Team schedule' });

  await expect(main).toBeChecked();
  await expect(team).not.toBeChecked();
  await main.uncheck();
  await team.check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(team).toBeHidden();
  await page.reload();
  await choose.click();
  await expect(main).not.toBeChecked();
  await expect(team).toBeChecked();
  expect(connectionApp.requests.some((request) => request.url().endsWith('/integrations/proxy'))).toBe(false);
});

test('iCloud protects the app password on an HTTP installation', async ({ page, connectionApp }) => {
  connectionApp.providers.push('icloud-calendar');
  await connectionApp.open();
  await expect(page.getByTestId('connect-outlook-calendar')).toBeDisabled();
  await page.getByTestId('connect-icloud-calendar').click();
  await expect(page.getByText(/enable HTTPS before connecting iCloud Calendar/)).toBeVisible();
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  expect(connectionApp.authorizations).toHaveLength(0);
  expect(connectionApp.requests.some((request) => request.method() === 'POST')).toBe(false);
});

test('Meetings uses both Outlook and iCloud calendars and opens the existing note for the selected instance', async ({
  page,
  integrationsURL,
}) => {
  const accounts = [
    { id: 'ms', provider: 'outlook-calendar', status: 'active' },
    { id: 'apple', provider: 'icloud-calendar', status: 'active' },
  ];
  const now = Date.now();
  const occurrences: unknown[] = [];
  let remoteNote = false;

  await page.route('**/meetings-fixture', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('integrations') })
  );
  await page.route('**/api/server-info**', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          enable_meeting: true,
          ai_enabled: true,
          supports_meeting_notes: true,
          connections: accounts.map(({ provider }) => provider),
        },
      },
    })
  );
  await page.route('**/api/meeting/workspace/v2/notes**', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          items: remoteNote
            ? [
                {
                  meeting_id: 'shared',
                  started_at_ms: now + 86400000,
                  created_at_ms: now,
                  filing_label: '',
                  title: 'Notes from Desktop',
                  attendees: [],
                },
              ]
            : [],
        },
      },
    })
  );
  await page.route('**/api/integrations/connections{,?**}', (route) =>
    route.fulfill({ json: { code: 0, data: { connections: accounts } } })
  );
  await page.route('**/api/integrations/calendars/list', (route) => {
    const { connection_id } = route.request().postDataJSON();

    return route.fulfill({
      json: { code: 0, data: [{ id: connection_id + '/+123=', name: 'Meetings', is_primary: connection_id === 'ms' }] },
    });
  });
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route('**/api/integrations/calendars/events?**', async (route) => {
    expect(new URL(route.request().url()).searchParams.get('limit')).toBe('100');
    expect(route.request().method()).toBe('GET');
    const { connection_id, calendar_id, cursor } = JSON.parse(
      Buffer.from(route.request().headers()['x-appflowy-calendar-query'], 'base64url').toString('utf8')
    );
    const apple = connection_id === 'apple';

    expect(calendar_id).toBe(connection_id + '/+123=');
    if (apple && !cursor) {
      return route.fulfill({ json: { code: 0, data: { items: [], next_cursor: 'page-two' } } });
    }

    if (apple) {
      expect(cursor).toBe('page-two');
      await held;
    }

    return route.fulfill({
      json: {
        code: 0,
        data: {
          items: [
            {
              id: 'instance',
              title: apple ? 'iCloud review' : 'Outlook standup',
              start: new Date(now + 3600000).toISOString(),
              end: new Date(now + 7200000).toISOString(),
              declined: false,
              attendees: [],
              meeting_url: apple
                ? 'https://facetime.apple.com/join#room'
                : 'https://teams.microsoft.com/l/meetup-join/team',
            },
          ],
        },
      },
    });
  });
  await page.route('**/api/meeting/workspace/v2/occurrence', (route) => {
    occurrences.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        code: 0,
        data: {
          note: {
            target: {
              view_id: 'existing',
              document_id: 'existing',
              block_id: 'block',
            },
          },
        },
      },
    });
  });
  await page.goto(new URL('/meetings-fixture', integrationsURL).href, { waitUntil: 'commit' });
  const trigger = page.getByRole('button', { name: 'Meetings', exact: true });

  await expect(trigger).toBeVisible({ timeout: 90_000 });
  await trigger.click();
  await expect(page.getByText('Outlook standup')).toBeVisible();
  await expect(page.getByText('iCloud review')).toHaveCount(0);
  release();
  await expect(page.getByText('iCloud review')).toBeVisible();
  remoteNote = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Notes from Desktop')).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: 'iCloud review' });

  await row.getByRole('button', { name: /Prepare/ }).click();
  await expect
    .poll(() => occurrences)
    .toEqual([
      {
        occurrence: { connection_id: 'apple', calendar_id: 'apple/+123=', event_id: 'instance' },
      },
    ]);
  await expect(page.getByTestId('opened')).toHaveText('existing/block');
});

test('conditional upcoming events preview a push, then reconcile changes missed by the socket', async ({ page, integrationsURL }) => {
  await page.addInitScript(() => {
    localStorage.setItem('token', JSON.stringify({
      user: { id: 'test-user' }, access_token: 'fixture', refresh_token: 'fixture', expires_at: 4102444800,
    }));
  });
  await page.route('**/meetings-fixture', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('integrations') })
  );
  await page.route('**/api/server-info**', (route) =>
    route.fulfill({ json: { code: 0, data: {
      enable_meeting: true, ai_enabled: true, supports_meeting_notes: true, connections: ['outlook-calendar'],
    } } })
  );
  await page.route('**/api/meeting/workspace/v2/notes**', (route) =>
    route.fulfill({ json: { code: 0, data: { items: [] } } })
  );
  await page.route('**/api/integrations/connections{,?**}', (route) =>
    route.fulfill({ json: { code: 0, data: { connections: [{ id: 'ms', provider: 'outlook-calendar', status: 'active' }] } } })
  );
  await page.route('**/api/integrations/calendars/list', (route) =>
    route.fulfill({ json: { code: 0, data: [{ id: 'main', name: 'Work', is_primary: true }] } })
  );
  // Keep the two-minute check within the same UTC calendar window.
  const now = Date.UTC(2026, 11, 15, 12);

  await page.clock.install({ time: now });
  const invitation = {
    id: 'event', title: 'Pushed invite', start: new Date(now + 3600000).toISOString(),
    end: new Date(now + 7200000).toISOString(), attendees: [], declined: false,
    meeting_url: 'https://teams.microsoft.com/l/meetup-join/conference',
  };
  const original = { ...invitation, id: 'old', title: 'Canceled while offline', meeting_url: 'https://meet.google.com/abc-defg-hij' };
  const validators: Array<string | undefined> = [];
  let confirm!: () => void;
  const revalidation = new Promise<void>((resolve) => { confirm = resolve; });
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });

  await page.route('**/api/integrations/calendars/events?**', async (route) => {
    const req = route.request();

    validators.push(req.headers()['if-none-match']);
    const count = validators.length;

    if (count === 2) {
      await revalidation;
      return route.fulfill({ status: 304, headers: { etag: 'W/"old"' } });
    }

    if (count === 3) await held;
    if (count === 4) {
      return route.fulfill({
        headers: { etag: 'W/"empty"', 'cache-control': 'private, no-cache' },
        json: { code: 0, data: { items: [] } },
      });
    }

    const first = count === 1;

    return route.fulfill({
      headers: { etag: first ? 'W/"old"' : 'W/"new"', 'cache-control': 'private, no-cache' },
      json: { code: 0, data: { items: first ? [original] : [{ ...invitation, title: 'Confirmed by provider' }] } },
    });
  });
  await page.goto(new URL('/meetings-fixture', integrationsURL).href, { waitUntil: 'commit' });
  await page.getByRole('button', { name: 'Meetings', exact: true }).click();
  const meetings = page.getByRole('region', { name: 'Meetings', exact: true });

  const refresh = meetings.getByRole('button', { name: 'Refresh meetings' });

  await expect(meetings.getByText(original.title)).toBeVisible();
  await expect(refresh).toBeEnabled();
  await page.getByRole('link', { name: 'Workspace page' }).click();
  await expect(meetings).toBeHidden();
  await page.getByRole('button', { name: 'Meetings', exact: true }).click();
  try {
    await expect.poll(() => validators.length).toBe(2);
    // The page must already show the cached row while the 304 is held.
    await expect(meetings.getByText(original.title)).toBeVisible();
    await expect(meetings.getByRole('link', { name: 'Join' })).toHaveCount(0);
    await expect(refresh).toBeDisabled();
  } finally {
    confirm();
  }

  await expect(refresh).toBeEnabled();
  await expect(meetings.getByText(original.title)).toBeVisible();
  await expect(meetings.getByRole('link', { name: 'Join' })).toHaveAttribute('href', original.meeting_url);
  const frame = protobuf.Writer.create().uint32(18).fork().uint32(122).fork()
    .uint32(10).string('workspace').uint32(18).string('ms').uint32(26).string('main')
    .uint32(34).string(JSON.stringify([invitation])).ldelim().ldelim().finish();

  await page.evaluate((bytes) => {
    window.dispatchEvent(new CustomEvent('test-workspace-frame', { detail: new Uint8Array(bytes) }));
  }, Array.from(frame));
  try {
    await expect(meetings.getByText(invitation.title)).toBeVisible();
    await expect.poll(() => validators.length).toBe(3);
    expect(validators).toEqual([undefined, 'W/"old"', 'W/"old"']);
  } finally {
    release();
  }

  await expect(meetings.getByText('Confirmed by provider')).toBeVisible();
  await expect(meetings.getByText(original.title)).toHaveCount(0);
  await expect(meetings.getByText(invitation.title)).toHaveCount(0);

  // No socket frame at all for the second cancellation.
  await page.clock.fastForward('02:01');
  await expect(meetings.getByText('No upcoming calls in the next 7 days.')).toBeVisible();
  expect(validators).toEqual([undefined, 'W/"old"', 'W/"old"', 'W/"new"']);
  await expect(meetings.getByText('Confirmed by provider')).toHaveCount(0);
});
