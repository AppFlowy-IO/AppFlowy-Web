import { expect, test, type Page } from '@playwright/test';

const reference = { id: 'saved-map', version: 3 };
// Simulate a session saved when web search and slide counts were selectable.
const options = {
  allowWebSearch: true, design: 'auto', slideCountMode: 'preset', slideCount: 8, instructions: '',
  tone: 'auto', contentDensity: 'auto', reviewOutline: false, includeProperties: false,
  templateReuse: 'auto',
};
const mapStyle = { structure: 'two-sided', branchLine: 'curved' };
const status = {
  schemaVersion: 1, promptBundleVersion: 'test', plan: 'paid', isPro: true,
  usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 },
  remainingSlides: 100, maxSlides: 30, themes: [], slideSchemas: [1],
  aiResponses: { accountingReady: true, remaining: 20 },
};
const source = {
  schemaVersion: 1, revision: 'revision', title: 'Product launch',
  sources: [{ pageId: 'page', title: 'Product launch', kind: 'document', revision: 'native', original: null }],
  blocks: [{ id: 'paragraph', pageId: 'page', kind: 'paragraph', text: 'Launch in December. Deliver reliable collaboration.', sourceIds: ['paragraph'], children: [], semantic: null }],
  assets: [], databaseViews: [], references: {}, dependencyRevisions: [], coverage: [],
};
const hint = 'Your mind map guides the presentation structure. Facts and details come from the original document.';

