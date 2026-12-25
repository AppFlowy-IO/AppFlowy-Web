import { expect, test, type Page } from '@playwright/test';

import type { JobStatus, PresentationStatus, SourceEnvelope } from '../../../src/components/presentation/server-contract';
import type { MindMap } from '../../../src/components/presentation/types';

const title = 'LLM Iteration Lab';
const paragraph = 'Each change is measured against the baseline before the next one starts.';
const imageHolder = 'Accuracy by version';
const input = {
  title,
  paragraph,
  imageHolder,
  // Enough text around the cited passages that opening one has to scroll the editor to it.
  markdown: `# Overview\n\n${'Earlier notes.\n\n'.repeat(40)}# Iteration process\n\n${paragraph}\n\n${'Later notes.\n\n'.repeat(
    30
  )}# Visual evidence\n\n${imageHolder}\n\n${'Closing notes.\n\n'.repeat(10)}`,
};
const options = {
  allowWebSearch: false, design: 'auto', slideCountMode: 'auto', instructions: '',
  tone: 'auto', contentDensity: 'auto', reviewOutline: false, includeProperties: true,
  templateReuse: 'auto',
};
const theme = {
  id: 'paper', name: 'Paper', description: '', color: '#112233', background: '#FFFFFF',
  textColor: '#112233', font: 'Arial', bodyFont: 'Arial', footer: '', palette: [], guidelines: '',
};
const mapStyle = { structure: 'right-facing', branchLine: 'rounded' };

interface OlderMap { map: MindMap; envelope: SourceEnvelope; removed: string; paragraph: string; imageHolder: string }
const olderMap = (page: Page) => page.evaluate(() => (window as unknown as { olderMap: OlderMap }).olderMap);

/**
 * Opens a page whose saved mind map was made before the page was last edited: the session points
 * at a map of an earlier source revision. The page read and the map come from the fixture, which
 * builds both from the blocks of the real editor. `view` is how its button opens the map:
 * presented, or in the studio's page view.
 */
