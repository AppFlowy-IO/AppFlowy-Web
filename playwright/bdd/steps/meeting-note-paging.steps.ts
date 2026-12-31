/* eslint-disable import/default, import/no-named-as-default-member -- protobufjs exposes its Node API via its default export. */
import { createHash } from 'node:crypto';

import { expect, type Page, type Request, type Response } from '@playwright/test';
import { createBdd } from 'playwright-bdd';
import protobuf from 'protobufjs';

import { signInWithPasswordViaUi } from '../../support/auth-flow-helpers';
import { DEFAULT_LOCAL_FIXTURE_PASSWORD } from '../../support/auth-utils';
import { openRowDetailByRowId } from '../../support/row-detail-helpers';
import { DatabaseGridSelectors, DatabaseViewSelectors } from '../../support/selectors';
import { expectNoPeek, expectPeekOpen, navigatePeek, peek, peekNavigationButton } from '../../support/side-peek-helpers';

import type { collab } from '../../../src/proto/messages';

const { Given, When, Then, After } = createBdd();
const workspaceId = '997c87ed-1667-4a62-8c0a-a74ee1aadb4b';
const rowsPath = `/api/workspace/${workspaceId}/aggregate-databases/meeting_notes/rows`;

// Independent of the API. From the af_server_20261231.zip fixture's creation manifest,
// count each source row once, newest first, and hash JSON.stringify of the tuples below.
const fixtureDigest = '631fabb7a392ccc981412a133d59855a4a4bb7efc0382e51a387bfe58f6e0fc4';
// Cloud backup/README.md identifies the containers independently of the names
// returned by the aggregate. All four tabs are called Grid.
const fixtureSources = new Map([
  ['7319c37d-e246-4f0e-b1be-3b5e82d55964', { name: 'Product & Design', viewId: 'c2bff4ca-4a54-4b85-b817-9ab35cb1b956' }],
  ['6066f9fd-360c-4ff8-91d7-b3b0b8bf8afd', { name: 'Cloud & Infrastructure', viewId: 'b7a01fd9-0373-4099-b49f-ae2b6ae58b71' }],
  ['1bc2beee-799a-4779-b89a-aaff410ea473', { name: 'Desktop, Web & Mobile', viewId: '7a796763-d3cf-4556-86f4-1f20662b1d1c' }],
  ['d125fc4f-de11-46ed-876c-84eb5c05d417', { name: 'QA & Release', viewId: '153cef5c-2414-4b89-987e-bc472bbfee1b' }],
]);

type Note = { database_id: string; view_id: string; row_id: string; title: string; created_at: number };
type NotesPage = { items: Note[]; has_more: boolean; next_cursor: string | null };
type LoadedPage = NotesPage & { etag: string };
type Browse = {
  requests: URL[];
  sourceReads: string[];
  first: LoadedPage;
  last?: LoadedPage;
  peekOrder?: Note[];
  continuationGate?: Promise<void>;
};
const sessions = new WeakMap<Page, Browse>();
const blockedWrites = new WeakMap<Page, string[]>();

// Both the single and batch full-sync POSTs can carry edits. Allow a pure read with
// an optional state vector. Unknown bodies must never reach a shared fixture.
function readsOnly(request: Request, path: string) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return true;
  if (request.method() !== 'POST') return false;
  if (/^database\/[^/]+\/blob\/diff$/.test(path) || path === 'collab/embed-info/list') return true;
  if (!/^collab\/(?:[^/]+\/full-sync|full-sync\/batch)$/.test(path)) return false;
  const bytes = request.postDataBuffer();

  if (!bytes) return false;
  const protocol = protobuf.loadSync('src/proto/collab.proto');

  try {
    if (path === 'collab/full-sync/batch') {
      const batch = protocol.lookupType('collab.CollabBatchSyncRequest').decode(bytes) as unknown as collab.CollabBatchSyncRequest;

      return batch.items.every((item) => !item.docState?.length);
    }

    const item = protocol.lookupType('collab.CollabDocStateParams').decode(bytes) as unknown as collab.CollabDocStateParams;

    return !item.docState?.length;
  } catch {
    return false;
  }
}