type Payload = { narrative?: typeof reference; task?: string; sources?: unknown[] };
async function openSetup(page: Page, configuration: { revision?: string; savedMap?: boolean } = {}) {
  const calls: { generate: Payload[]; reuse: Payload[]; assess: number; errors: string[] } = {
    generate: [], reuse: [], assess: 0, errors: [],
  };

  page.on('pageerror', (error) => calls.errors.push(error.message));
  await page.route('**/api/presentation/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const reply = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (path.endsWith('/status')) return reply(status);
    if (path.endsWith('/styles')) return reply({ items: [], nextCursor: null });
    if (path.endsWith('/decks')) return reply({ items: [], nextCursor: null });
    if (path.endsWith('/session')) return reply({
      workspaceId: 'workspace', actorId: 'actor', revision: 1,
      payload: request.method() === 'PUT' ? request.postDataJSON().session
        : { artifact: null, narrative: configuration.savedMap === false ? null : reference, style: null, options, mapStyle },
    });
    if (path.endsWith('/sources')) return reply({ ...source, revision: configuration.revision ?? source.revision });
    if (path.endsWith('/reusable')) {
      calls.reuse.push(request.postDataJSON());
      return reply(null);
    }

    if (path.endsWith('/slides/assess')) {
      calls.assess++;
      return reply({
        assessment: { condition: 'concise', recommendedSlideCount: 5 },
        sourceRevision: 'revision', promptBundleVersion: 'test', coverage: [],
      });
    }

    if (path.endsWith('/generate')) {
      calls.generate.push(request.postDataJSON());
      // Stop at the provider boundary; the test asserts the actual serialized request.
      return reply({ id: 'job', state: 'failed', kind: 'slides', errorReason: 'AI_EXECUTION_UNAVAILABLE' });
    }

    calls.errors.push(`Unexpected API request: ${request.method()} ${path}`);
    return route.abort();
  });
  await page.route('**/presentation-document-ppt-fixture', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<html><body id="body"><div id="root"></div><script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      await import('/playwright/support/presentation-studio.fixture.tsx');
    </script></body></html>`,
  }));
  await page.goto('/presentation-document-ppt-fixture');
  // A cold Vite module graph can take longer than the UI assertion timeout to mount React.
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 30_000 });
  const generate = page.getByRole('button', { name: 'Generate presentation', exact: true });

  await expect(generate).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Allow web search' })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: /story plan/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit story plan' })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Use mind map as outline' })).toHaveCount(0);
  await expect(page.getByText(hint, { exact: true })).toHaveCount(0);
  await expect(page.getByText(/slides available for this request|Generating and regenerating use this allowance/)).toHaveCount(0);
  await expect(page.getByText('Mind-map branches are included as the proposed narrative', { exact: false })).toHaveCount(0);
  return { calls, generate };
}

test('PPT opens when the editor has the previous text normalization module', async ({ page }) => {
  // Reproduce the exports cached by Vite before the instruction limit added truncateCodePoints.
  await page.route('**/src/utils/normalize-text.ts', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `export {
      boundMentionText, codePointOrderKey, compareCodePoints, compareCodeUnits, compareDashboardText,
      countCodePoints, isMentionBlankText, MENTION_MATCH_MAX_CODE_POINTS, normalizeDashboardText, normalizeMentionText,
    } from '/src/utils/normalize-text.ts?current';`,
  }));

  const { calls } = await openSetup(page);
  const instructions = page.getByRole('textbox', { name: 'Additional instructions', exact: true });

  await instructions.fill('🙂'.repeat(1001));
  await expect(instructions).toHaveValue('🙂'.repeat(1000));
  expect(calls.errors).toEqual([]);
});

for (const configuration of [{ savedMap: false }, { savedMap: true }, { savedMap: true, revision: 'new-revision' }]) {
  test(`PPT uses only the document with no mind-map setting (${JSON.stringify(configuration)})`, async ({ page }) => {
    const { calls, generate } = await openSetup(page, configuration);

    await expect(page.getByRole('heading', { name: 'Number of slides' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^(4|6|8|12|Custom|Auto)$/ })).toHaveCount(0);
    await generate.click();
    await expect.poll(() => calls.generate.length).toBe(1);
    expect(calls.generate[0]).toMatchObject({ options: { allowWebSearch: false, slideCountMode: 'auto', slideCount: null } });
    expect(calls.generate[0]).not.toHaveProperty('narrative');
    expect(calls.reuse.length).toBeGreaterThan(0);
    for (const request of calls.reuse) expect(request).not.toHaveProperty('narrative');
    expect(calls.generate[0].sources).toEqual([{ pageId: 'page', expectedRevision: 'native' }]);
    expect(calls.assess).toBe(1);
    expect(calls.errors).toEqual([]);
    await page.reload();
    await expect(generate).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Use mind map as outline' })).toHaveCount(0);
    await expect(page.getByText(hint, { exact: true })).toHaveCount(0);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test('PPT settings retain choices and keyboard controls in ' + colorScheme, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    const { calls, generate } = await openSetup(page);
    const dialog = page.getByRole('dialog');
    const instructions = dialog.getByRole('textbox', { name: 'Additional instructions' });

    await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(colorScheme === 'dark'));
    const automatic = dialog.getByRole('button', { name: 'Let AI choose', exact: true });
    const imported = dialog.getByRole('button', { name: 'Import template', exact: true });

    await expect(automatic).toHaveAttribute('aria-pressed', 'true');
    const selectedFill = await automatic.evaluate((el) => getComputedStyle(el).backgroundColor);
    const plainFill = await imported.evaluate((el) => getComputedStyle(el).backgroundColor);

    expect(selectedFill).not.toBe(plainFill);
    await imported.focus();
    await page.keyboard.press('Tab');
    await expect(automatic).toBeFocused();
    await expect(automatic).toHaveCSS('outline-style', 'solid');
    await expect(instructions).toHaveAttribute('placeholder', /6 slides.*navy background/);
    await instructions.click();
    await page.keyboard.type('Focus on launch readiness');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('group', { name: 'Predefined settings' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Audience', exact: true })).toHaveText('Let AI choose');
    await dialog.getByRole('button', { name: 'Tone', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Import template' }).click();
    await expect(dialog.getByLabel('Import presentation template')).toBeAttached();
    await page.setViewportSize({ width: 390, height: 740 });
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await dialog.getByRole('button', { name: 'Let AI choose', exact: true }).first().click();
    await expect(automatic.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(instructions).toHaveValue('Focus on launch readiness');
    await instructions.press('End');
    await page.keyboard.insertText(' Long instruction'.repeat(80));
    expect(await instructions.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    const settings = dialog.getByRole('region', { name: 'Create presentation settings' });

    expect(await settings.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(generate).toBeEnabled();
    expect(calls.generate).toHaveLength(0);
  });
}

test('the setup footer follows one job through queueing, writing, saving and cancellation', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const { calls, generate } = await openSetup(page);
  const footer = page.getByRole('dialog').locator('footer');
  const progress = footer.getByRole('status');
  const instructions = page.getByRole('textbox', { name: 'Additional instructions' });
  const result = (state: string) => ({ json: { code: 0, data: { id: 'job', kind: 'slides', state } } });
  let state = 'queued';
  let submissions = 0;
  let cancellations = 0;

  let acceptJob!: () => void;
  const accepted = new Promise<void>((resolve) => { acceptJob = resolve; });

  await page.route('**/generate*', async (route) => {
    submissions++;
    await accepted;
    return route.fulfill(result(state));
  });
  await page.route('**/jobs/job', (route) => {
    if (route.request().method() === 'DELETE') {
      cancellations++;
      return route.fulfill(result('canceled'));
    }

    return route.fulfill(result(state));
  });

  await page.setViewportSize({ width: 1333, height: 955 });
  await instructions.fill('Create four slides with a red background.');
  await generate.click();
  await expect.poll(() => submissions).toBe(1);
  await expect(progress).toHaveText('Preparing your presentation…');
  await expect(generate).toBeDisabled();
  await expect(instructions).toBeDisabled();
  await expect(footer.getByText('Generating…')).toHaveCount(0);
  await expect(progress).toBeInViewport();
  acceptJob();
  await expect(progress).toHaveText('Your presentation is queued…');
  state = 'running';
  await expect(progress).toHaveText('Writing your slides…');
  await expect(instructions).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Import template' })).toBeDisabled();
  await expect(footer.getByRole('timer')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(progress).toBeInViewport();
  expect(await footer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  state = 'validating';
  await expect(progress).toHaveText('Saving your presentation…');
  expect(calls.reuse).toHaveLength(1);
  await footer.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(generate).toBeEnabled();
  await expect(instructions).toBeEditable();
  await expect(instructions).toHaveValue('Create four slides with a red background.');
  await expect(progress).toHaveCount(0);
  expect({ submissions, cancellations }).toEqual({ submissions: 1, cancellations: 1 });
  expect(calls.errors).toEqual([]);
});

test('changing instructions during analysis submits only the latest brief', async ({ page }) => {
  const { calls, generate } = await openSetup(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });

  await page.route('**/slides/assess*', async (route) => {
    await held;
    await route.fulfill({ json: { code: 0, data: {
      assessment: { condition: 'concise', recommendedSlideCount: 8 },
      sourceRevision: 'revision', promptBundleVersion: 'test', coverage: [],
    } } });
  }, { times: 1 });
  const assessing = page.waitForRequest('**/slides/assess*');

  await generate.click();
  const first = await assessing;

  try {
    await page.getByRole('textbox', { name: 'Additional instructions' }).fill('Create 6 slides with a red background');
    await expect(generate).toBeEnabled();
    expect(calls.generate).toHaveLength(0);
  } finally {
    release();
  }

  await expect.poll(() => first.failure()?.errorText).toContain('ERR_ABORTED');
  await generate.click();
  await expect.poll(() => calls.generate.length).toBe(1);
  expect(calls.generate[0]).toMatchObject({ options: { slideCountMode: 'auto', slideCount: null, instructions: 'Create 6 slides with a red background' } });
  expect(calls.assess).toBe(1);
  expect(calls.errors).toEqual([]);
});

test('a retry retains the request and a disconnected progress stream resumes the same job', async ({ page }) => {
  const { calls, generate } = await openSetup(page);
  const footer = page.getByRole('dialog').locator('footer');
  const progress = footer.getByRole('status');
  const attempts: string[] = [];
  const reads: string[] = [];
  let release!: () => void;
  const resume = new Promise<void>((resolve) => { release = resolve; });

  await page.route('**/generate*', (route) => {
    attempts.push(route.request().postData()!);
    if (attempts.length === 1) {
      return route.fulfill({ status: 429, json: { code: 1032, reason: 'AI_ACCOUNTING_BUSY', retryable: true } });
    }

    return route.fulfill({ json: { code: 0, data: { id: 'one', kind: 'slides', state: 'queued', progressStream: true } } });
  });
  await page.route('**/jobs/one/events', (route) => {
    reads.push('events');
    return route.fulfill({
      contentType: 'text/event-stream',
      body: ': keep-alive\n\ndata: {"id":"one","stage":"correcting"}\n\n',
    });
  });
  await page.route('**/jobs/one', async (route) => {
    const method = route.request().method();

    reads.push(method);
    if (method === 'GET') await resume;
    return route.fulfill({ json: { code: 0, data: { id: 'one', kind: 'slides', state: method === 'DELETE' ? 'canceled' : 'validating' } } });
  });
  await generate.click();
  await expect(progress).toHaveText('Correcting your slides…');
  await expect(generate).toBeDisabled();
  expect(attempts).toHaveLength(2);
  expect(JSON.parse(attempts[0]).requestId).toBeTruthy();
  expect(attempts[1]).toBe(attempts[0]);
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(progress).toBeInViewport();
  expect(await footer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  release();
  await expect(progress).toHaveText('Saving your presentation…');
  await footer.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(generate).toBeEnabled();
  await expect.poll(() => reads).toEqual(['events', 'GET', 'DELETE']);
  expect(calls.errors).toEqual([]);
});

async function useSlideSession(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('token', JSON.stringify({
      access_token: 'test-only', refresh_token: 'test-only', user: { id: 'actor' },
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    }));
  });
}

test('reload before the generation response recovers the accepted request without submitting twice', async ({ page }) => {
  await useSlideSession(page);
  const { calls, generate } = await openSetup(page);
  const submitted: string[] = [];
  const lookups: string[] = [];
  const reads: string[] = [];
  let release!: () => void;
  const lostReply = new Promise<void>((resolve) => { release = resolve; });

  await page.route('**/generate*', async (route) => {
    submitted.push(route.request().postDataJSON().requestId);
    await lostReply;
    await route.abort();
  });
  await page.route('**/status?*', async (route) => {
    const query = new URL(route.request().url()).searchParams;

    if (query.get('sourcePageId') === 'page') lookups.push(query.get('slideRequestId') ?? '');
    // Simulate an initial lookup that races the transaction committing the job.
    const found = lookups.length > 1 && lookups.at(-1) === submitted[0];

    await route.fulfill({ json: { code: 0, data: { ...status, slideJobId: found ? 'accepted' : null } } });
  });
  await page.route('**/jobs/accepted', async (route) => {
    reads.push(route.request().method());
    await route.fulfill({ json: { code: 0, data: { id: 'accepted', kind: 'slides', state: 'running' } } });
  });
  await generate.click();
  try {
    await expect.poll(() => submitted.length).toBe(1);
    await page.reload();
    await expect(page.locator('footer').getByRole('status')).toHaveText('Writing your slides…');
    await expect(generate).toBeDisabled();
  } finally {
    release();
  }
  expect(submitted).toHaveLength(1);
  expect(submitted[0]).toBeTruthy();
  expect(lookups).toEqual([submitted[0], submitted[0]]);
  expect([...new Set(reads)]).toEqual(['GET']);
  expect(calls.errors).toEqual([]);
});

test('close detaches the panel and reopen or reload follows the same durable slide job', async ({ page }) => {
  await page.clock.install();
  await useSlideSession(page);
  const { calls, generate } = await openSetup(page);
  let submissions = 0;
  let cancellations = 0;
  let showResult!: () => void;
  const readingStatus = new Promise<void>((resolve) => { showResult = resolve; });
  let admit!: () => void;
  const preparing = new Promise<void>((resolve) => { admit = resolve; });
  let state = 'running';
  const result = () => ({ json: { code: 0, data: {
    id: 'one', kind: 'slides', state, errorReason: state === 'failed' ? 'SLIDE_EVIDENCE_MISSING' : null,
  } } });

  await page.route('**/generate*', async (route) => {
    submissions++;
    await preparing;
    return route.fulfill(result());
  });
  await page.route('**/jobs/one', async (route) => {
    if (route.request().method() === 'DELETE') cancellations++;
    if (state === 'failed') await readingStatus;
    return route.fulfill(result());
  });
  await generate.click();
  const progress = page.locator('footer').getByRole('status');

  try {
    await expect.poll(() => submissions).toBe(1);
    await page.getByRole('button', { name: 'Close generation settings' }).click();
    await page.getByRole('button', { name: 'Reopen presentation' }).click();
    await expect(progress).toHaveText('Preparing your presentation…');
    await expect(generate).toBeDisabled();
  } finally {
    admit();
  }

  await expect(progress).toHaveText('Writing your slides…');
  await page.clock.fastForward(30_000);
  const backgroundHint = progress.getByText(/You can close this dialog and come back later/);

  await expect(backgroundHint).toBeVisible();
  await page.getByRole('button', { name: 'Close generation settings' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  state = 'validating';
  await page.getByRole('button', { name: 'Reopen presentation' }).click();
  await expect(progress).toContainText('Saving your presentation…');
  await expect(backgroundHint).toBeVisible();
  await expect(generate).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  state = 'failed';
  try {
    await page.reload();
    await expect(progress).toHaveText('Checking for a saved presentation…');
  } finally {
    showResult();
  }

  await expect(page.getByText(/An essential figure was missing/)).toBeVisible();
  await expect(generate).toBeEnabled();
  expect({ submissions, cancellations }).toEqual({ submissions: 1, cancellations: 0 });
  // An explicit retry starts by reading the source. Clear the old failure
  // immediately, even if that read takes a long time.
  let releaseSource!: () => void;
  const preparingRetry = new Promise<void>((resolve) => { releaseSource = resolve; });

  await page.route('**/sources*', async (route) => {
    await preparingRetry;
    await route.abort();
  });
  try {
    await generate.click();
    await expect(progress).toBeVisible();
    await expect(page.getByText(/An essential figure was missing/)).toHaveCount(0);
  } finally {
    releaseSource();
  }
  expect(calls.errors).toEqual([]);
});
