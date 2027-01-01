import { expect, type Page } from '@playwright/test';
import * as Y from 'yjs';

import { fixtureHTML, test } from '../../support/integrations-server';
import { mockServerInfo } from '../../support/server-info-helpers';

import type { MeetingFixtureSource } from '../../support/meeting-database.fixture';

const sources: MeetingFixtureSource[] = [
  {
    databaseId: '10000000-0000-4000-b000-000000000001',
    containerId: '20000000-0000-4000-b000-000000000001',
    viewId: '30000000-0000-4000-b000-000000000001',
    rowId: '40000000-0000-4000-b000-000000000001',
    name: 'My meetings',
    rowTitle: 'Planning notes',
  },
  {
    databaseId: '10000000-0000-4000-b000-000000000002',
    containerId: '20000000-0000-4000-b000-000000000002',
    viewId: '30000000-0000-4000-b000-000000000002',
    rowId: '40000000-0000-4000-b000-000000000002',
    name: 'Engineering',
    rowTitle: 'Design review',
  },
];

async function setup(
  page: Page,
  url: string,
  {
    secondEvent = 'Weekly sync for upcoming releases',
    temporaryFailures = 0,
    setupFailures = 0,
    empty = false,
    fixtureSources = sources,
    openMeetings = true,
  } = {}
) {
  // Anchor both calendars in the browser's time zone, including runs crossing midnight.
  const created = await page.evaluate(() => new Date(2026, 11, 15, 10).getTime());

  await page.clock.setFixedTime(created);
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: { code: 404 } }));
  await mockServerInfo(page, { version: '1.0.0', supports_meeting_grid: true });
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
              start: { dateTime: new Date(created + (n + 1) * 3600000).toISOString() },
            })),
          },
        },
      },
    })
  );
  const requests: string[] = [];
  const history: string[] = [];
  const preferenceWrites: string[] = [];
  const provisioning: unknown[] = [];
  const aggregate = new Y.Doc();

  await page.addInitScript((meetingSources) => {
    Object.assign(window, { meetingSources });
    localStorage.setItem(
      'token',
      JSON.stringify({
        user: { id: 'test-user' },
        access_token: 'fixture',
        refresh_token: 'fixture',
        expires_at: 4100000000,
      })
    );
  }, fixtureSources);
  page.on('request', (request) => {
    if (
      request.method() !== 'GET' &&
      /\/(?:settings(?:\/meeting-notes)?|private\/default)$/.test(new URL(request.url()).pathname)
    ) {
      preferenceWrites.push(request.url());
    }

    if (/\/v2\/(notes|occurrence)\b/.test(request.url())) history.push(request.url());
  });
  if (!empty) {
    aggregate.getMap('aggregate').set('kind', 'meeting_notes');
    for (const source of fixtureSources) aggregate.getMap('sources').set(source.databaseId, source.viewId);
  }

  await page.route('**/api/workspace/workspace/aggregate-databases/meeting_notes', (route) => {
    const method = route.request().method();

    requests.push(method);
    if (requests.length <= temporaryFailures) {
      return route.fulfill({ status: 408, json: { code: 408, message: 'Request timeout' } });
    }

    if (method === 'PUT') Y.applyUpdate(aggregate, Buffer.from(route.request().postDataJSON(), 'base64'));
    else expect(method).toBe('GET');
    const data = aggregate.share.size ? Buffer.from(Y.encodeStateAsUpdate(aggregate)).toString('base64') : '';

    return route.fulfill({ json: { code: 0, data } });
  });
  await page.route('**/api/workspace/workspace/v2/meeting-database/private', (route) => {
    const source = fixtureSources[0];

    provisioning.push(route.request().postDataJSON());
    if (provisioning.length <= setupFailures) {
      return route.fulfill({ status: 403, json: { code: 403, message: 'Permission denied' } });
    }

    return route.fulfill({
      json: {
        code: 0,
        data: {
          database_id: source.databaseId,
          view_id: source.viewId,
          container_id: source.containerId,
          space_id: 'space',
        },
      },
    });
  });
  await page.goto(new URL('/meetings-fixture', url).href, { waitUntil: 'commit' });
  const trigger = page.getByRole('button', { name: 'Meetings', exact: true });

  await expect(trigger).toBeVisible({ timeout: 90_000 });
  const meetings = page.getByRole('region', { name: 'Meetings', exact: true });

  if (openMeetings) {
    await trigger.press('Enter');
    await expect(meetings.getByText('Design team standup')).toBeVisible();
  }

  return { meetings, requests, history, provisioning, aggregate, preferenceWrites };
}