async function openEditedPage(
  page: Page, view: 'present' | 'page' = 'present', remaining = 0, origin = 'ai',
  lookup?: (query: URLSearchParams) => Pick<PresentationStatus, 'slideJobId' | 'mindmapJobId'>
) {
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/presentation-older-map-input.json', (route) => route.fulfill({ json: input }));
  await page.route('**/api/presentation/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const reply = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (path.endsWith('/status')) return reply({
      schemaVersion: 1, promptBundleVersion: 'test', plan: 'paid', isPro: true,
      usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 },
      remainingSlides: 100, maxSlides: 30, themes: [theme], slideSchemas: [1],
      aiResponses: { accountingReady: true, limit: 20, remaining },
      ...lookup?.(new URL(request.url()).searchParams),
    } satisfies PresentationStatus);
    if (path.endsWith('/styles') || path.endsWith('/decks')) return reply({ items: [], nextCursor: null });
    if (path.endsWith('/map')) {
      expect(new URL(request.url()).searchParams.get('pageId')).toBe('older-map-page');
      return reply({ items: [{ id: 'saved-map', kind: 'map', version: 2, origin }], nextCursor: null });
    }
    if (path.endsWith('/session')) return reply({
      workspaceId: 'workspace', actorId: 'actor', revision: 1,
      payload: request.method() === 'PUT' ? request.postDataJSON().session : {
        artifact: null, narrative: { id: 'saved-map', version: 2 }, style: null, options, mapStyle,
      },
    });
    if (path.endsWith('/artifacts/saved-map')) return reply({
      id: 'saved-map', workspaceId: 'workspace', version: 2, origin, createdAt: '2026-10-30T00:00:00Z',
      // Not the revision of the page read: the page has been edited since.
      sourceRevision: 'envelope-earlier', options, mapStyle, content: (await olderMap(page)).map,
    });
    if (path.endsWith('/reusable')) return reply(null);
    errors.push(`Unexpected API request: ${request.method()} ${path}`);
    return route.abort();
  });
  await page.route('**/presentation-older-map-fixture*', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<html><body id="body"><div id="root"></div><script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      await import('/playwright/support/presentation-older-map.fixture.tsx');
    </script></body></html>`,
  }));
  await page.goto(`/presentation-older-map-fixture?view=${view}`);
  await expect(page.getByRole('button', { name: 'Open mind map', exact: true })).toBeVisible({ timeout: 60_000 });
  return errors;
}

/** The editor has no usable saved AI map. Cloud owns the job even after its first reader goes away. */
async function startMap(page: Page, lostReply?: Promise<void>) {
  await page.addInitScript(() => {
    localStorage.setItem('token', JSON.stringify({
      access_token: 'test-only', refresh_token: 'test-only', user: { id: 'actor' },
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    }));
  });
  const submissions: string[] = [];
  const lookups: (string | null)[] = [];
  const requests: string[] = [];
  const job: JobStatus = {
    id: 'accepted-map', kind: 'mindmap', state: 'running', progressStream: !lostReply,
    sourceRevision: 'envelope-current', artifactId: null, resultVersion: null, committedUnits: 0, errorReason: null,
  };
  const errors = await openEditedPage(page, 'present', 2, 'structural', (query) => {
    if (!query.has('sourcePageId')) return {};
    expect(query.get('sourcePageId')).toBe('older-map-page');
    expect(query.has('slideRequestId')).toBe(false);
    const key = query.get('mindmapRequestId');

    // After a reload, the first exact lookup can race the commit of the accepted request.
    const found = key
      ? key === submissions[0] && (!lostReply || lookups.includes(key))
      : submissions.length > 0 && job.state === 'running';

    lookups.push(key);
    return { slideJobId: null, mindmapJobId: found ? job.id : null };
  });
  const { map, envelope } = await olderMap(page);

  await page.route('**/sources', (route) => route.fulfill({ json: { code: 0, data: envelope } }));
  await page.route('**/generate*', async (route) => {
    const body = route.request().postDataJSON();

    expect(body.task).toBe('mindmap');
    submissions.push(body.requestId);
    if (lostReply) {
      await lostReply;
      return route.abort();
    }
    return route.fulfill({ json: { code: 0, data: job } });
  });
  await page.route('**/jobs/accepted-map/events', (route) => {
    requests.push('events');
    return route.fulfill({ contentType: 'text/event-stream', body: 'data: {"id":"accepted-map","stage":"writing"}\n\n' });
  });
  await page.route('**/jobs/accepted-map', (route) => {
    const method = route.request().method();

    requests.push(method);
    if (method === 'DELETE') {
      job.state = 'canceled';
      job.progressStream = false;
    }
    return route.fulfill({ json: { code: 0, data: job } });
  });
  await page.route('**/map?*', (route) => {
    expect(new URL(route.request().url()).searchParams.get('pageId')).toBe('older-map-page');
    const items = job.artifactId ? [{ id: job.artifactId, version: job.resultVersion, origin: 'ai', kind: 'map' }] : [];

    return route.fulfill({ json: { code: 0, data: { items, nextCursor: null } } });
  });
  await page.route('**/artifacts/new-map*', (route) => {
    expect(new URL(route.request().url()).searchParams.get('version')).toBe('1');
    return route.fulfill({ json: { code: 0, data: {
      id: 'new-map', version: 1, origin: 'ai', generationJobId: job.id, sourceRevision: envelope.revision,
      options, mapStyle, content: map,
    } } });
  });
  const open = page.getByRole('button', { name: 'Open mind map', exact: true });

  await open.click();
  await expect.poll(() => submissions.length).toBe(1);
  expect(submissions[0]).toBeTruthy();
  return { job, open, submissions, lookups, requests, errors };
}

test('closing a running AI mind map detaches and reopening follows the accepted job', async ({ page }) => {
  const { job, open, submissions, lookups, requests, errors } = await startMap(page);

  // The stream ends early. The same job remains available to poll after the panel closes.
  await expect.poll(() => requests).toContain('GET');
  await page.getByRole('button', { name: 'Back to page', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const previous = requests.length;

  await open.click();
  await expect.poll(() => requests.slice(previous)).toContain('GET');
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  job.state = 'succeeded';
  job.progressStream = false;
  job.artifactId = 'new-map';
  job.resultVersion = 1;
  await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible();
  expect(requests.slice(0, previous)).toContain('events');
  expect(lookups).toContain(null);
  expect(submissions).toHaveLength(1);
  expect(requests).not.toContain('DELETE');
  expect(errors).toEqual([]);
});

test('reloading before the AI mind map reply recovers by request ID and only Cancel stops it', async ({ page }) => {
  let release!: () => void;
  const lostReply = new Promise<void>((resolve) => { release = resolve; });

  try {
    const { open, submissions, lookups, requests, errors } = await startMap(page, lostReply);

    const previous = lookups.length;

    await page.reload();
    await open.click();
    await expect.poll(() => requests).toContain('GET');
    expect(lookups.slice(previous)).toEqual([submissions[0], submissions[0]]);
    expect(requests).not.toContain('DELETE');
    const cancel = page.getByRole('button', { name: 'Cancel', exact: true });

    await cancel.click();
    await expect.poll(() => requests).toContain('DELETE');
    await expect(page.getByRole('button', { name: 'Retry AI mind map', exact: true })).toBeVisible();
    await expect(cancel).toHaveCount(0);
    expect(requests.filter((method) => method === 'DELETE')).toHaveLength(1);
    expect(submissions).toHaveLength(1);
    expect(errors).toEqual([]);
  } finally {
    release();
  }
});

test('a legacy structural map is skipped and a failed AI request offers only an AI retry', async ({ page }) => {
  const errors = await openEditedPage(page, 'present', 2, 'structural');
  const { envelope, map } = await olderMap(page);
  const attempts: string[] = [];
  const unexpected: string[] = [];

  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/map/structure') || path.endsWith('/artifacts/saved-map')) unexpected.push(path);
  });
  await page.route('**/sources', (route) => route.fulfill({ json: { code: 0, data: envelope } }));
  await page.route('**/generate', (route) => {
    attempts.push(route.request().postDataJSON().task);
    const data = attempts.length === 1
      ? { id: 'first', kind: 'mindmap', state: 'failed', errorReason: 'AI_EXECUTION_UNAVAILABLE' }
      : { id: 'retry', kind: 'mindmap', state: 'succeeded', artifactId: 'new-map', resultVersion: 1 };
    return route.fulfill({ json: { code: 0, data } });
  });
  await page.route('**/artifacts/new-map*', (route) => route.fulfill({ json: { code: 0, data: {
    id: 'new-map', version: 1, origin: 'ai', sourceRevision: envelope.revision, options, mapStyle, content: map,
  } } }));

  await page.getByRole('button', { name: 'Open mind map', exact: true }).click();
  const state = page.getByRole('region', { name: 'Mind map availability' });
  await expect(state).toContainText('The AI service is unavailable');
  await expect(page.getByText(/The AI service is unavailable/)).toHaveCount(1);
  await expect(state).not.toContainText(/page[- ]structure/i);
  await expect(page.getByRole('region', { name: 'Interactive mind map' })).toHaveCount(0);
  expect(attempts).toEqual(['mindmap']);
  await state.getByRole('button', { name: 'Retry AI mind map' }).click();
  await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible();
  expect(attempts).toEqual(['mindmap', 'mindmap']);
  expect(unexpected).toEqual([]);
  expect(errors).toEqual([]);
});

test('a failed update keeps the fullscreen map open and Retry shows the new map', async ({ page }) => {
  const errors = await openEditedPage(page, 'present', 2);
  const { map, envelope } = await olderMap(page);
  const updated = { ...map, nodes: map.nodes.map((node) => node.parentId === null ? { ...node, label: 'Updated study' } : node) };
  let attempts = 0;
  await page.route('**/sources', (route) => route.fulfill({ json: { code: 0, data: envelope } }));
  await page.route('**/generate', (route) => {
    expect(route.request().postDataJSON().sources).toEqual([{ pageId: 'older-map-page', expectedRevision: 'current' }]);
    attempts++;
    const data = attempts === 1
      ? { id: 'job-1', kind: 'mindmap', state: 'failed', errorReason: 'GENERATION_FAILED' }
      : { id: 'job-2', kind: 'mindmap', state: 'succeeded', artifactId: 'updated-map', resultVersion: 1 };
    return route.fulfill({ json: { code: 0, data } });
  });
  await page.route('**/artifacts/updated-map*', (route) => route.fulfill({ json: { code: 0, data: {
    id: 'updated-map', version: 1, origin: 'ai', sourceRevision: envelope.revision, options, mapStyle, content: updated,
  } } }));
  await page.getByRole('button', { name: 'Open mind map', exact: true }).click();
  const error = page.getByRole('status').filter({ hasText: 'Showing the saved version' });
  await expect(error).toBeVisible();
  await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible();
  expect(attempts).toBe(1);
  await error.getByRole('button', { name: 'Retry update' }).click();
  await expect(page.getByRole('button', { name: 'Updated study', exact: true })).toBeVisible();
  await expect(error).toHaveCount(0);
  expect(attempts).toBe(2);
  expect(errors).toEqual([]);
});

for (const dark of [false, true]) {
  test(`a map made before the page was edited names and opens the sources the page still has (dark=${dark})`, async ({ page }) => {
    await page.addInitScript((dark) => localStorage.setItem('dark-mode', String(dark)), dark);
    const errors = await openEditedPage(page);
    const cited = await olderMap(page);
    const present = () => page.getByRole('button', { name: 'Open mind map', exact: true }).click();
    const map = page.getByRole('region', { name: 'Interactive mind map' });
    const sources = page.getByRole('group', { name: 'Sources', exact: true });
    const tooltip = (number: number) => page.getByRole('tooltip', { name: new RegExp(`^Source ${number} ·`) });
    const block = (id: string) => page.locator(`[data-document-id="older-map-page"][data-block-id="${id}"]`);
    const shot = (name: string) =>
      page.screenshot({ path: `test-results/presentation/older-map-${name}-${dark ? 'dark' : 'light'}.png`, animations: 'disabled' });

    await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(dark));
    await present();

    // A block the page still has, which the map cites by the earlier revision of the page.
    await page.getByRole('button', { name: 'Iteration process', exact: true }).click();
    await expect(sources.getByRole('button')).toHaveText(['2', '3']);
    const passage = page.getByRole('button', { name: `Open source 2: ${title} · Iteration process`, exact: true });

    await passage.hover();
    await expect(tooltip(2)).toContainText(paragraph);
    await expect(tooltip(2)).not.toContainText('Source unavailable');
    await shot('block-hover');

    // A block the page no longer has says so, on hover and when opened, and shows no citation ID.
    const gone = page.getByRole('button', { name: 'Open source 3: Source unavailable', exact: true });

    await gone.hover();
    await expect(tooltip(3)).toContainText('Not found in this page as it is now.');
    await gone.click();
    const missing = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Source unavailable', exact: true }) });

    await expect(missing).toContainText('This source was not found in this page as it is now, so it cannot be opened from here.');
    await shot('missing-source');
    expect(cited.removed).toContain(':rev:earlier');
    expect(await page.locator('body').innerText()).not.toContain(':rev:');
    await expect(page.locator('[aria-label*=":rev:"]')).toHaveCount(0);
    await missing.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(missing).toHaveCount(0);
    await expect(map).toBeVisible();

    // Opening the first one leaves the map and shows the block in the real editor.
    await page.getByRole('button', { name: 'Iteration process', exact: true }).click();
    await passage.click();
    await expect(map).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-revealed', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-opened-block', cited.paragraph);
    await expect(block(cited.paragraph)).toBeInViewport();
    await expect(block(cited.paragraph)).toHaveClass(/highlight-block/);
    await expect(block(cited.paragraph)).toContainText(paragraph);

    // A database cell keeps its ID: it is named by its database, row and field, and opens its row.
    await page.evaluate(() => scrollTo(0, 0));
    await present();
    await page.getByRole('button', { name: 'v3 Retrieval', exact: true }).click();
    // The model wrote the cell's ID into this summary: the reader gets the row and the field.
    await expect(page.getByText('What retrieval changed (“v3 Retrieval › Notes”).', { exact: true })).toBeVisible();
    const cell = page.getByRole('button', { name: 'Open source 4: LLM Experiments · v3 Retrieval › Notes', exact: true });

    await cell.hover();
    await expect(tooltip(4)).toContainText('Retrieval grounded the answers.');
    await shot('cell-hover');
    await cell.click();
    await expect(map).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-opened-row', 'experiments-view:row-v3');

    // An image is named by what it is and where it is, and opens at the block that holds it.
    await present();
    await page.getByRole('button', { name: 'Visual evidence', exact: true }).click();
    const image = page.getByRole('button', { name: `Open source 5: ${title} · Visual evidence`, exact: true });

    await image.hover();
    await expect(tooltip(5)).toContainText('Image');
    await expect(tooltip(5)).not.toContainText('Source unavailable');
    await image.click();
    await expect(map).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-opened-block', cited.imageHolder);
    await expect(block(cited.imageHolder)).toBeInViewport();
    expect(errors).toEqual([]);
  });

  test(`the page view of an older map says that it is older and names what its notes cite (dark=${dark})`, async ({ page }) => {
    await page.addInitScript((dark) => localStorage.setItem('dark-mode', String(dark)), dark);
    const errors = await openEditedPage(page, 'page');

    await page.getByRole('button', { name: 'Open mind map', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Interactive mind map' })).toBeVisible();
    await expect(
      page.getByText('This map is not based on the page as it is now. Its sources open as long as they are still on this page.', { exact: true })
    ).toBeVisible();
    // The model wrote two citation IDs into this note: a block the page still has, and one it no longer has.
    await expect(
      page.getByText('Figures are examples (see “Iteration process” and [source unavailable]).', { exact: true })
    ).toBeVisible();
    expect(await page.locator('body').innerText()).not.toContain(':rev:');
    await page.screenshot({ path: `test-results/presentation/older-map-page-view-${dark ? 'dark' : 'light'}.png`, animations: 'disabled' });
    expect(errors).toEqual([]);
  });
}
