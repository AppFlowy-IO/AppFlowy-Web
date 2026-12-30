import { expect, test, type Page } from '@playwright/test';

import type { ServerSlidePlan } from '../../../src/components/presentation/server-contract';

const options = {
  allowWebSearch: false, design: 'auto', slideCountMode: 'custom', slideCount: 7, instructions: '',
  tone: 'auto', contentDensity: 'auto', reviewOutline: false, includeProperties: false,
  templateReuse: 'auto',
};
const theme = {
  id: 'paper', name: 'Paper', description: '', color: '#112233', background: '#FFFFFF',
  textColor: '#112233', font: 'Arial', bodyFont: 'Arial', footer: '', palette: [], guidelines: '',
};
const originalPlan: ServerSlidePlan = {
  schemaVersion: 1, title: 'Coffee Shop Market Research',
  slides: ['Compare locations', 'Test the concept'].map((title, index) => ({
    id: `slide-${index}`, title, layout: 'title', message: 'Validate demand before signing a lease.',
    points: ['Run a morning pop-up.'], sourceIds: ['paragraph'], notes: '', warnings: [],
  })),
};
/** Empty cells of one color, so that any other color in the table is a fault. */
const plainTable = {
  id: 'table', kind: 'table', bounds: { x: 128, y: 240, width: 1024, height: 400 }, columns: ['', '', ''], rows: [['', '', '']],
  font: 'Arial', color: 'FFFFFF', accent: '112233',
  layout: {
    widths: [290, 330, 404], heights: [150, 250], padding: [10, 5],
    cells: Array(2).fill(Array(3).fill({ size: 24, bold: false, right: false, color: 'FFFFFF', fill: '112233' })),
  },
};

interface PreviewOptions {
  failFirstRead?: boolean;
  sourceWarnings?: string[];
  sourceChanged?: boolean;
  readOnly?: boolean;
}

async function openSavedDeck(page: Page, { failFirstRead, sourceWarnings = [], sourceChanged, readOnly }: PreviewOptions = {}) {
  const savedPlan = originalPlan;
  const createdAt = '2026-12-04T00:00:00Z';
  const deckOptions = options;
  let version = 1;
  const calls = { reads: 0, reuse: 0, generate: [] as Record<string, unknown>[], errors: [] as string[] };

  await page.route('**/api/ai/**', (route) => {
    calls.errors.push('Unexpected AI writer request');
    return route.abort();
  });
  const reference = () => ({ id: 'saved-deck', version });

  page.on('pageerror', (error) => calls.errors.push(error.message));
  await page.route('**/api/presentation/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const reply = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (path.endsWith('/status')) return reply({
      schemaVersion: 1, promptBundleVersion: 'test', plan: 'paid', isPro: true,
      usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 },
      remainingSlides: 100, maxSlides: 30, themes: [theme], slideSchemas: [1],
      aiResponses: { accountingReady: true, remaining: 20 },
    });
    if (path.endsWith('/styles') || path.endsWith('/slides/history')) return reply({ items: [], nextCursor: null });
    if (path.endsWith('/decks')) {
      return reply({ items: [{ ...reference(), kind: 'deck', createdAt }], nextCursor: null });
    }

    if (path.endsWith('/session')) return reply({
      workspaceId: 'workspace', actorId: 'actor', revision: version,
      payload: request.method() === 'PUT' ? request.postDataJSON().session : {
        artifact: reference(), narrative: null, style: null, options: deckOptions,
        mapStyle: { structure: 'two-sided', branchLine: 'curved' },
      },
    });
    if (path.endsWith('/artifacts/saved-deck')) return reply({
      ...reference(), workspaceId: 'workspace', sourceRevision: sourceChanged ? 'older' : 'revision', origin: 'ai',
      createdAt, content: savedPlan, options: deckOptions,
    });
    if (path.endsWith('/artifacts/saved-deck/scene')) return reply({
      schemaVersion: 1, width: 1280, height: 720, title: savedPlan.title, theme,
      style: { id: '00000000-0000-0000-0000-000000000000', version: 1 }, warnings: [], sourceWarnings,
      slides: savedPlan.slides.map((slide) => ({
        id: slide.id, layout: slide.layout, background: 'FFFFFF', notes: '', sourceIds: [], warnings: [],
        elements: [{ id: 'title', kind: 'text', text: slide.title,
          bounds: { x: 128, y: 72, width: 1024, height: 144 }, font: 'Arial', size: 48, bold: true, color: '112233' }, plainTable],
      })),
    });
    if (path.endsWith('/feedback')) {
      return reply(request.method() === 'PUT' ? request.postDataJSON() : { version, rating: null });
    }

    if (path.endsWith('/sources')) {
      calls.reads++;
      if (failFirstRead && calls.reads === 1) return route.fulfill({ json: { code: 500, message: 'Read failed' } });

      return reply({
        schemaVersion: 1, title: originalPlan.title, revision: 'revision',
        sources: [{ pageId: 'page', title: originalPlan.title, kind: 'document', revision: 'native', original: null }],
        blocks: [{ id: 'paragraph', pageId: 'page', kind: 'paragraph', text: 'Run a morning pop-up.', sourceIds: ['paragraph'], children: [], semantic: null }],
        assets: [], databaseViews: [], references: {
          paragraph: { location: { kind: 'document', pageId: 'page', blockId: 'paragraph' }, evidenceKind: 'original', numeric: null },
        }, dependencyRevisions: [], coverage: [],
      });
    }

    if (path.endsWith('/reusable')) {
      calls.reuse++;
      return reply(request.postDataJSON().options.instructions === deckOptions.instructions
        ? { id: 'original-job', state: 'succeeded', kind: 'slides', artifactId: 'saved-deck', resultVersion: version }
        : null);
    }

    if (path.endsWith('/slides/assess')) return reply({
      assessment: { condition: 'concise', recommendedSlideCount: 2 },
      sourceRevision: 'revision', promptBundleVersion: 'test', coverage: [],
    });
    if (path.endsWith('/generate')) {
      const body = request.postDataJSON();

      calls.generate.push(body);
      version++;
      // Model the durable save at the HTTP boundary; no live AI or user data.
      return reply({ id: 'job', state: 'succeeded', kind: 'slides', artifactId: 'saved-deck', resultVersion: version });
    }

    calls.errors.push(`Unexpected API request: ${request.method()} ${path}`);
    return route.abort();
  });
  await page.route('**/regenerate-fixture*', (route) => route.fulfill({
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
  await page.goto(readOnly ? '/regenerate-fixture?readOnly' : '/regenerate-fixture');
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: originalPlan.title, exact: true })).toBeVisible();
  return calls;
}