test('shows one placeholder per empty section and displays cached meetings before refresh completes', async ({
  page,
  integrationsURL,
}, info) => {
  const { meetings } = await setup(page, integrationsURL, { openMeetings: false });
  const trigger = page.getByRole('button', { name: 'Meetings', exact: true });
  const refresh = meetings.getByRole('button', { name: 'Refresh meetings' });
  const event = meetings.getByText('Design team standup');
  const note = meetings.getByText(sources[0].rowTitle, { exact: true });
  const loads = /\/api\/(?:integrations\/proxy|workspace\/workspace\/aggregate-databases\/meeting_notes)$/;
  let release!: () => void;
  const pause = () => new Promise<void>((resolve) => {
    release = resolve;
  });
  let pending = pause();

  await page.route(loads, async (route) => {
    await pending;
    await route.fallback();
  });
  await trigger.click();
  try {
    await expect(meetings.getByRole('progressbar', { name: 'Upcoming events' })).toBeVisible();
    await expect(meetings.getByRole('progressbar', { name: 'Meeting notes' })).toBeVisible();
    await expect(meetings.getByRole('progressbar')).toHaveCount(2);
    await expect(meetings.locator('.animate-progress-container')).toHaveCount(0);
    await expect(refresh).toBeDisabled();
    await page.evaluate(() => document.documentElement.setAttribute('data-dark-mode', 'true'));
    await meetings.screenshot({ path: info.outputPath('meetings-loading.png'), animations: 'disabled' });
    await page.setViewportSize({ width: 380, height: 820 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => document.documentElement.setAttribute('data-dark-mode', 'false'));
    await expect(meetings.getByRole('progressbar').first()).toHaveCSS('animation-name', 'none');
    expect(await meetings.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await meetings.screenshot({ path: info.outputPath('meetings-loading-compact.png') });
  } finally {
    release();
  }

  await expect(event).toBeVisible();
  await expect(note).toBeVisible();
  await expect(refresh).toBeEnabled();
  await expect(meetings.getByRole('progressbar')).toHaveCount(0);

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(meetings).not.toBeVisible();
  pending = pause();
  await trigger.click();
  try {
    await expect(event).toBeVisible();
    await expect(note).toBeVisible();
    await expect(meetings.getByRole('progressbar')).toHaveCount(0);
    await expect(refresh).toBeDisabled();
    await expect(meetings.getByRole('button', { name: 'Create meeting note' }).first()).toBeDisabled();
  } finally {
    release();
  }

  await expect(refresh).toBeEnabled();
  await expect(meetings.getByRole('button', { name: 'Create meeting note' }).first()).toBeEnabled();
});

test('shows the first calendar page but waits for all invitations before filing', async ({ page, integrationsURL }) => {
  const { meetings } = await setup(page, integrationsURL, { openMeetings: false });
  const first = {
    id: 'partial-invite',
    recurringEventId: 'series',
    summary: 'Shared invitation',
    hangoutLink: 'https://meet.google.com/xyz-abcd-efg',
    start: { dateTime: await page.evaluate(() => new Date(Date.now() + 3600_000).toISOString()) },
  };
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let pageNumber = 0;

  await page.route('**/api/integrations/proxy', async (route) => {
    if (++pageNumber === 1) {
      return route.fulfill({ json: { code: 0, data: { data: { items: [first], nextPageToken: 'more' } } } });
    }

    await pending;
    return route.fulfill({ json: { code: 0, data: { data: { items: [] } } } });
  });
  await page.getByRole('button', { name: 'Meetings', exact: true }).click();
  const prepare = meetings.getByRole('button', { name: 'Create meeting note' });

  try {
    await expect(meetings.getByText(first.summary)).toBeVisible();
    await expect(prepare).toBeDisabled();
  } finally {
    release();
  }

  await expect(meetings.getByRole('link', { name: 'Join meeting', exact: true })).toBeVisible();
  await expect(prepare).toBeEnabled();
  expect(pageNumber).toBe(2);
});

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

test('first open links an empty My meetings database without navigating or creating a note', async ({
  page,
  integrationsURL,
}) => {
  const { meetings, requests, provisioning, aggregate, preferenceWrites } = await setup(page, integrationsURL, {
    empty: true,
    fixtureSources: [{ ...sources[0], empty: true }],
  });

  const emptyState = 'No meeting notes yet. Choose New meeting or add a row to a linked meeting database.';

  await expect.poll(() => provisioning.length).toBe(1);
  await expect.poll(() => aggregate.getMap('sources').get(sources[0].databaseId)).toBe(sources[0].viewId);
  await expect(meetings.getByText(emptyState, { exact: true })).toBeVisible();
  await expect(page.getByTestId('opened')).toHaveCount(0);
  await expect(meetings.getByRole('row')).toHaveCount(0);
  expect(provisioning).toEqual([{ name: 'My meetings', template_name: 'AI Meeting Notes' }]);
  expect(requests).toEqual(['GET', 'PUT']);
  expect(preferenceWrites).toEqual([]);

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Meetings', exact: true }).click();
  await expect.poll(() => requests.filter((m) => m === 'GET').length).toBeGreaterThan(1);
  await expect(meetings.getByText(emptyState, { exact: true })).toBeVisible();
  expect(provisioning).toHaveLength(1);

  await meetings.getByTestId('database-actions-settings').click();
  await page.getByRole('menuitem', { name: 'Open My meetings' }).click();
  await expect(page.getByTestId('opened')).toHaveText(sources[0].viewId + '/');
  expect(provisioning).toHaveLength(2);
});

test('failed setup reports the error and recovers when Meetings reopens', async ({ page, integrationsURL }) => {
  const { meetings, requests, provisioning } = await setup(page, integrationsURL, { empty: true, setupFailures: 1 });

  await expect(meetings.getByText(/set up My meetings/)).toBeVisible();
  expect(provisioning).toHaveLength(1);
  expect(requests).toEqual(['GET']);
  await expect(meetings.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Meetings', exact: true }).click();
  await expect(meetings.getByText(sources[0].rowTitle)).toBeVisible();
  expect(provisioning).toHaveLength(2);
  await expect(page.getByTestId('opened')).toHaveCount(0);
});

test('combines linked sources, opens the original row and filters across locations', async ({
  page,
  integrationsURL,
}, info) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const { meetings, requests, history, provisioning, aggregate } = await setup(page, integrationsURL);
  const grid = meetings.getByTestId('meeting-aggregate-table');
  const [first, second] = sources;
  const row = grid.getByTestId(`meeting-row-${first.rowId}`);
  const other = grid.getByTestId(`meeting-row-${second.rowId}`);

  await expect(row).toContainText(first.rowTitle, { timeout: 30_000 });
  await expect(other).toContainText(second.rowTitle);
  await expect(row.getByTestId(`meeting-filed-in-${first.rowId}`)).toHaveText(first.name);
  await expect(other.getByTestId(`meeting-filed-in-${second.rowId}`)).toHaveText(second.name);
  await expect(grid.getByText('hidden')).toHaveCount(0);
  await expect(row).toContainText('Guest A');
  const headers = grid.getByRole('table').first().getByRole('columnheader');

  await expect(headers).toHaveText(['Title', 'Attendees', 'Created time', 'Filed in']);
  await expect(headers.locator('svg')).toHaveCount(4);
  await expect(row.getByRole('cell').first().getByRole('button').first().locator('svg')).toHaveCount(1);
  await expect(
    row.getByTestId(`meeting-filed-in-${first.rowId}`).getByTestId('meeting-note-database-icon')
  ).toBeVisible();
  await expect(headers.getByTestId('meeting-note-database-icon')).toHaveCount(0);
  await expect(row.locator('time')).toHaveText('Just now');
  await expect(other.locator('time')).toHaveText('Dec 14');
  await expect(meetings.getByTestId('database-actions-sort')).toHaveAttribute('style', /--icon-info-thick/);
  await expect(meetings.getByTestId('database-actions-filter')).not.toHaveAttribute('style', /--icon-info-thick/);
  await expect(row.getByTestId('row-expand-button')).toBeHidden();
  await expect(grid.getByRole('button', { name: /Today/ })).toBeVisible();
  await expect(grid.getByRole('button', { name: /Yesterday/ })).toBeVisible();
  await meetings.getByRole('button', { name: 'Refresh meetings' }).click();
  await expect(meetings.getByRole('button', { name: 'Refresh meetings' })).toBeEnabled();
  await row.hover();
  const open = row.getByTestId('row-expand-button');

  await expect(open).toBeVisible();
  await page.screenshot({ path: info.outputPath('meeting-aggregate.png'), animations: 'disabled' });
  await open.click();
  const side = page.getByTestId('database-side-peek');

  await expect(side).toBeVisible();
  await expect(side.getByTestId('row-title-input')).toHaveText(first.rowTitle);
  await expect(row).toBeInViewport();
  await side.getByTestId('row-detail-close').click();
  await expect(side).toBeHidden();
  await row.hover();
  await row.getByTestId(`meeting-row-more-${first.rowId}`).click();
  await expect(page.getByTestId(`meeting-row-trash-${first.rowId}`)).toHaveText('Move to trash');
  await expect(page.getByRole('menu')).toHaveAttribute('data-side', 'right');
  await expect(page.getByRole('menuitem')).toHaveCount(1);
  await page.keyboard.press('Escape');

  await meetings.getByTestId('database-actions-search').click();
  const search = meetings.getByTestId('database-actions-search-input');

  await expect(search).toBeFocused();
  await search.fill('review');
  await expect(row).toHaveCount(0);
  await expect(other).toBeVisible();
  await search.press('Escape');
  await expect(row).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('test-meeting-title', { detail: 'Edited title' })));
  await expect(row).toContainText('Edited title');
  expect(requests).not.toContain('PUT');
  expect(provisioning).toEqual([]);
  expect(history).toEqual([]);
  await meetings.getByTestId('database-actions-filter').click();
  const picker = page.getByRole('dialog');

  await expect(picker.getByRole('button', { name: 'Filed in' })).toBeVisible();
  await picker.getByRole('button', { name: 'Title', exact: true }).click();
  await page.getByTestId('meetings-filter-title').getByRole('button', { name: 'Edited title' }).click();
  await expect(meetings.getByTestId('database-filter-condition')).toContainText('Edited title');
  await expect(other).toHaveCount(0);
  await expect(row).toBeVisible();
  await expect.poll(() => aggregate.getMap('filters').get('title')).toBe('Edited title');
  await expect(meetings.getByTestId('database-actions-filter')).toHaveAttribute('style', /--icon-info-thick/);
  await meetings.getByTestId('database-actions-filter').click();
  await expect(meetings.getByTestId('database-filter-condition')).not.toBeVisible();
  await meetings.getByTestId('database-actions-filter').click();
  await meetings.getByTestId('database-filter-condition').click();
  await page.getByRole('button', { name: 'Delete filter' }).click();
  await expect(other).toBeVisible();
});

