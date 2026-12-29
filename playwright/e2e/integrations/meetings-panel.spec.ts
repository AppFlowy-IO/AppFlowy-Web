import { expect, type Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';
import { mockServerInfo } from '../../support/server-info-helpers';

async function setup(
  page: Page,
  url: string,
  { supported = true, secondEvent = 'Weekly sync for upcoming releases', temporaryFailures = 0 } = {}
) {
  // Anchor both calendars in the browser's time zone, including runs crossing midnight.
  const created = await page.evaluate(() => [
    new Date(2026, 11, 15, 10).getTime(),
    new Date(2026, 11, 14, 11).getTime(),
    new Date(2025, 11, 10, 12).getTime(),
  ]);

  await page.clock.setFixedTime(created[0]);
  await mockServerInfo(page, { version: '1.0.0', supports_meeting_notes: supported });
  await page.route('**/meetings-fixture', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('integrations') })
  );
  await page.route('**/api/workspace/workspace/mentionable-person', (route) =>
    route.fulfill({
      json: { code: 0, data: { persons: [{ person_id: 'ada', uid: '1', name: 'Ada Lee', email: 'ada@example.com' }] } },
    })
  );
  await page.route('**/api/integrations/connections{,?**}', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          connections: [
            { id: 'calendar', provider: 'google-calendar', status: 'active', account_identifier: 'example@example.com' },
          ],
        },
      },
    })
  );
  await page.route('**/api/integrations/proxy', (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          data: {
            items: ['Design team standup', secondEvent].map((summary, n) => ({
              id: 'event-' + n,
              summary,
              hangoutLink: 'https://meet.google.com/abc-defg-hij',
              start: { dateTime: new Date(created[0] + (n + 1) * 3600000).toISOString() },
            })),
          },
        },
      },
    })
  );
  const requests: URL[] = [];
  let revoked = false;

  await page.route('**/api/meeting/workspace/v2/notes**', (route) => {
    const request = new URL(route.request().url());

    requests.push(request);
    if (requests.length <= temporaryFailures) {
      return route.fulfill({ json: { code: 1054, message: 'Meeting note temporarily unavailable' } });
    }

    if (revoked) return route.fulfill({ status: 403, json: { code: 403, message: 'Permission denied' } });
    if (request.pathname.endsWith('/notes/note-2')) {
      return route.fulfill({
        json: {
          code: 0,
          data: {
            meeting_id: 'note-2',
            target: {
              view_id: 'moved-database',
              row_id: 'moved-row',
              document_id: 'moved-document',
              block_id: 'meeting',
            },
          },
        },
      });
    }

    const params = request.searchParams;
    const titles = ['Daily Sync', 'Weekly sync for upcoming releases', 'Research interviews'];
    const attendees = [['Ada Lee (ada@example.com)', 'grace@example.net'], ['grace@example.net'], []];
    const items = titles
      .map((title, i) => ({
        title,
        meeting_id: 'note-' + i,
        started_at_ms: created[0] + (i + 1) * 86400000,
        created_at_ms: created[i],
        attendees: attendees[i],
        target: { view_id: 'database', row_id: 'row-' + i, document_id: 'document', block_id: 'meeting' },
        filing_label: i === 2 ? 'Product research' : 'Team meetings',
      }))
      .filter((note) => !params.has('filing_label') || note.filing_label === params.get('filing_label'))
      .filter((note) => note.title.toLowerCase().includes(params.get('query') || ''));

    if (params.get('order') === 'oldest') items.reverse();
    return route.fulfill({ json: { code: 0, data: { items } } });
  });
  await page.goto(new URL('/meetings-fixture', url).href, { waitUntil: 'commit' });
  const trigger = page.getByRole('button', { name: 'Meetings', exact: true });

  await expect(trigger).toBeVisible({ timeout: 90_000 });
  await trigger.press('Enter');
  const meetings = page.getByRole('region', { name: 'Meetings', exact: true });

  await expect(meetings.getByText('Design team standup')).toBeVisible();
  return {
    meetings,
    requests,
    revoke: () => {
      revoked = true;
    },
  };
}

