import { expect, type Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

const endpoint = '/api/workspace/team/database/tasks/automation';
const row = '53468847-d2e3-42f7-8581-8e66fa66fedb';
const title = 'Review launch plan ' + 'at the annual customer planning meeting '.repeat(3) + 'North';
const manual = {
  id: 'review',
  name: 'Review launch plan',
  owner_uid: '52',
  status: 'active',
  revision: 1,
  enabled: true,
  timezone: 'UTC',
  conditions: [],
  trigger: { type: 'manual' },
  actions: [{ type: 'notify', notify_actor: true, message: 'Please check the launch date.' }],
};
const scheduled = {
  ...manual,
  id: 'calendar',
  name: 'Reminder calendar',
  trigger: { type: 'scheduled' },
  requires_source_row: false,
};
const calendar = {
  revision: 1,
  frequency: 'daily',
  starts_on: '2026-12-01',
  local_time: '09:00:00',
  timezone: 'Europe/Paris',
  next_due_at: '2026-12-17T08:00:00Z',
};

async function openManager(page: Page, integrationsURL: string) {
  const path = '/__fixtures__/automation-button?toolbar&workflow';
  const writes: Record<string, unknown>[] = [];
  let resume!: () => void;
  const pending = new Promise<void>((resolve) => {
    resume = resolve;
  });

  await page.route('**' + path, (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (url === endpoint) return ok({ items: [manual, scheduled] });
    if (url === endpoint + '/calendar') return ok(scheduled);
    if (url === endpoint + '/calendar/schedule' && route.request().method() === 'GET') return ok(calendar);
    if (url === endpoint + '/review/run' || url === endpoint + '/calendar/schedule') {
      writes.push(route.request().postDataJSON());
      await pending;
      if (url.endsWith('/schedule')) {
        return ok({ ...calendar, timezone: 'America/New_York', next_due_at: '2026-12-18T14:00:00Z' });
      }

      if (writes.length < 3) return route.fulfill({ status: 503, json: { code: 503, message: 'Lost response' } });
      return ok('admitted');
    }

    if (url.endsWith('/mentions/search')) {
      return ok({
        sections: [
          {
            items: [
              { title, can_access_context: true, mention: { type: 'databaseRow', database_id: 'tasks', row_id: row } },
            ],
          },
        ],
      });
    }

    return route.fulfill({ status: 404 });
  });
  await page.goto(new URL(path, integrationsURL).href, { waitUntil: 'commit' });
  const dialog = page.getByRole('dialog');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const open = async () => {
    await page.getByRole('button', { name: 'Automations', exact: true }).click({ timeout: 60_000 });
    await expect(button(manual.name)).toBeVisible();
  };

  const verifyPending = async (leave: 'Back' | 'Cancel') => {
    await expect.poll(() => writes.length).toBe(1);
    await expect(button(leave)).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await button('Close').click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(3, 4);
    await expect(dialog).toBeVisible();
    resume();
  };

  await open();
  return { dialog, button, writes, open, verifyPending };
}

test('keyboard selection reveals the full row name and a lost manual reply survives Back and Close', async ({
  page,
  integrationsURL,
}) => {
  const { dialog, button, writes, open, verifyPending } = await openManager(page, integrationsURL);
  const input = dialog.getByRole('combobox', { name: 'Row' });
  const pickRow = async () => {
    await button('Run now').click();
    await input.fill('Review');
    await expect(dialog.getByRole('option')).toBeVisible();
    await input.press('ArrowDown');
    await input.press('Enter');
    await expect(input).toHaveValue(title);
    await expect(input).toHaveAttribute('data-row-id', row);
  };

  await pickRow();
  expect(await input.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await input.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(input).toBeFocused();
  await expect(page.getByRole('tooltip')).toHaveText(title);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toBeHidden();
  await expect(dialog).toBeVisible();
  await input.hover();
  await expect(page.getByRole('tooltip')).toHaveText(title);
  await button('Run now').click();
  await verifyPending('Back');
  await expect(dialog.getByRole('alert')).toBeVisible();
  await button('Back').click();
  await pickRow();
  await button('Run now').click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await button('Close').click();
  await open();
  await pickRow();
  await button('Run now').click();
  await expect(dialog.getByRole('status')).toHaveText('Run queued.');
  expect(writes).toHaveLength(3);
  expect(writes[0]).toMatchObject({ row_id: row, request_id: expect.any(String), expected_revision: 1 });
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[2]).toEqual(writes[0]);

  await button('Back').click();
  await pickRow();
  await button('Run now').click();
  await expect(dialog.getByRole('status')).toHaveText('Run queued.');
  expect(writes[3].request_id).not.toBe(writes[0].request_id);
});

test('calendar validation rejects incorrect casing and the acknowledgement displays the returned instant', async ({
  page,
  integrationsURL,
}) => {
  const { dialog, button, writes, verifyPending } = await openManager(page, integrationsURL);

  await button('Schedule').click();
  const zone = dialog.getByLabel('Time zone', { exact: true });

  await expect(zone).toHaveValue('Europe/Paris');
  // The focus adds the list of zones, and WebKit drops a text that is filled in at that moment.
  await zone.click();
  await zone.fill('europe/paris');
  await expect(zone).toHaveAttribute('aria-invalid', 'true');
  await expect(button('Save')).toBeDisabled();
  await expect(dialog.getByText(/^Next run:/)).toHaveCount(0);
  await zone.fill('US/Eastern');
  await expect(zone).toHaveAttribute('aria-invalid', 'false');
  await button('Save').click();
  await verifyPending('Cancel');
  await expect(dialog.getByRole('status')).toHaveText('Next run: 12/18/2026, 9:00:00 AM · America/New_York');
  await expect(button('Save')).toHaveCount(0);
  expect(writes).toEqual([expect.objectContaining({ expected_revision: 1, timezone: 'US/Eastern' })]);
  await button('Back').click();
  await expect(button('Schedule')).toBeVisible();
});