test('a slow meeting opens with progress in the side peek and keeps both row icons', async ({
  page,
  integrationsURL,
}, info) => {
  let release!: () => void;
  const loading = new Promise<void>((resolve) => { release = resolve; });

  await page.exposeFunction('waitForMeetingView', () => loading);
  const [first] = sources;
  const { meetings } = await setup(page, integrationsURL, { openMeetings: false, fixtureSources: [first] });

  await page.route('**/aggregate-databases/meeting_notes/rows*', (route) => route.fulfill({
    json: {
      code: 0,
      data: {
        items: [{
          database_id: first.databaseId, view_id: first.viewId, row_id: first.rowId,
          view_name: first.name, title: first.rowTitle, created_at: 1800000000, last_modified: 1800000000,
          created_by: null, last_edited_by: null, can_write: true, attendee_ids: [], external_attendees: [],
        }],
        has_more: false,
        next_cursor: null,
      },
    },
  }));
  await page.getByRole('button', { name: 'Meetings', exact: true }).click();
  const row = meetings.getByTestId(`meeting-row-${first.rowId}`);
  const title = row.getByRole('button', { name: first.rowTitle });
  const expand = row.getByTestId('row-expand-button');
  const side = page.getByTestId('database-side-peek');
  // An intermediate hidden commit restarts the slide-in animation even
  // when the loading panel and the final editor both end up visible.
  const visibility = await side.evaluateHandle((panel) => {
    const changes: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) changes.push(record.oldValue === null ? 'hide' : 'show');
    });

    observer.observe(panel, { attributeFilter: ['hidden'], attributeOldValue: true });
    return () => {
      observer.disconnect();
      return changes;
    };
  });

  try {
    await row.hover();
    await expand.click();
    await expect(side.getByRole('status')).toBeVisible();
    await expect(side.locator('.row-peek[aria-busy="true"]')).toHaveAttribute('data-peek-mode', 'side');
    await expect(title.locator('svg')).toBeVisible();
    await expect(expand.locator('svg')).toBeVisible();
    await expect(row.locator('[aria-busy="true"], [role="progressbar"], .animate-progress-container')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('meeting-side-loading.png'), animations: 'disabled' });
    await page.evaluate(() => document.documentElement.setAttribute('data-dark-mode', 'true'));
    await page.screenshot({ path: info.outputPath('meeting-side-loading-dark.png'), animations: 'disabled' });
  } finally {
    release();
  }

  await expect(side.getByTestId('row-title-input')).toHaveText(first.rowTitle);
  await expect(side.locator('.row-peek[aria-busy="true"]')).toHaveCount(0);
  await expect(title).toBeEnabled();
  expect(await visibility.evaluate((stop) => stop())).toEqual(['show']);
});