async function protectFixture(page: Page) {
  const writes: string[] = [];
  const workspace = new RegExp(`^/api/workspace/(?:v1/)?${workspaceId}/(?:v2/)?`);
  const resources = /^(?:aggregate-databases|meeting-database|settings\/meeting-notes|database|page-view|space|trash|(?:restore|delete)-all-pages-from-trash|batch\/collab|collab)(?:\/|$)/;

  blockedWrites.set(page, writes);
  // Install before login. Authentication and unrelated workspace calls do not match.
  // Native HTTP caching is disabled by routing, so the app itself must send the ETags.
  await page.context().route((url) => workspace.test(url.pathname), async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(workspace, '').replace(/\/$/, '');

    if (resources.test(path) && !readsOnly(request, path)) {
      writes.push(`${request.method()} ${path}`);
      return route.abort('blockedbyclient');
    }

    if (isContinuation(request)) await sessions.get(page)?.continuationGate;
    return route.continue();
  });
}

After({ tags: '@meeting-note-paging' }, async ({ page }) => {
  expect(blockedWrites.get(page), 'Browsing the shared Meeting Notes fixture must not attempt any writes').toEqual([]);
});

function session(page: Page) {
  const state = sessions.get(page);

  if (!state) throw new Error('Open Nathan’s Meeting Notes first');
  return state;
}

function isRowsRequest(request: Request) {
  return request.method() === 'GET' && new URL(request.url()).pathname === rowsPath;
}

function isContinuation(request: Request) {
  return isRowsRequest(request) && new URL(request.url()).searchParams.has('cursor');
}

async function readPage(response: Response): Promise<LoadedPage> {
  expect(response.status()).toBe(200);
  const { code, data } = (await response.json()) as { code: number; data: NotesPage };

  expect(code).toBe(0);
  expect(data.items.length).toBeGreaterThan(0);
  expect(data.items.length).toBeLessThanOrEqual(100);
  const etag = await response.headerValue('etag');

  if (!etag) throw new Error('Meeting Notes did not return a page ETag');
  return { ...data, etag };
}

function grid(page: Page) {
  return page.getByTestId('meeting-aggregate-table');
}

async function expectDisplayed(page: Page, notes: Note[]) {
  const rows = grid(page).locator('[data-meeting-row-id]');

  await expect(rows).toHaveCount(notes.length, { timeout: 30_000 });
  const displayed = await rows.evaluateAll((elements) =>
    elements.map((row) => ({
      id: row.getAttribute('data-meeting-row-id'),
      database: row.getAttribute('data-database-id'),
      title: row.querySelector('[role="cell"] button')?.textContent?.trim(),
      created: row.querySelector('time')?.dateTime,
    }))
  );

  // Today and Yesterday can split a month differently depending on the runner's clock.
  // Compare every rendered row, while checking global chronological order on the wire.
  expect(displayed.sort((a, b) => String(b.created).localeCompare(String(a.created)))).toEqual(
    notes.map((r) => ({
      id: r.row_id,
      database: r.database_id,
      title: r.title,
      created: new Date(r.created_at * 1000).toISOString(),
    }))
  );
}

Given('Nathan opens Meetings in the workspace with four linked meeting databases', async ({ page }) => {
  await protectFixture(page);
  await signInWithPasswordViaUi(page, 'nathan@appflowy.io', DEFAULT_LOCAL_FIXTURE_PASSWORD);
  await page.goto(`/app/${workspaceId}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('current-workspace-name')).toHaveText('nathan workspace', { timeout: 30_000 });
  const requests: URL[] = [];
  const sourceReads: string[] = [];

  page.on('request', (request) => {
    const source = new URL(request.url()).pathname.match(/\/database\/([^/]+)\/blob\/diff$/)?.[1];

    if (source) sourceReads.push(source);
    // Revalidating an already loaded page on focus is independent of scroll pagination.
    if (isRowsRequest(request) && !request.headers()['if-none-match']) requests.push(new URL(request.url()));
  });
  const response = page.waitForResponse((r) => isRowsRequest(r.request()), { timeout: 30_000 });

  await page.getByRole('button', { name: 'Meetings', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${workspaceId}/meetings$`));
  sessions.set(page, { requests, sourceReads, first: await readPage(await response) });
});