test('Meetings replaces the workspace page, keeps the sidebar usable and supports Back', async ({
  page,
  integrationsURL,
}) => {
  const { meetings } = await setup(page, integrationsURL);
  const trigger = page.getByRole('button', { name: 'Meetings', exact: true });
  const icon = trigger.locator('svg');
  const content = page.getByRole('heading', { name: 'Workspace content' });

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(content).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('region', { name: 'Meetings' })).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-current', 'page');
  await expect(icon).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(meetings).toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(trigger).not.toHaveCSS('box-shadow', 'none');
  await expect(trigger).toHaveCSS('height', '30px');
  await expect(trigger).toHaveCSS('border-radius', '6px');

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(meetings).not.toBeVisible();
  await expect(content).toBeVisible();
  await expect(trigger).not.toHaveAttribute('aria-current', 'page');
  await expect(trigger).toHaveCSS('box-shadow', 'none');
  await expect(trigger).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(icon).toHaveCSS('opacity', '0.7');
  await trigger.click();
  await expect(meetings).toBeVisible();
  await page.getByRole('link', { name: 'Workspace page' }).click();
  await expect(content).toBeVisible();
});

test('temporary history errors recover without a manual retry', async ({ page, integrationsURL }) => {
  const { meetings, requests } = await setup(page, integrationsURL, { temporaryFailures: 2 });

  await expect(meetings.getByText('Research interviews')).toBeVisible();
  expect(requests).toHaveLength(3);
  await expect(meetings.getByRole('alert')).toHaveCount(0);
});

test('reopening shows the first page while revalidating, then clears removed notes', async ({
  page,
  integrationsURL,
}) => {
  // The synthetic workspace has no sign-in screen. Give it an isolated login lifetime.
  await page.addInitScript(() => {
    localStorage.setItem(
      'token',
      JSON.stringify({
        access_token: 'fixture',
        refresh_token: 'fixture',
        expires_at: 2000000000,
        user: { id: 'test-user' },
      })
    );
  });
  const { meetings } = await setup(page, integrationsURL);
  const title = meetings.getByText('Research interviews');
  const trigger = page.getByRole('button', { name: 'Meetings', exact: true });

  await expect(title).toBeVisible();
  await page.getByRole('link', { name: 'Workspace page' }).click();
  await expect(meetings).not.toBeVisible();

  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route('**/api/meeting/workspace/v2/notes?**', async (route) => {
    await held;
    await route.fulfill({ json: { code: 0, data: { items: [] } } });
  });
  const refresh = page.waitForRequest('**/api/meeting/workspace/v2/notes?**');

  await trigger.click();
  await refresh;
  try {
    await expect(title).toBeVisible();
    const history = meetings.locator('section').filter({ hasText: 'Meeting notes' });

    await expect(history.locator('.animate-progress-container')).toHaveCount(0);
  } finally {
    release();
  }

  await expect(title).toHaveCount(0);
  await expect(meetings.getByRole('alert')).toHaveCount(0);
  await expect(meetings.getByRole('status')).toBeVisible();
});

test('a workspace frame refreshes only personal history in an open grid', async ({ page, integrationsURL }) => {
  let calendarReads = 0;

  page.on('request', (request) => {
    if (request.url().includes('/api/integrations/')) calendarReads += 1;
  });
  const { meetings } = await setup(page, integrationsURL);

  await expect(meetings.getByText('Daily Sync', { exact: true })).toBeVisible();
  const originalReads = calendarReads;
  let historyReads = 0;

  await page.route('**/api/meeting/workspace/v2/notes**', (route) => {
    historyReads += 1;
    const note = {
      title: 'Published on Desktop',
      meeting_id: 'desktop-id',
      created_at_ms: Date.now(),
      started_at_ms: Date.now(),
      target: { view_id: 'view', document_id: 'document', block_id: 'block' },
      filing_label: 'My meetings',
    };

    return route.fulfill({ json: { code: 0, data: { items: [note] } } });
  });
  await page.evaluate(() => {
    // Message.notification (2), WorkspaceNotification.meeting_history_changed (14), workspace_id (1).
    const detail = new Uint8Array([0x12, 13, 0x72, 11, 0x0a, 9, ...new TextEncoder().encode('workspace')]);

    window.dispatchEvent(new CustomEvent('test-workspace-frame', { detail }));
  });
  await expect(meetings.getByText('Published on Desktop')).toBeVisible();
  await expect(meetings.getByText('Design team standup')).toBeVisible();
  expect(historyReads).toBe(1);
  expect(calendarReads).toBe(originalReads);
});