test('Meeting row hover highlights only the active control and preserves Grid geometry', async ({
  page,
  integrationsURL,
}, info) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const { meetings } = await setup(page, integrationsURL);

  await page.evaluate(() => document.documentElement.setAttribute('data-dark-mode', 'true'));
  const grid = meetings.getByTestId('meeting-aggregate-table');
  const [first, second] = sources;
  const row = grid.getByTestId(`meeting-row-${first.rowId}`);
  const other = grid.getByTestId(`meeting-row-${second.rowId}`);
  const title = row.getByRole('button', { name: first.rowTitle });
  const peek = row.getByTestId('row-expand-button');
  const menu = row.getByTestId(`meeting-row-more-${first.rowId}`);
  const filedIn = row.getByTestId(`meeting-filed-in-${first.rowId}`);
  const clear = 'rgba(0, 0, 0, 0)';

  await expect(title).toBeVisible({ timeout: 30_000 });
  await meetings.getByTestId('meetings-new').hover();
  const idleWidth = (await title.boundingBox())!.width;
  const initialRow = await row.boundingBox();

  expect(initialRow!.height).toBe(36);
  for (const button of [title, filedIn]) {
    const bounds = (await button.boundingBox())!;
    const icon = (await button.locator('svg').first().boundingBox())!;
    const cell = (await button.locator('..').boundingBox())!;

    expect(bounds.height).toBe(30);
    expect(icon.x - bounds.x).toBe(6);
    expect(icon.x - cell.x).toBe(8);
  }

  await title.hover({ position: { x: 16, y: 1 } });
  await grid.screenshot({ path: info.outputPath('title-hover.png'), animations: 'disabled' });
  await expect(row).toHaveCSS('background-color', clear);
  await expect(title).not.toHaveCSS('background-color', clear);
  await expect(filedIn).toHaveCSS('background-color', clear);
  await expect(menu).toHaveCSS('opacity', '1');
  await expect(peek).toBeVisible();
  const peekBounds = (await peek.boundingBox())!;
  const titleBounds = (await title.boundingBox())!;

  expect(peekBounds.width).toBe(26);
  expect(peekBounds.x - titleBounds.x - titleBounds.width).toBe(4);
  expect(titleBounds.width).toBe(idleWidth - peekBounds.width - 4);
  expect(await row.boundingBox()).toEqual(initialRow);
  await expect(other.getByTestId('row-expand-button')).toBeHidden();
  await expect(other.getByTestId(`meeting-row-more-${second.rowId}`)).toHaveCSS('opacity', '0');

  await row.locator('time').hover();
  await expect(page.getByRole('tooltip')).toContainText('2026');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toBeHidden();
  await expect(row).toHaveCSS('background-color', clear);
  await expect(title).toHaveCSS('background-color', clear);
  await expect(peek).toBeVisible();
  await filedIn.hover({ position: { x: 16, y: 1 } });
  await expect(filedIn).not.toHaveCSS('background-color', clear);
  await expect(filedIn).toHaveCSS('text-decoration-line', 'none');
  await expect(title).toHaveCSS('background-color', clear);
  await grid.screenshot({ path: info.outputPath('filed-in-hover.png'), animations: 'disabled' });

  await meetings.getByTestId('meetings-new').hover();
  await expect(peek).toBeHidden();
  await expect(menu).toHaveCSS('opacity', '0');
  expect((await title.boundingBox())!.width).toBe(idleWidth);
  await title.focus();
  await expect(menu).toHaveCSS('opacity', '1');
  await page.keyboard.press('Tab');
  await expect(peek).toBeFocused();
  await expect(other.getByTestId('row-expand-button')).toBeHidden();
});