Then('the first Meeting Notes request and the grid contain the newest 100 fixture rows', async ({ page }) => {
  const { requests, first } = session(page);

  expect(first.items).toHaveLength(100);
  expect(first.has_more).toBe(true);
  expect(first.next_cursor).toMatch(/\S/);
  await expectDisplayed(page, first.items);
  await expect(grid(page).getByRole('progressbar')).toHaveCount(0);
  const notes = page.getByTestId('meetings-recent-notes');

  await expect(notes.getByRole('button', { name: /^(load|show) more/i })).toHaveCount(0);
  expect(requests).toHaveLength(1);
  expect(requests[0].searchParams.get('limit')).toBe('100');
  expect(requests[0].searchParams.has('cursor')).toBe(false);
});

When('Nathan scrolls to the bottom of the Meeting Notes grid', async ({ page }) => {
  const table = grid(page);
  const height = await table.evaluate((el) => el.scrollHeight);

  const state = session(page);
  let release!: () => void;
  let next: Request | undefined;
  let response: Response | null | undefined;

  // Hold the real GET inside the fixture guard so the spinner is observable
  // even on localhost. A second route could bypass the guard or race teardown.
  await table.hover();
  state.continuationGate = new Promise<void>((resolve) => {
    release = resolve;
  });

  try {
    const request = page.waitForRequest(isContinuation, { timeout: 30_000 });

    await page.mouse.wheel(0, height);
    next = await request;
    await expect(table).toHaveAttribute('aria-busy', 'true');
    await expect(table.getByRole('progressbar')).toBeInViewport();
    await expect(table.locator('[data-meeting-row-id]')).toHaveCount(100);
  } finally {
    delete state.continuationGate;
    release();
    response = await next?.response();
  }

  if (!response) throw new Error('Meeting Notes cursor request failed');
  state.last = await readPage(response);
  await expect(table.getByRole('progressbar')).toHaveCount(0);
  await expect(table).toHaveAttribute('aria-busy', 'false');
});

Then('the grid requests the next cursor and displays all 128 fixture rows', async ({ page }) => {
  const { requests, first, last, sourceReads } = session(page);

  if (!last) throw new Error('Scroll the Meeting Notes grid first');
  expect(requests).toHaveLength(2);
  expect(requests[1].searchParams.get('cursor')).toBe(first.next_cursor);
  expect(requests[1].searchParams.get('limit')).toBe('100');
  expect(last.has_more).toBe(false);
  expect(last.next_cursor).toBeNull();
  const all = [...first.items, ...last.items];

  // A developer can have unrelated notes in another linked database. CI restores
  // the clean archive and must have exactly 100 + 28 rows across these four sources.
  if (process.env.CI) expect(last.items).toHaveLength(28);
  expect(new Set(all.map((r) => r.row_id)).size).toBe(all.length);
  const fixture = all.filter((r) => fixtureSources.has(r.database_id));

  expect(fixture).toHaveLength(128);
  const tuples = fixture.map((r) => [r.database_id, r.view_id, r.row_id, r.title, r.created_at]);
  const actual = createHash('sha256').update(JSON.stringify(tuples)).digest('hex');

  expect(actual, 'Check the restored meeting fixture and chronological order').toBe(fixtureDigest);
  expect(sourceReads.filter((id) => fixtureSources.has(id)), 'Browsing must not download all linked databases').toEqual([]);
  await expectDisplayed(page, all);
});