test('refresh aligns with event actions and Retry on the Meetings page', async ({ page, integrationsURL }, info) => {
  await page.setViewportSize({ width: 1400, height: 768 });
  const { meetings, revoke } = await setup(page, integrationsURL);
  const refresh = meetings.getByRole('button', { name: 'Refresh meetings' });
  const tooltip = page.locator('[data-slot="tooltip-content"]').filter({ hasText: 'Refresh meetings' });

  await page.evaluate(() => document.documentElement.setAttribute('data-dark-mode', 'true'));
  await expect(meetings.getByRole('button', { name: 'Today' })).toBeVisible();
  revoke();
  await refresh.click();
  await expect(meetings.getByRole('alert')).toContainText('load recent notes');
  await expect(refresh).toBeEnabled();
  await expect(refresh).toHaveCSS('width', '36px');
  await expect(refresh.locator('svg')).toHaveCSS('width', '20px');
  await meetings.getByRole('heading', { name: 'Upcoming events' }).hover();
  await refresh.hover();
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveAttribute('data-side', 'left');
  await page.screenshot({ path: info.outputPath('meetings-refresh.png'), animations: 'disabled' });
  const button = (await refresh.boundingBox())!;
  const hint = (await tooltip.boundingBox())!;
  const bounds = (await meetings.boundingBox())!;
  const main = (await page.getByRole('main').boundingBox())!;

  // Desktop centers its 1080px list in the available workspace, excluding the sidebar.
  expect(bounds.width).toBe(1080);
  expect(bounds.x + bounds.width / 2).toBeCloseTo(main.x + main.width / 2, 0);
  expect(hint.x + hint.width).toBeLessThanOrEqual(button.x);
  expect(hint.x).toBeGreaterThan(bounds.x);
  expect(hint.y).toBeGreaterThan(bounds.y);
  expect(hint.y + hint.height).toBeLessThan(bounds.y + bounds.height);
  for (const name of ['Prepare notes', 'New meeting', 'Retry']) {
    const action = (await meetings.getByRole('button', { name }).first().boundingBox())!;

    expect(action.x + action.width).toBeCloseTo(button.x + button.width, 0);
  }
});

test('refresh shows progress and prevents repeated clicks until Calendar finishes', async ({
  page,
  integrationsURL,
}) => {
  const { meetings } = await setup(page, integrationsURL);
  const refresh = meetings.getByRole('button', { name: 'Refresh meetings' });
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => {
    finish = resolve;
  });

  await page.route('**/api/integrations/proxy', async (route) => {
    await wait;
    await route.fallback();
  });
  await refresh.click();
  try {
    await expect(refresh).toHaveAttribute('aria-busy', 'true');
    await expect(refresh).toBeDisabled();
    await expect(refresh).toHaveCSS('width', '36px');
    const indicator = refresh.locator('.animate-progress-container');

    await expect(indicator).toHaveCount(1);
    expect(await indicator.evaluate((el) => [el.clientWidth, el.clientHeight])).toEqual([20, 20]);
  } finally {
    finish();
  }

  await expect(refresh).toBeEnabled();
  await expect(meetings.getByText('Design team standup')).toBeVisible();
});

test('compact Calendar keeps actions below clipped titles and reveals them on focus', async ({
  page,
  integrationsURL,
}) => {
  const secondEvent = 'Weekly sync for upcoming releases, project planning and design reviews';

  await page.setViewportSize({ width: 380, height: 820 });
  const { meetings } = await setup(page, integrationsURL, { secondEvent });
  const title = meetings.getByText(secondEvent, { exact: true });
  const prepare = meetings.getByRole('button', { name: 'Prepare notes' }).last();
  const hint = page.locator('[data-slot="tooltip-content"]').filter({ hasText: secondEvent });

  await expect(title).toHaveAttribute('tabindex', '0');
  const bounds = (await title.boundingBox())!;

  expect((await prepare.boundingBox())!.y).toBeGreaterThan(bounds.y + bounds.height);
  await page.keyboard.press('Tab');
  await title.focus();
  await expect(hint).toBeVisible();
  await page.setViewportSize({ width: 1120, height: 820 });
  await expect(title).not.toHaveAttribute('tabindex', '0');
  await expect(hint).not.toBeVisible();
});

test('expanding Attendees reveals more people without changing a note', async ({ page, integrationsURL }) => {
  const { meetings } = await setup(page, integrationsURL);
  const today = meetings.getByRole('table', { name: 'Today' });
  const handle = today.getByRole('separator', { name: 'Resize Attendees' });
  const guest = today.getByTitle('grace@example.net', { exact: true });

  await expect(today.getByText('+1', { exact: true })).toBeVisible();
  await expect(guest).not.toBeVisible();
  await handle.press('ArrowRight');
  await handle.press('ArrowRight');
  await expect(guest).toBeVisible();
  await expect(today.getByText('+1', { exact: true })).not.toBeVisible();
});