test('Filed in stays aligned to the row and clipped titles are readable by keyboard in both themes', async ({
  page,
  integrationsURL,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const longTitle = 'Release planning with the entire engineering and design team';
  const { meetings } = await setup(page, integrationsURL, {
    fixtureSources: [{ ...sources[0], rowTitle: longTitle }, sources[1]],
  });

  await page.route('**/api/workspace/workspace/database?**', (route) =>
    route.fulfill({ json: { code: 0, data: { has_more: false, databases: [] } } })
  );
  const row = meetings.getByTestId(`meeting-row-${sources[0].rowId}`);
  const filedIn = row.getByTestId(`meeting-filed-in-${sources[0].rowId}`);
  const title = row.getByRole('button', { name: longTitle });

  await expect(title).toBeVisible({ timeout: 30_000 });
  for (const dark of ['false', 'true']) {
    await page.evaluate((value) => document.documentElement.setAttribute('data-dark-mode', value), dark);
    const header = meetings.getByRole('columnheader').first();
    const labelColor = await header.evaluate((element) => getComputedStyle(element).color);

    await expect(header.locator('svg').first()).toHaveCSS('color', labelColor);
    await expect(meetings.getByRole('button', { name: 'Refresh meetings' })).toHaveCSS('color', labelColor);
    await expect(filedIn.locator('svg').first()).toHaveCSS('color', labelColor);
    await row.getByTestId(`meeting-row-more-${sources[0].rowId}`).focus();
    await page.keyboard.press('Tab');
    await expect(title).toBeFocused();
    await expect(title).toHaveCSS('outline-width', '2px');
    await expect(page.getByRole('tooltip')).toHaveText(longTitle);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toBeHidden();

    const primary = await title.evaluate((element) => getComputedStyle(element).color);

    await filedIn.press('Enter');
    const picker = page.getByRole('dialog');

    await expect(picker.getByText('Move to', { exact: true })).toHaveCSS('color', primary);
    await expect(picker.getByRole('button', { name: /My meetings/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(picker.getByRole('alert')).toHaveCount(0);

    await expect(picker).toHaveAttribute('data-align', 'end');
    await expect(picker).toHaveAttribute('data-side', 'bottom');
    const cell = (await filedIn.boundingBox())!;

    await expect.poll(async () => {
      const box = (await picker.boundingBox())!;

      return Math.abs(box.x + box.width - cell.x - cell.width);
    }).toBeLessThan(1);
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await expect(filedIn).toBeFocused();
  }
});

test('Grid conditions and settings preserve aggregate group and property choices', async ({
  page,
  integrationsURL,
}, info) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const { meetings, aggregate } = await setup(page, integrationsURL);
  const table = meetings.getByTestId('meeting-aggregate-table');
  const first = table.getByTestId(`meeting-row-${sources[0].rowId}`);

  await expect(first).toBeVisible({ timeout: 30_000 });
  const settings = meetings.getByTestId('database-actions-settings');

  await settings.click();
  await expect(page.getByRole('menu')).toHaveAttribute('data-side', 'bottom');
  await expect(page.getByRole('menu')).toHaveAttribute('data-align', 'end');
  await page.getByTestId('database-properties-settings-trigger').hover();
  await expect(page.getByTestId('database-property-title')).toHaveAttribute('aria-disabled', 'true');
  const attendees = page.getByTestId('database-property-attendees');

  await expect(attendees).toHaveRole('menuitemcheckbox');
  await expect(attendees).toBeChecked();
  await page.screenshot({ path: info.outputPath('meeting-properties.png'), animations: 'disabled' });
  await attendees.getByRole('button', { name: 'Hide property Attendees' }).click();
  await expect.poll(() => aggregate.getMap('settings').get('columns')).toEqual(['title', 'createdTime', 'filedIn']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(first.getByRole('cell')).toHaveCount(3);
  await expect(table.getByRole('columnheader', { name: 'Attendees' })).toHaveCount(0);
  await settings.click();
  await page.getByTestId('database-properties-settings-trigger').hover();
  await expect(attendees).not.toBeChecked();
  await expect(attendees.getByRole('button', { name: 'Show property Attendees' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await table.getByRole('button', { name: /Today/ }).click();
  await expect(first).toHaveCount(0);
  await meetings.getByTestId('database-actions-search').click();
  await meetings.getByTestId('database-actions-search-input').fill('Planning');
  await expect(first).toBeVisible();
  await expect(table.getByRole('button', { name: /Today/ })).toBeDisabled();
  await meetings.getByTestId('database-actions-search-clear').click();
  await expect(first).toHaveCount(0);
  await table.getByRole('button', { name: /Today/ }).click();
  await meetings.getByTestId('database-actions-sort').click();
  await meetings.getByTestId('database-sort-condition').click();
  await page.getByTestId('sort-condition').getByRole('button', { name: 'Descending' }).click();
  await page.getByRole('menuitem', { name: 'Ascending' }).click();
  await expect(page.getByTestId('sort-condition').getByRole('button', { name: 'Ascending' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(table.getByRole('table').first()).toHaveAccessibleName('Yesterday');
  await meetings.getByTestId('database-add-filter-button').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Filed in' }).click();
  await page.getByTestId('meetings-filter-filedIn').getByRole('button', { name: 'Engineering' }).click();
  await expect(first).toHaveCount(0);
  await expect.poll(() => aggregate.getMap('filters').get('filedIn')).toBe(sources[1].databaseId);
  await page.screenshot({ path: info.outputPath('meeting-conditions.png'), animations: 'disabled' });
});

test('keeps consecutive column and source toggles made before the local replica publishes', async ({
  page,
  integrationsURL,
}) => {
  const { meetings, aggregate } = await setup(page, integrationsURL);

  await expect(meetings.getByTestId('meeting-aggregate-table')).toBeVisible({ timeout: 30_000 });
  await meetings.getByTestId('database-actions-settings').click();
  await page.getByTestId('database-properties-settings-trigger').hover();
  const columns = page.getByTestId(/^database-property-visibility-(attendees|createdTime)$/);

  await expect(columns).toHaveCount(2);
  // Both clicks happen before IndexedDB can notify React of the first write.
  await columns.evaluateAll((buttons) => buttons.forEach((button) => (button as HTMLElement).click()));
  await expect.poll(() => aggregate.getMap('settings').get('columns')).toEqual(['title', 'filedIn']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await meetings.getByTestId('database-actions-settings').click();
  await page.getByRole('menuitem', { name: 'Meeting databases', exact: true }).hover();
  const databases = page.getByRole('menuitemcheckbox').filter({ hasText: /My meetings|Engineering/ });

  await expect(databases).toHaveCount(2);
  await databases.evaluateAll((items) => items.forEach((item) => (item as HTMLElement).click()));
  await expect.poll(() => aggregate.getMap('settings').get('selected')).toEqual([]);
});

test('reconciles remote source selection and trashes only the original database row', async ({
  page,
  integrationsURL,
}) => {
  const { meetings, aggregate, requests } = await setup(page, integrationsURL);
  const [first, second] = sources;
  const row = meetings.getByTestId(`meeting-row-${first.rowId}`);
  const other = meetings.getByTestId(`meeting-row-${second.rowId}`);

  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(other).toBeVisible();
  aggregate.getMap('settings').set('selected', [first.databaseId]);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(other).toHaveCount(0);
  await expect(row).toBeVisible();
  aggregate.getMap('settings').delete('selected');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(other).toBeVisible();
  await page.route(`**/api/workspace/workspace/collab/${first.databaseId}/permission?**`, (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          object_id: first.databaseId,
          governing_view_id: first.viewId,
          collab_type: 1,
          can_read: true,
          can_write: true,
          can_comment: true,
          can_share: true,
          access_level: 50,
        },
      },
    })
  );
  const targets: unknown[] = [];

  await page.route('**/api/workspace/workspace/orphaned-view', (route) => {
    targets.push(route.request().postDataJSON().row_document_source);
    return route.fulfill({ json: { code: 0, data: [] } });
  });
  await page.route('**/api/workspace/workspace/page-view/*/update-name', (route) =>
    route.fulfill({ json: { code: 0 } })
  );
  await row.hover();
  await row.getByTestId(`meeting-row-more-${first.rowId}`).click();
  await page.getByTestId(`meeting-row-trash-${first.rowId}`).click();
  await expect(page.getByRole('alertdialog')).toContainText(first.rowTitle);
  await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Close' })).toBeVisible();
  await page.getByTestId('delete-row-confirm-button').click();
  await expect(row).toHaveCount(0);
  await expect(other).toContainText(second.rowTitle);
  expect(targets).toEqual([{ database_id: first.databaseId, database_view_id: first.viewId, row_id: first.rowId }]);
  expect(requests).not.toContain('PUT');
});

test('scrolling to the last meeting reveals the bottom page padding in one gesture', async ({
  page,
  integrationsURL,
}) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const extraRows = Array.from({ length: 30 }, (_, i) => ({
    id: `50000000-0000-4000-b000-${String(i + 1).padStart(12, '0')}`,
    title: `Session ${i + 1}`,
  }));
  const { meetings } = await setup(page, integrationsURL, { fixtureSources: [{ ...sources[0], extraRows }] });
  const table = meetings.getByTestId('meeting-aggregate-table');
  const notes = meetings.getByTestId('meetings-recent-notes');
  const last = table.getByRole('button', { name: 'Session 30', exact: true });

  await expect(last).toBeAttached();
  expect(await table.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  const bottomGap = () => notes.evaluate((el) => window.innerHeight - el.getBoundingClientRect().bottom);

  expect(await bottomGap()).toBeLessThan(0);
  await table.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect.poll(bottomGap).toBeCloseTo(20, 0);
  await expect(last).toBeInViewport({ ratio: 1 });
  await last.click();
  await expect(page.getByTestId('row-title-input')).toHaveText('Session 30');
});

test('a large source uses the query worker to sort and search beyond the first page', async ({
  page,
  integrationsURL,
}) => {
  const extraRows = Array.from({ length: 501 }, (_, i) => ({
    id: `50000000-0000-4000-b000-${String(i + 1).padStart(12, '0')}`,
    title: `Session ${String(i + 1).padStart(4, '0')}`,
  }));
  const workers: string[] = [];

  page.on('worker', (worker) => {
    if (worker.url().includes('meeting-query.worker')) workers.push(worker.url());
  });
  const { meetings, aggregate } = await setup(page, integrationsURL, { fixtureSources: [{ ...sources[0], extraRows }] });
  const table = meetings.getByTestId('meeting-aggregate-table');
  const rows = table.locator('[role=row][data-testid^="meeting-row-"]');

  await expect(table.getByRole('button', { name: /Today 502/ })).toBeVisible({ timeout: 30_000 });
  await expect(rows).toHaveCount(100);
  await expect(rows.first()).toContainText('Planning notes');
  await expect(table.getByText('Session 0501')).toHaveCount(0);
  expect(workers.length).toBeGreaterThan(0);

  const pageOffset = () => table.evaluate((element) => element.closest('.appflowy-scroll-container')?.scrollTop);
  const beforePrefetch = await pageOffset();

  await table.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(rows).toHaveCount(200);
  expect(await pageOffset()).toBe(beforePrefetch);
  const handle = table.getByTestId('meetings-resize-title');
  const width = Number(await handle.getAttribute('aria-valuenow'));
  const beforeResize = workers.length;

  await handle.press('ArrowRight');
  await expect.poll(() => aggregate.getMap('widths').get('title')).toBe(width + 8);
  await expect(handle).toBeFocused();
  await expect(rows).toHaveCount(200);
  expect(workers).toHaveLength(beforeResize);

  await table.evaluate((element) => { element.scrollTop = 3100; });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('test-meeting-title', { detail: 'Planning revised' })));
  await expect(rows.first()).toContainText('Planning revised');
  await expect.poll(() => workers.length).toBeGreaterThan(beforeResize);
  await expect(rows).toHaveCount(200);
  expect(await table.evaluate((element) => element.scrollTop)).toBe(3100);

  await meetings.getByTestId('database-actions-sort').click();
  await meetings.getByTestId('database-sort-condition').click();
  await page.getByTestId('sort-condition').getByRole('button', { name: 'Created time' }).click();
  await page.getByRole('button', { name: 'Title', exact: true }).click();
  await expect(page.getByTestId('sort-condition').getByRole('button', { name: 'Title' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(meetings.getByTestId('database-sort-condition')).toHaveText('Title');
  await expect(rows.first()).toContainText('Session 0501');
  await expect(rows.last()).toContainText('Session 0402');
  const beforeSearch = workers.length;

  await meetings.getByTestId('database-actions-search').click();
  await meetings.getByTestId('database-actions-search-input').fill('Session 0007');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Session 0007');
  // A worker startup error silently switches to the synchronous fallback.
  expect(workers.length).toBeGreaterThan(beforeSearch);

  // One local title and one indexed body match. A row from a different
  // database cannot authorize a match even if its ID is present here.
  const offsets: number[] = [];

  await page.route('**/api/search/workspace/meetings', (route) => {
    const request = route.request();
    const { offset } = request.postDataJSON();

    expect(request.method()).toBe('POST');
    expect(request.postDataJSON()).toEqual({ query: 'Session 0006', limit: 100, offset });
    offsets.push(offset);
    const data = offset === 0
      ? { items: [{ database_id: sources[1].databaseId, row_id: extraRows[0].id }], next_offset: 100 }
      : { items: [{ database_id: sources[0].databaseId, row_id: extraRows[499].id }] };

    return route.fulfill({ json: { code: 0, data } });
  });
  await meetings.getByTestId('database-actions-search-input').fill('Session 0006');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Session 0500');
  await expect(rows.last()).toContainText('Session 0006');
  expect(offsets).toEqual([0, 100]);
});

test('grouped tables share column widths, align inside the toolbar and keep horizontal scrolling local', async ({
  page,
  integrationsURL,
}) => {
  const { meetings, aggregate } = await setup(page, integrationsURL);
  const grid = meetings.getByTestId('meeting-aggregate-table');
  const row = grid.getByTestId(`meeting-row-${sources[0].rowId}`);
  const title = row.getByRole('cell').first();
  const header = grid.getByRole('columnheader').first();
  const create = meetings.getByTestId('meetings-new');
  const handles = grid.getByTestId('meetings-resize-title');

  await expect(handles).toHaveCount(2, { timeout: 30_000 });
  const before = Number(await handles.first().getAttribute('aria-valuenow'));
  const handle = (await handles.first().boundingBox())!;

  await page.mouse.move(handle.x + 2, handle.y + 10);
  await page.mouse.down();
  await page.mouse.move(handle.x + 82, handle.y + 10);
  await expect(header).toHaveCSS('width', `${before + 80}px`);
  await expect(title).toHaveCSS('width', `${before + 80}px`);
  await page.mouse.up();
  for (const separator of await handles.all()) {
    await expect(separator).toHaveAttribute('aria-valuenow', String(before + 80));
  }

  await expect.poll(() => aggregate.getMap('widths').get('title')).toBe(before + 80);
  for (const width of [1400, 980]) {
    await page.setViewportSize({ width, height: 900 });
    await title.hover();
    const section = (await meetings.boundingBox())!;
    const table = (await grid.boundingBox())!;
    const action = (await create.boundingBox())!;
    const menu = (await row.getByTestId(`meeting-row-more-${sources[0].rowId}`).boundingBox())!;
    const cell = (await title.boundingBox())!;

    expect(table.x - section.x).toBe(36);
    expect(table.width).toBe(section.width - 72);
    expect(table.x + table.width).toBeCloseTo(action.x + action.width, 0);
    expect(cell.x - table.x).toBe(28);
    expect((await header.boundingBox())!.x).toBe(cell.x);
    expect(menu.x).toBeGreaterThanOrEqual(table.x);
    expect(menu.x + menu.width).toBeLessThanOrEqual(cell.x);
  }

  const toolbarButton = await create.boundingBox();
  const left = (await title.boundingBox())!.x;

  await grid.evaluate((node) => node.scrollTo(120, 0));
  await expect.poll(async () => (await title.boundingBox())!.x).toBe(left - 120);
  expect((await header.boundingBox())!.x).toBe(left - 120);
  expect(await create.boundingBox()).toEqual(toolbarButton);
  await meetings.getByTestId('database-actions-settings').click();
  await page.getByTestId('grid-group-settings-trigger').hover();
  await page.getByTestId('grid-group-by-field-none').click();
  await expect(handles).toHaveCount(1);
  await expect.poll(() => aggregate.getMap('settings').get('group')).toBe('none');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Meetings', exact: true }).click();
  await expect(handles).toHaveCount(1);
  await expect(handles).toHaveAttribute('aria-valuenow', String(before + 80));
});

test('calendar refresh stays aligned and notes sync recovers on reconnect', async ({ page, integrationsURL }, info) => {
  await page.setViewportSize({ width: 1400, height: 768 });
  const { meetings, requests, provisioning } = await setup(page, integrationsURL, { temporaryFailures: 1 });
  const refresh = meetings.getByRole('button', { name: 'Refresh meetings' });
  const tooltip = page.locator('[data-slot="tooltip-content"]').filter({ hasText: 'Refresh meetings' });

  await page.evaluate(() => document.documentElement.setAttribute('data-dark-mode', 'true'));
  await refresh.click();
  await expect(meetings.getByTestId('meetings-sync-error')).toBeVisible();
  await expect(meetings.getByRole('button', { name: 'Retry' })).toHaveCount(0);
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
  for (const name of ['Create meeting note', 'New meeting']) {
    const action = (await meetings.getByRole('button', { name }).first().boundingBox())!;

    expect(action.x + action.width).toBeCloseTo(button.x + button.width, 0);
  }

  expect(requests).toHaveLength(1);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(meetings.getByTestId('meeting-aggregate-table')).toBeVisible();
  await expect(meetings.getByTestId('meetings-sync-error')).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(provisioning).toEqual([]);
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
  const prepare = meetings.getByRole('button', { name: 'Create meeting note' }).last();
  const hint = page.locator('[data-slot="tooltip-content"]').filter({ hasText: secondEvent });

  await expect(title).toHaveAttribute('tabindex', '0');
  await expect(meetings.getByRole('link', { name: 'Join meeting', exact: true }).last()).toBeInViewport();
  await expect(prepare).toBeInViewport();
  expect(await meetings.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const bounds = (await title.boundingBox())!;

  expect((await prepare.boundingBox())!.y).toBeGreaterThan(bounds.y + bounds.height);
  await page.keyboard.press('Tab');
  await title.focus();
  await expect(hint).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(title).not.toHaveAttribute('tabindex', '0');
  await expect(hint).not.toBeVisible();
});