Then('scrolling to the end again does not request another Meeting Notes page', async ({ page }) => {
  const table = grid(page);

  await table.hover();
  await page.mouse.wheel(0, await table.evaluate((el) => el.scrollHeight));
  await expect(table.locator('[data-meeting-row-id]').last()).toBeInViewport();
  await expect.poll(() => table.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
  expect(session(page).requests).toHaveLength(2);
});

Then('on focus Web revalidates both pages with their own ETags and keeps the displayed notes after two 304 responses', async ({ page }) => {
  const { first, last, requests } = session(page);

  if (!last) throw new Error('Scroll the Meeting Notes grid first');
  expect(first.etag).not.toBe(last.etag);
  const validations = requests.map((url) =>
    page.waitForResponse((r) => isRowsRequest(r.request()) && r.url() === url.href, { timeout: 15_000 })
  );

  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const responses = await Promise.all(validations);

  for (const [index, response] of responses.entries()) {
    const expected = index === 0 ? first.etag : last.etag;

    expect(await response.request().headerValue('if-none-match')).toBe(expected);
    expect(response.status()).toBe(304);
    expect(await response.headerValue('etag')).toBe(expected);
    await response.finished();
  }

  await expectDisplayed(page, [...first.items, ...last.items]);
  await expect(grid(page).locator('[data-meeting-row-id]').last()).toBeInViewport();
});

Then('the Filed in cells identify their meeting database containers', async ({ page }) => {
  const state = session(page);
  const notes = new Map(state.first.items.map((note) => [note.row_id, note]));
  const rows = grid(page).locator('[data-meeting-row-id]');

  // Preserve the displayed group order. A local account can also have private
  // notes or a subset of these databases selected. Never change its selection.
  await expect(rows.nth(1)).toBeVisible({ timeout: 30_000 });
  const ids = await rows.evaluateAll((elements) => elements.map((row) => row.getAttribute('data-meeting-row-id')));
  const order = ids.map((id) => {
    const note = id && notes.get(id);

    if (!note) throw new Error(`Unknown meeting row ${id}`);
    return note;
  });
  const sources = new Set<string>();

  for (const note of order) {
    const source = fixtureSources.get(note.database_id);

    if (!source) continue;
    sources.add(note.database_id);
    expect(note.view_id).toBe(source.viewId);
    const row = grid(page).getByTestId(`meeting-row-${note.row_id}`);

    await expect(row).toHaveAttribute('data-database-id', note.database_id);
    await expect(row.getByTestId(`meeting-filed-in-${note.row_id}`)).toHaveText(source.name);
  }

  if (process.env.CI) expect(sources).toEqual(new Set(fixtureSources.keys()));
  expect(sources.size).toBeGreaterThan(0);
  state.peekOrder = order;
});

function displayedMeetings(page: Page) {
  const order = session(page).peekOrder;

  if (!order) throw new Error('Check the displayed meeting databases first');
  const index = order.findIndex((note, i) =>
    fixtureSources.has(note.database_id) &&
    fixtureSources.has(order[i + 1]?.database_id) &&
    note.database_id !== order[i + 1].database_id
  );

  if (index < 0) throw new Error('Expected adjacent meeting notes from different seeded databases');
  return { current: order[index], next: order[index + 1], index, count: order.length };
}

async function expectMeetingPeek(page: Page, note: Note) {
  const source = fixtureSources.get(note.database_id);

  if (!source) throw new Error('Expected a seeded meeting database');
  await expectPeekOpen(page, 'side', note.title);
  await expect(peek(page).getByTestId('meeting-peek-filed-in')).toHaveText(source.name, { timeout: 15_000 });
  await expect(peek(page).getByTestId('row-detail-header')).toBeVisible();
  await expect(peek(page).getByTestId('present-button')).toHaveCount(0);
}

When('Nathan opens a meeting note in side peek', async ({ page }) => {
  const { current } = displayedMeetings(page);
  const row = grid(page).getByTestId(`meeting-row-${current.row_id}`);

  await row.getByRole('button', { name: current.title, exact: true }).click();
});

Then('the meeting peek shows its database link and hides Present', async ({ page }) => {
  await expectMeetingPeek(page, displayedMeetings(page).current);
});

Then('Next and Previous follow the displayed meeting order and update the database link', async ({ page }) => {
  const { current, next, index, count } = displayedMeetings(page);

  await expect(peekNavigationButton(page, 'previous')).toBeEnabled({ enabled: index > 0 });
  await expect(peekNavigationButton(page, 'next')).toBeEnabled();
  await navigatePeek(page, 'next', 'button');
  await expectMeetingPeek(page, next);
  await expect(peekNavigationButton(page, 'previous')).toBeEnabled();
  await expect(peekNavigationButton(page, 'next')).toBeEnabled({ enabled: index + 2 < count });
  await navigatePeek(page, 'previous', 'button');
  await expectMeetingPeek(page, current);
});

When('Nathan follows the Filed in link in the meeting peek', async ({ page }) => {
  await peek(page).getByTestId('meeting-peek-filed-in').click();
});

Then('the linked meeting database grid opens', async ({ page }) => {
  const { current } = displayedMeetings(page);

  await expectNoPeek(page);
  await expect(DatabaseGridSelectors.grid(page)).toBeVisible({ timeout: 30_000 });
  await expect(DatabaseViewSelectors.viewTab(page, current.view_id)).toHaveAttribute('data-state', 'active');
});

Then('a note opened from that grid also shows its database link and hides Present', async ({ page }) => {
  const { current } = displayedMeetings(page);

  await openRowDetailByRowId(page, current.row_id);
  await expectMeetingPeek(page, current);
});