async function openRegeneration(page: Page) {
  const regenerate = page.getByRole('button', { name: 'Regenerate', exact: true });

  await expect(regenerate).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit story plan' })).toHaveCount(0);
  await regenerate.click();
  await expect(page.getByRole('heading', { name: 'Number of slides' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit story plan' })).toHaveCount(0);
  await page.getByText('More settings', { exact: true }).click();
  await expect(page.getByRole('switch', { name: /story plan/i })).toHaveCount(0);
}

test('Regenerate submits a new version even when the saved presentation matches', async ({ page }) => {
  const calls = await openSavedDeck(page);

  await page.getByRole('button', { name: 'Regenerate', exact: true }).click();
  const submit = page.getByRole('button', { name: 'Regenerate presentation', exact: true });

  await expect(submit).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Open presentation', exact: true })).toHaveCount(0);
  expect(calls.generate).toHaveLength(0);
  await submit.click();
  await expect(page.getByRole('heading', { name: originalPlan.title, exact: true })).toBeVisible();
  expect(calls.reuse).toBe(0);
  expect(calls.generate).toHaveLength(1);
  expect(calls.generate[0]).toMatchObject({
    artifact: { id: 'saved-deck', version: 1 },
    options: { instructions: options.instructions },
  });
  expect(calls.errors).toEqual([]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test('regenerate directly with a new count in ' + colorScheme, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    const calls = await openSavedDeck(page);

    await page.getByText('Sources & speaker notes', { exact: true }).click();
    await page.getByRole('button', { name: 'Open source 1' }).hover();
    await expect(page.getByRole('tooltip')).toContainText('Run a morning pop-up.');
    await page.getByText('Sources & speaker notes', { exact: true }).click();
    await openRegeneration(page);
    await expect(page.getByText(/story plan/i)).toHaveCount(0);
    await page.getByRole('textbox', { name: 'Additional instructions' }).fill('Make this a five-slide presentation');
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(calls.generate).toHaveLength(0);
    await page.getByRole('button', { name: 'Regenerate presentation' }).click();
    await expect(page.getByRole('heading', { name: originalPlan.title, exact: true })).toBeVisible();
    expect(calls.generate).toHaveLength(1);
    expect(calls.generate[0]).toMatchObject({ options: { slideCount: null, slideCountMode: 'auto', instructions: 'Make this a five-slide presentation', reviewOutline: false } });
    expect(calls.generate[0]).not.toHaveProperty('storyPlan');
    expect(calls.generate[0]).not.toHaveProperty('storyPlanSourceRevision');
    expect(calls.errors).toEqual([]);
  });
}

test('retry a source read without regenerating the saved presentation', async ({ page }) => {
  const calls = await openSavedDeck(page, { failFirstRead: true });

  await page.getByText('Sources & speaker notes', { exact: true }).click();
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('button', { name: 'Open source 1' }).hover();
  await expect(page.getByRole('tooltip')).toContainText('Run a morning pop-up.');
  expect(calls.reads).toBe(2);
  expect(calls.generate).toHaveLength(0);
  expect(calls.errors).toEqual([]);
});

test('reopening after regeneration finishes opens the new version over the older saved deck', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('token', JSON.stringify({
      access_token: 'test-only', refresh_token: 'test-only', user: { id: 'actor' },
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    }));
  });
  const calls = await openSavedDeck(page);
  const title = 'Revised location comparison';
  const methods: string[] = [];
  let finished = false;

  await page.route('**/generate*', (route) => {
    calls.generate.push(route.request().postDataJSON());
    return route.fulfill({ json: { code: 0, data: { id: 'active', state: 'running', kind: 'slides' } } });
  });
  await page.route('**/jobs/active', (route) => {
    methods.push(route.request().method());
    const data = { id: 'active', kind: 'slides', state: finished ? 'succeeded' : 'running', artifactId: 'saved-deck', resultVersion: 2 };

    return route.fulfill({ json: { code: 0, data } });
  });
  await page.route('**/artifacts/saved-deck?version=2', (route) => route.fulfill({ json: { code: 0, data: {
    id: 'saved-deck', version: 2, workspaceId: 'workspace', sourceRevision: 'revision', origin: 'ai',
    createdAt: '2026-12-04T00:01:00Z', content: { ...originalPlan, title }, options,
  } } }));
  await openRegeneration(page);
  await page.getByRole('button', { name: 'Regenerate presentation' }).click();
  await expect(page.locator('footer').getByRole('status')).toHaveText('Writing your slides…');
  // The clicked button is gone. The dialog takes the focus back a moment later, and Escape needs it.
  await page.waitForFunction(() => document.activeElement !== document.body);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  finished = true;
  await page.getByRole('button', { name: 'Reopen presentation' }).click();
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  expect(methods).toContain('GET');
  expect(methods).not.toContain('DELETE');
  expect(calls.generate).toHaveLength(1);
  expect(calls.errors).toEqual([]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test('a saved deck that cannot be read leaves the settings usable in ' + colorScheme, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme });
    const calls = await openSavedDeck(page);

    await page.route('**/artifacts/saved-deck/scene*', (route) => route.fulfill({
      status: 400, json: { code: 1008, message: 'UNSUPPORTED_RENDER_VERSION', reason: 'UNSUPPORTED_RENDER_VERSION', retryable: false },
    }));
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Reopen presentation' }).click();
    const notice = page.getByRole('status').filter({ hasText: 'We couldn’t open the latest presentation for this page.' });

    await expect(notice).toBeVisible();
    await expect(page.getByText('UNSUPPORTED_RENDER_VERSION')).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Additional instructions' })).toBeEditable();
    await page.getByRole('dialog').screenshot({ path: testInfo.outputPath('unreadable-deck.png') });
    await page.unroute('**/artifacts/saved-deck/scene*');
    await notice.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: originalPlan.title, exact: true })).toBeVisible();
    await expect(notice).toHaveCount(0);
    expect(calls.generate).toHaveLength(0);
    expect(calls.errors).toEqual([]);
  });
}