for (const theme of ['light', 'dark']) {
  test('meetings align, search, sort, collapse and open rows in ' + theme, async ({ page, integrationsURL }, info) => {
    const { meetings, requests } = await setup(page, integrationsURL);

    await page.evaluate(
      (dark) => document.documentElement.setAttribute('data-dark-mode', String(dark)),
      theme === 'dark'
    );
    const sidebar = page.getByRole('button', { name: 'Meetings', exact: true });

    expect(
      await sidebar.evaluate((node) => {
        const icon = node.querySelector('svg')!;

        return [getComputedStyle(icon).color === getComputedStyle(node).color, icon.getBoundingClientRect().width];
      })
    ).toEqual([true, 20]);
    const today = meetings.getByRole('button', { name: 'Today', exact: true });
    const daily = meetings.getByRole('button', { name: 'Daily Sync', exact: true });
    const research = meetings.getByRole('button', { name: 'Research interviews', exact: true });
    const prepare = meetings.getByRole('button', { name: 'Prepare notes' });

    await expect(today).toBeVisible();
    await expect(meetings.getByTitle('Ada Lee', { exact: true })).toBeVisible();
    await expect(meetings.getByText('+1', { exact: true })).toBeVisible();
    await expect(meetings.getByRole('button', { name: 'Yesterday', exact: true })).toBeVisible();
    await expect(meetings.getByRole('button', { name: 'Dec 2025', exact: true })).toBeVisible();
    await expect(meetings.getByRole('button', { name: 'Open notes' })).toHaveCount(0);
    await expect(prepare).toHaveCount(2);
    for (const width of [1120, 380]) {
      await page.setViewportSize({ width, height: 820 });
      await expect(daily).toBeVisible();
      await expect(research).toBeVisible();
      await expect(meetings.getByText('Created at', { exact: true })).toHaveCount(width === 1120 ? 3 : 0);
      if (width === 1120) {
        await expect(meetings.getByRole('columnheader', { name: /^Filed in/ }).first()).toBeInViewport({ ratio: 0.99 });
      }

      await expect
        .poll(() =>
          meetings.evaluate((node) =>
            node.getBoundingClientRect().right <= innerWidth &&
            node.scrollWidth <= node.clientWidth &&
            document.documentElement.scrollWidth <= innerWidth
          )
        )
        .toBe(true);
      const edges = await prepare.evaluateAll((buttons) =>
        buttons.map((button) => button.getBoundingClientRect().right)
      );

      expect(Math.max(...edges) - Math.min(...edges)).toBeLessThan(1);
      await page.screenshot({
        path: info.outputPath('meetings-' + theme + '-' + width + '.png'),
        animations: 'disabled',
      });
    }

    await today.click();
    await expect(daily).not.toBeVisible();
    await expect(research).toBeVisible();
    await today.click();
    await expect(daily).toBeVisible();
    await meetings.getByRole('button', { name: 'Newest first' }).click();
    await expect.poll(() => requests.at(-1)?.searchParams.get('order')).toBe('oldest');
    await meetings.getByRole('button', { name: 'Search meeting notes' }).click();
    const input = meetings.getByRole('textbox', { name: 'Search meeting notes' });

    await expect(input).toBeFocused();
    expect(await meetings.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await input.fill('research');
    await expect.poll(() => requests.at(-1)?.searchParams.get('query')).toBe('research');
    await expect(research).toBeVisible();
    await expect(daily).not.toBeVisible();
    await research.click();
    await expect(page.getByTestId('opened')).toHaveText('moved-database/moved-row');
    await expect(meetings).not.toBeVisible();
  });
}

test('group and property settings control the shared meeting grid', async ({ page, integrationsURL }, info) => {
  const { meetings } = await setup(page, integrationsURL);
  const handles = meetings.getByRole('separator', { name: 'Resize Title', exact: true });
  const settings = meetings.getByRole('button', { name: 'View settings' });
  const group = page.getByRole('menuitem', { name: /^Group\b/ });
  const daily = meetings.getByRole('button', { name: 'Daily Sync', exact: true });

  await expect(handles).toHaveCount(3);
  const width = Number(await handles.first().getAttribute('aria-valuenow'));

  const handleBox = (await handles.first().boundingBox())!;
  const x = handleBox.x + handleBox.width / 2;
  const y = handleBox.y + handleBox.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y, { steps: 5 });
  await page.mouse.up();
  for (const handle of await handles.all()) {
    await expect(handle).toHaveAttribute('aria-valuenow', String(Math.round(width + 80)));
  }

  await handles.first().press('ArrowRight');
  for (const handle of await handles.all()) {
    await expect(handle).toHaveAttribute('aria-valuenow', String(Math.round(width + 80) + 8));
  }

  await settings.click();
  await group.click();
  await page.getByRole('menuitem', { name: /^Date by/ }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Relative' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem', { name: 'Date by' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.getByRole('menuitemradio', { name: 'Year', exact: true }).click();
  const thisYear = page.getByRole('menuitemcheckbox', { name: '2026', exact: true });

  await expect(thisYear).toBeChecked();
  await page.screenshot({ path: info.outputPath('meetings-group-menu.png'), animations: 'disabled' });
  await thisYear.click();
  await expect(thisYear).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).not.toBeVisible();
  await expect(meetings.getByRole('button', { name: '2025', exact: true })).toBeVisible();
  await expect(daily).not.toBeVisible();
  await settings.click();
  await group.click();
  await thisYear.click();
  await page.keyboard.press('Escape');
  await expect(daily).toBeVisible();
  await expect(handles).toHaveCount(2);
  await expect(meetings.getByText('Attendees', { exact: true })).toHaveCount(2);
  await settings.click();
  await page.getByRole('menuitem', { name: /^Property visibility/ }).click();
  const attendees = page.getByRole('menuitemcheckbox', { name: 'Attendees' });

  await attendees.click();
  await expect(attendees).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(meetings.getByText('Attendees', { exact: true })).toHaveCount(0);
  await expect(meetings.getByText('Created at', { exact: true })).toHaveCount(2);
});

test('filed-in filtering and sort choices stay in sync with history requests', async ({ page, integrationsURL }, info) => {
  const { meetings, requests } = await setup(page, integrationsURL);
  const filter = meetings.getByRole('button', { name: 'Filter' });
  const daily = meetings.getByRole('button', { name: 'Daily Sync', exact: true });
  const research = meetings.getByRole('button', { name: 'Research interviews', exact: true });
  const settings = meetings.getByRole('button', { name: 'View settings' });
  const sort = page.getByRole('menuitem', { name: /^Sort\b/ });

  await expect(daily).toBeVisible();
  await filter.click();
  const property = page.getByRole('button', { name: 'Filed in', exact: true });
  const picker = page.getByRole('textbox', { name: /^Filter by/ });

  await expect(picker).toBeFocused();
  await picker.press('ArrowDown');
  await picker.fill('attendees');
  await expect(property).toBeHidden();
  await picker.press('Enter');
  await expect(picker).toBeFocused();
  await picker.fill('file');
  await expect(property).toBeVisible();
  await picker.press('ArrowDown');
  await picker.press('Enter');
  await page.getByRole('menuitemradio', { name: 'Product research' }).click();
  const chip = meetings.getByRole('button', { name: 'Filed in: Product research' });

  await expect(chip).toBeVisible();
  await expect.poll(() => requests.at(-1)?.searchParams.get('filing_label')).toBe('Product research');
  await expect(research).toBeVisible();
  await expect(daily).not.toBeVisible();
  await meetings.screenshot({ path: info.outputPath('meetings-filed-in-chip.png'), animations: 'disabled' });
  await settings.click();
  await page.getByRole('menuitem', { name: 'Group', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Hide empty groups' }).click();
  await page.keyboard.press('Escape');
  await expect(meetings.getByTestId('grid-group-collapse-toggle').first()).toHaveAttribute('aria-label', 'Today');
  await expect(meetings.getByTestId('grid-group-row-count').first()).toHaveText('0');
  await expect(meetings.getByRole('table')).toHaveCount(1);
  await filter.click();
  await expect(chip).toBeHidden();
  await expect(daily).toBeHidden();
  await filter.click();
  await chip.click();
  await page.getByRole('menuitem', { name: 'Clear selection' }).click();
  await expect(chip).toBeHidden();
  await expect.poll(() => requests.at(-1)?.searchParams.has('filing_label')).toBe(false);
  await expect(daily).toBeVisible();
  await settings.click();
  await page.getByRole('menuitem', { name: 'Group', exact: true }).click();
  await sort.click();
  await page.getByRole('menuitemradio', { name: 'Oldest first' }).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => requests.at(-1)?.searchParams.get('order')).toBe('oldest');
  await expect(meetings.getByTestId('grid-group-collapse-toggle').first()).toHaveAttribute('aria-label', 'Dec 2025');
  await meetings.getByRole('button', { name: 'Oldest first' }).click();
  await expect.poll(() => requests.at(-1)?.searchParams.get('order')).toBe('newest');
  await settings.click();
  await page.getByRole('menuitem', { name: 'Group', exact: true }).click();
  await sort.click();
  await expect(page.getByRole('menuitemradio', { name: 'Newest first' })).toBeChecked();
  await page.keyboard.press('Escape');
});

test('attendee groups include guests and can be hidden, restored or removed', async ({ page, integrationsURL }) => {
  const { meetings } = await setup(page, integrationsURL);
  const settings = meetings.getByRole('button', { name: 'View settings' });
  const group = page.getByRole('menuitem', { name: 'Group', exact: true });
  const daily = meetings.getByRole('button', { name: 'Daily Sync', exact: true });

  await expect(daily).toBeVisible();
  await settings.click();
  await group.click();
  await page.getByRole('menuitem', { name: 'Group by' }).click();
  await page.getByRole('menuitemradio', { name: 'Attendees' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Ada Lee' })).toBeChecked();
  await expect(page.getByRole('menuitemcheckbox', { name: 'grace@example.net' })).toBeChecked();
  await expect(page.getByRole('menuitemcheckbox', { name: 'No attendees' })).toBeChecked();
  await page.getByRole('menuitem', { name: 'Hide all' }).click();
  await page.keyboard.press('Escape');
  await expect(meetings.getByText('All matching groups are hidden.')).toBeVisible();
  await settings.click();
  await group.click();
  await page.getByRole('menuitem', { name: 'Show all' }).click();
  await page.keyboard.press('Escape');
  await expect(daily).toHaveCount(2);
  await expect(meetings.getByRole('table', { name: 'grace@example.net' }).getByRole('row')).toHaveCount(3);
  await settings.click();
  await group.click();
  await page.getByRole('menuitem', { name: 'Remove grouping' }).click();
  await page.keyboard.press('Escape');
  await expect(daily).toHaveCount(1);
  await expect(meetings.getByRole('table')).toHaveCount(1);
  await expect(meetings.getByTestId('grid-group-collapse-toggle')).toHaveCount(0);
});

test('search temporarily expands matches and Escape restores the folded group', async ({ page, integrationsURL }, info) => {
  const { meetings } = await setup(page, integrationsURL);
  const today = meetings.getByRole('button', { name: 'Today', exact: true });
  const daily = meetings.getByRole('button', { name: 'Daily Sync', exact: true });

  await today.click();
  await expect(daily).toHaveCount(0);
  await meetings.getByRole('button', { name: 'Search meeting notes' }).click();
  const search = meetings.getByRole('textbox', { name: 'Search meeting notes' });

  await search.fill('daily');
  await expect(daily).toBeVisible();
  await expect(today).toBeDisabled();
  await meetings.screenshot({ path: info.outputPath('meetings-inline-search.png'), animations: 'disabled' });
  await meetings.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(daily).toHaveCount(0);
  await search.fill('daily');
  await expect(daily).toBeVisible();
  await search.press('Escape');
  await expect(search).toHaveCount(0);
  await expect(today).toHaveAttribute('aria-expanded', 'false');
  await expect(daily).toHaveCount(0);
});

test('a long list of months scrolls within a short viewport', async ({ page, integrationsURL }) => {
  const { meetings } = await setup(page, integrationsURL);
  const items = Array.from({ length: 20 }, (_, index) => ({
    title: 'Meeting ' + index,
    meeting_id: 'past-' + index,
    started_at_ms: Date.UTC(2025, 11 - index, 15),
    filing_label: 'Team meetings',
  }));

  await expect(meetings.getByText('Daily Sync')).toBeVisible();
  await page.route('**/api/meeting/workspace/v2/notes**', (route) =>
    route.fulfill({ json: { code: 0, data: { items } } })
  );
  await page.setViewportSize({ width: 1024, height: 600 });
  await meetings.getByRole('button', { name: 'Refresh meetings' }).click();
  await expect(meetings.getByText('Date', { exact: true })).toHaveCount(20);
  await meetings.getByRole('button', { name: 'View settings' }).click();
  await page.getByRole('menuitem', { name: 'Group', exact: true }).click();
  const menu = page.getByRole('menu');
  const last = menu.getByRole('menuitemcheckbox', { name: 'May 2024' });

  await expect(last).toBeChecked();
  await expect
    .poll(() =>
      menu.evaluate((el) => el.scrollHeight > el.clientHeight && el.getBoundingClientRect().bottom <= innerHeight)
    )
    .toBe(true);
  await last.click();
  await expect(last).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(meetings.getByText('Date', { exact: true })).toHaveCount(19);
});

test('an older server keeps Calendar and creation without querying history', async ({ page, integrationsURL }) => {
  const { meetings, requests } = await setup(page, integrationsURL, { supported: false });

  await expect(meetings.getByText(/Meeting history requires/)).toBeVisible();
  await expect(meetings.getByRole('button', { name: 'New meeting' })).toBeEnabled();
  await expect(meetings.getByRole('button', { name: 'Search meeting notes' })).toHaveCount(0);
  expect(requests).toHaveLength(0);
  await page.getByRole('link', { name: 'Workspace page' }).click();
  await expect(meetings).not.toBeVisible();
});

test('a permission failure on open clears private titles without opening the old target', async ({
  page,
  integrationsURL,
}) => {
  const { meetings, revoke } = await setup(page, integrationsURL);

  await expect(meetings.getByText('Research interviews')).toBeVisible();
  revoke();
  await meetings.getByRole('button', { name: 'Research interviews', exact: true }).click();
  await expect(page.getByTestId('opened')).toHaveCount(0);
  await expect(meetings.getByRole('alert')).toContainText('load recent notes');
  await expect(meetings.getByText('Research interviews')).toHaveCount(0);
});

async function mockMeetingCreation(page: Page, delay?: Promise<void>) {
  await page.route('**/api/workspace/workspace/settings', (route) =>
    route.fulfill({ json: { code: 0, data: { meeting_database: { mode: 'disabled' } } } })
  );
  await page.route('**/api/workspace/workspace/settings/meeting-notes', (route) => route.fulfill({ status: 404 }));
  await page.route('**/api/workspace/workspace/view/workspace?**', (route) =>
    route.fulfill({ json: { code: 0, data: { view_id: 'workspace', children: [] } } })
  );
  await page.route('**/meetings-fixture/create-space', async (route) => {
    await delay;
    await route.fulfill({
      json: { space: { view_id: 'private-space' }, page: { view_id: '00000000-0000-4000-8000-000000000001' } },
    });
  });
}

test('leaving Meetings during a write still publishes the new note without navigating back', async ({
  page,
  integrationsURL,
}) => {
  const { meetings } = await setup(page, integrationsURL);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  await mockMeetingCreation(page, held);
  await page.route('**/api/meeting/workspace/v2/notes/*', (route) =>
    route.fulfill({ json: { code: 0, data: route.request().postDataJSON() } })
  );

  const creating = page.waitForRequest('**/meetings-fixture/create-space');
  const workspacePage = page.getByRole('heading', { name: 'Workspace content' });

  try {
    await meetings.getByRole('button', { name: 'New meeting' }).click();
    await creating;
    await expect(meetings).toHaveAttribute('aria-busy', 'true');
    await page.getByRole('link', { name: 'Workspace page' }).click();
    await expect(workspacePage).toBeVisible();
    await expect(meetings).toHaveCount(0);
  } finally {
    release();
  }

  const published = await page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/v2/notes/'));

  expect(await published.finished()).toBeNull();
  expect(published.request().postDataJSON().target.document_id).toBe('00000000-0000-4000-8000-000000000001');
  await expect(workspacePage).toBeVisible();
  await expect(page.getByTestId('opened')).toHaveCount(0);
});

test('an in-flight save publishes the note before navigating to it', async ({ page, integrationsURL }) => {
  const { meetings } = await setup(page, integrationsURL);

  await mockMeetingCreation(page);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });

  await page.route('**/api/meeting/workspace/v2/notes/*', async (route) => {
    await pending;
    await route.fulfill({ json: { code: 0, data: route.request().postDataJSON() } });
  });
  const publication = page.waitForRequest((req) => req.method() === 'PUT' && req.url().includes('/v2/notes/'), {
    timeout: 10000,
  });

  await expect(meetings.getByText('Research interviews')).toBeVisible();
  const height = await meetings.evaluate((el) => el.clientHeight);

  await meetings.getByRole('button', { name: 'New meeting' }).click();
  const request = await publication;

  try {
    expect(request.postDataJSON().target.document_id).toBe('00000000-0000-4000-8000-000000000001');
    await expect(meetings).toHaveAttribute('aria-busy', 'true');
    const refresh = meetings.getByRole('button', { name: 'Refresh meetings' });

    await expect(refresh).toBeDisabled();
    await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
    await expect(refresh.locator('.animate-progress-container')).toHaveCount(0);
    expect(await meetings.evaluate((el) => el.clientHeight)).toBe(height);
    await page.keyboard.press('Escape');
    await expect(meetings).toBeVisible();
    await expect(meetings.getByRole('button', { name: 'New meeting' })).toBeDisabled();
  } finally {
    finish();
  }

  await expect(page.getByTestId('opened')).toContainText('00000000-0000-4000-8000-000000000001');
  await expect(meetings).not.toBeVisible();
});

test('meeting hover actions peek at fresh targets and only offer trash for database rows', async ({
  page,
  integrationsURL,
}, info) => {
  const { meetings, requests } = await setup(page, integrationsURL);
  const row = meetings.getByRole('row').filter({ hasText: 'Research interviews' });
  const peek = row.getByRole('button', { name: 'Open as side peek' });

  await expect(row).toBeVisible();
  await expect(peek).not.toBeVisible();
  await page.evaluate(() => document.documentElement.setAttribute('data-dark-mode', 'true'));
  await row.hover();
  await expect(peek).toBeVisible();
  await meetings.screenshot({ path: info.outputPath('meeting-hover.png'), animations: 'disabled' });
  await row.getByRole('button', { name: 'Click to open menu' }).click();
  await expect(page.getByRole('menuitem')).toHaveCount(1);
  await expect(page.getByRole('menuitem', { name: 'Move to trash' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('meeting-more.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  const refresh = meetings.getByRole('button', { name: 'Refresh meetings' });
  let finish!: () => void;
  const lookup = new Promise<void>((resolve) => {
    finish = resolve;
  });

  await page.route('**/api/meeting/workspace/v2/notes/note-2', async (route) => {
    await lookup;
    await route.fallback();
  });
  await expect(refresh).toBeEnabled();
  const historyReads = requests.length;

  await row.hover();
  await peek.click();
  try {
    await expect(refresh).toBeDisabled();
    await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
    await expect(refresh.locator('.animate-progress-container')).toHaveCount(0);
  } finally {
    finish();
  }

  await expect(page.getByTestId('meeting-peek')).toHaveText('side/moved-database/moved-row');
  await expect(page.getByTestId('meeting-peek')).toHaveAttribute('data-row-peek', 'true');
  await expect(page.getByTestId('opened')).toHaveCount(0);
  await expect(row).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Workspace content' })).toHaveCount(0);
  await expect(refresh).toBeEnabled();
  expect(requests.slice(historyReads).map((url) => url.pathname)).toEqual(['/api/meeting/workspace/v2/notes/note-2']);

  const note = {
    meeting_id: 'page-note',
    title: 'Standalone meeting',
    started_at_ms: Date.now(),
    filing_label: 'Personal',
    target: { view_id: 'my-page', document_id: 'my-page', block_id: 'block' },
  };

  await page.route('**/api/meeting/workspace/v2/notes**', (route) => route.fulfill({
    json: { code: 0, data: route.request().url().endsWith('/page-note') ? note : { items: [note] } },
  }));
  await refresh.click();
  await page.setViewportSize({ width: 380, height: 850 });
  await page.evaluate(() => document.documentElement.setAttribute('data-dark-mode', 'false'));
  // ResizeObserver replaces the table rows with list items. Wait for that
  // change before tabbing so the focused button stays mounted.
  const title = meetings.getByRole('listitem').getByRole('button', { name: 'Standalone meeting' });

  await title.focus();
  await expect(meetings.getByRole('button', { name: 'Click to open menu' })).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(meetings.getByRole('button', { name: 'Open as side peek' })).toBeFocused();
  await meetings.screenshot({ path: info.outputPath('meeting-compact.png'), animations: 'disabled' });
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('meeting-peek')).toHaveText('side/my-page/');
  await expect(page.getByTestId('meeting-peek')).toHaveAttribute('data-row-peek', 'false');
  await expect(title).toBeVisible();
  await expect(page.getByTestId('opened')).toHaveCount(0);
});