for (const width of [1440, 390]) {
  test(`a vote keeps the thumbs in place, the arrow keys on the slides and the focus on its thumb at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const calls = await openSavedDeck(page);
    const row = page.getByRole('group', { name: 'Rate this presentation', exact: true });
    const good = row.getByRole('button', { name: 'Good presentation', exact: true });
    const bad = row.getByRole('button', { name: 'Bad presentation', exact: true });
    const places = async () => [await good.boundingBox(), await bad.boundingBox()];

    await expect(good).toBeEnabled();
    const before = await places();

    await good.click();
    await expect(row.getByRole('status')).toHaveText('Thanks for your feedback');
    expect(await places()).toEqual(before);
    // The disabled button lost the focus, and the dialog takes it back a moment later.
    await page.waitForFunction(() => document.activeElement !== document.body);
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('2 / 2', { exact: true })).toBeVisible();

    await page.route('**/artifacts/saved-deck/feedback', (route) => route.fulfill({ status: 503 }));
    await bad.press('Space');
    await expect(row.getByRole('status')).toHaveText('Couldn’t save your feedback. Try again.');
    expect(await places()).toEqual(before);
    await expect(bad).toBeFocused();
    await expect(bad).not.toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');
    // The focus opens the tooltip, which must not hide the message.
    const message = (await row.getByRole('status').boundingBox())!;

    await expect.poll(async () => {
      const { y, height } = (await page.locator('[data-slot=tooltip-content]').boundingBox())!;

      return y + height;
    }).toBeLessThanOrEqual(message.y);
    await expect(good).toHaveAttribute('aria-pressed', 'true');
    expect(calls.errors).toEqual([]);
  });

  test(`a notice has the side margins of the slides at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openSavedDeck(page, { sourceWarnings: ['One picture could not be read.'] });
    const deck = (await page.locator('.ps-deck-preview').boundingBox())!;
    const slides = (await page.getByRole('navigation', { name: 'Slides' }).boundingBox())!;
    const notice = (await page.locator('.ps-notice').boundingBox())!;

    expect(notice.x).toBe(slides.x);
    expect(deck.x + deck.width - notice.x - notice.width).toBe(slides.x - deck.x);

    // The one about a finished export stands below the slides.
    const below = await page.locator('.ps-deck-preview').evaluate((preview) => {
      const copy = preview.querySelector('.ps-notice')!.cloneNode(true) as HTMLElement;

      preview.after(copy);
      return { x: copy.getBoundingClientRect().x, width: copy.getBoundingClientRect().width };
    });

    expect(below).toEqual({ x: notice.x, width: notice.width });
  });

  test(`a table shows no lines between its cells in the slide and the thumbnails at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openSavedDeck(page);
    const tables = await page.locator('.ps-scene table').all();

    expect(tables).toHaveLength(3);
    for (const table of tables) {
      const { x, y, width, height } = (await table.boundingBox())!;
      const picture = await page.screenshot({ clip: { x: x + 2, y: y + 2, width: width - 4, height: height - 4 } });
      const reds = await page.evaluate(async (png) => {
        const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
        const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;

        context.drawImage(image, 0, 0);
        return [...new Set(context.getImageData(0, 0, image.width, image.height).data.filter((_, i) => i % 4 === 0))];
      }, picture.toString('base64'));

      expect(Math.max(...reds) - Math.min(...reds)).toBeLessThan(5);
    }
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the combined source warning is dismissible without closing the preview in ${colorScheme}`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme });
    const calls = await openSavedDeck(page, {
      sourceChanged: true,
      sourceWarnings: ['Some source images are missing from the slides. Regenerate and specify which images to show.'],
    });
    const preview = page.locator('.ps-deck-preview');
    const warning = preview.getByRole('status').filter({ hasText: 'earlier version' });
    const dismiss = preview.getByRole('button', { name: 'Dismiss presentation warning' });

    await expect(warning).toContainText('omits some images');
    await expect(preview.locator('.ps-notice')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Close presentation preview' })).toBeVisible();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(dismiss).toBeInViewport();
      await expect(preview.getByRole('navigation', { name: 'Slides' })).toBeInViewport();
      expect(await warning.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
      await page.getByRole('dialog').screenshot({ animations: 'disabled', path: testInfo.outputPath(`source-warning-${width}.png`) });
    }

    await preview.getByRole('button', { name: 'Present', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(dismiss).toBeFocused();
    await expect(dismiss).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press(colorScheme === 'light' ? 'Space' : 'Enter');
    await expect(dismiss).toHaveCount(0);
    await expect(warning).toHaveCount(0);
    await expect(preview).toBeFocused();
    await expect(page.getByRole('button', { name: 'Close presentation preview' })).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('2 / 2', { exact: true })).toBeVisible();
    await expect(dismiss).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(calls.generate).toHaveLength(0);
    expect(calls.errors).toEqual([]);
  });
}

test('a reader can review and dismiss long source warnings without regeneration instructions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const details = Array.from({ length: 8 }, (_, i) => `Source ${i + 1} could only be partly read.`);
  const calls = await openSavedDeck(page, {
    readOnly: true,
    sourceChanged: true,
    sourceWarnings: ['Some source images are missing from the slides. Regenerate and specify which images to show.', ...details],
  });
  const preview = page.locator('.ps-deck-preview');
  const warning = preview.getByRole('status').filter({ hasText: 'earlier version' });

  await expect(preview.getByRole('button', { name: 'Regenerate', exact: true })).toBeDisabled();
  await expect(warning).toContainText('omits some images');
  await expect(warning).toContainText(details[7]);
  await expect(warning).not.toContainText(/regenerate/i);
  expect(await warning.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight)).toBe(true);
  await warning.hover();
  await page.mouse.wheel(0, 500);
  await expect.poll(() => warning.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await preview.getByRole('button', { name: 'Dismiss presentation warning' }).click();
  await expect(warning).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Present', exact: true })).toBeEnabled();
  expect(calls.generate).toHaveLength(0);
  expect(calls.errors).toEqual([]);
});
