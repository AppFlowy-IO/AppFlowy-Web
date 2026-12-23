import { expect, test, type Locator, type Page } from '@playwright/test';

const theme = {
  id: 'paper', name: 'Paper', description: '', color: '#112233', background: '#FFFFFF',
  textColor: '#112233', font: 'Arial', bodyFont: 'Arial', footer: '', palette: [], guidelines: '',
};
const options = {
  allowWebSearch: false, design: 'auto', slideCountMode: 'auto', slideCount: null, instructions: '',
  tone: 'auto', contentDensity: 'auto', reviewOutline: false, includeProperties: false, templateReuse: 'auto',
};
const LATEST = 45;
/** Its title is as long as the server allows. */
const LONG = LATEST - 2;
const titleOf = (version: number) => {
  if (version === LONG) return 'A plan for the new café at the harbour, '.repeat(10).slice(0, 399);
  return version === LATEST ? 'Open the harbour café in May' : `Harbour café, draft ${version}`;
};
const IN_USE = { status: 409, json: { code: 1008, message: 'In use', reason: 'ARTIFACT_IN_USE', retryable: false } };

/** A page with one deck that was generated many times. Everything is answered here; no live AI or user data. */
async function openPreview(page: Page) {
  const errors: string[] = [];
  let versions = Array.from({ length: LATEST }, (_, index) => LATEST - index);

  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/presentation/**', async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const version = Number(searchParams.get('version')) || versions[0];
    const createdAt = new Date(Date.UTC(2026, 11, 23) - (LATEST - version) * 3_600_000).toISOString();
    const reply = (data: unknown) => route.fulfill({ json: { code: 0, data } });
    const slides = ['Why now', 'Who does what'].map((title, index) => ({
      id: `slide-${index}`, title: index ? title : titleOf(version), layout: 'title', message: '', points: [], sourceIds: ['paragraph'], notes: '', warnings: [],
    }));

    if (pathname.endsWith('/slides/history')) {
      const after = Number(searchParams.get('after') ?? LATEST + 1);
      const read = versions.filter((number) => number < after).slice(0, Number(searchParams.get('limit')));

      return reply({
        items: read.map((number) => ({
          id: 'deck', version: number, latest: number === versions[0], title: titleOf(number), slideCount: 2, pageIds: ['page'],
          createdAt: new Date(Date.UTC(2026, 11, 23) - (LATEST - number) * 3_600_000).toISOString(), edit: false, own: true, canDelete: true,
        })),
        nextCursor: read.at(-1) === versions.at(-1) ? null : String(read.at(-1)),
      });
    }
    if (route.request().method() === 'DELETE') {
      versions = versions.filter((number) => !pathname.endsWith(`/artifacts/deck/versions/${number}`));
      return reply({ deleted: true });
    }
    if (pathname.endsWith('/status')) return reply({
      schemaVersion: 1, promptBundleVersion: 'test', plan: 'paid', isPro: true,
      usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 },
      remainingSlides: 100, maxSlides: 30, themes: [theme], slideSchemas: [1], aiResponses: { accountingReady: true, remaining: 20 },
    });
    if (pathname.endsWith('/decks')) return reply({ items: [{ id: 'deck', version, kind: 'deck', createdAt, own: true }], nextCursor: null });
    if (pathname.endsWith('/session')) return reply({
      workspaceId: 'workspace', actorId: 'actor', revision: 1,
      payload: { artifact: { id: 'deck', version }, narrative: null, style: null, options, mapStyle: { structure: 'two-sided', branchLine: 'curved' } },
    });
    if (pathname.endsWith('/artifacts/deck')) return reply({
      id: 'deck', version, workspaceId: 'workspace', sourceRevision: 'revision', origin: 'ai', createdAt,
      content: { schemaVersion: 1, title: titleOf(version), slides }, options,
    });
    if (pathname.endsWith('/scene')) return reply({
      schemaVersion: 1, width: 1280, height: 720, title: titleOf(version), theme,
      style: { id: '00000000-0000-0000-0000-000000000000', version: 1 }, warnings: [],
      slides: slides.map(({ id, title }) => ({
        id, layout: 'title', background: 'FFFFFF', notes: '', sourceIds: [], warnings: [],
        elements: [{ id: 'title', kind: 'text', text: title, bounds: { x: 128, y: 72, width: 1024, height: 144 }, font: 'Arial', size: 48, bold: true, color: '112233' }],
      })),
    });
    if (pathname.endsWith('/feedback')) return reply({ version, rating: null });
    return reply({ items: [], nextCursor: null });
  });
  await page.route('**/history-fixture', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<html><head><meta name="viewport" content="width=device-width"></head><body id="body"><div id="root"></div><script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      await import('/playwright/support/presentation-studio.fixture.tsx');
    </script></body></html>`,
  }));
  await page.goto('/history-fixture');
  await expect(page.getByRole('heading', { name: titleOf(LATEST), level: 2 })).toBeVisible({ timeout: 30_000 });
  const list = page.getByRole('dialog', { name: 'Presentation history' });

  return {
    errors,
    list,
    button: page.getByRole('button', { name: 'History', exact: true }),
    rows: list.locator('.ps-history-row > button:first-child'),
    dots: (version: number) => list.getByRole('button', { name: `More · ${titleOf(version)} · ` }),
    question: page.getByRole('dialog', { name: 'Delete these slides?' }),
  };
}

test('the keyboard opens an earlier version, and Escape closes the list before the presentation', async ({ page }) => {
  const { errors, button, list, rows } = await openPreview(page);

  await button.focus();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(30);
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
  // The arrows for the slides stay with the presentation behind the list.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('1 / 2', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(button).not.toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');

  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(30);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: titleOf(LATEST - 2), level: 2 })).toBeVisible();
  await expect(page.getByText(/^Earlier version · /)).toBeVisible();
  await expect(list).toHaveCount(0);
  await expect(button).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('2 / 2', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Back to latest' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: titleOf(LATEST), level: 2 })).toBeVisible();
  await expect(page.getByText('1 / 2', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Reopen presentation' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the list reads on while it scrolls, and nothing leaves a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const { errors, button, list, rows } = await openPreview(page);

  await button.click();
  await expect(rows).toHaveCount(30);
  await rows.last().scrollIntoViewIfNeeded();
  await expect(rows).toHaveCount(LATEST);
  const box = (await list.boundingBox())!;

  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.y + box.height).toBeLessThanOrEqual(720);
  await rows.last().click();
  await expect(page.getByRole('heading', { name: titleOf(1), level: 2 })).toBeVisible();
  const heading = page.locator('.ps-preview-heading');

  expect(await heading.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  for (const action of await heading.getByRole('button').all()) {
    const { x, width } = (await action.boundingBox())!;

    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(360);
  }
  expect(errors).toEqual([]);
});

test('the keyboard deletes one version after the other, and Escape closes one layer at a time', async ({ page }) => {
  const { errors, button, list, rows, dots, question } = await openPreview(page);
  // A layer that opened a moment ago can miss the first Escape. A person presses it again.
  const escape = (layer: Locator) => expect(async () => {
    await page.keyboard.press('Escape');
    await expect(layer).toHaveCount(0, { timeout: 1_000 });
  }).toPass();
  const askToDelete = async () => {
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Download' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await expect(question.getByRole('button', { name: 'Cancel' })).not.toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');
  };

  await button.focus();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(30);
  await page.keyboard.press('Tab');
  await expect(dots(LATEST)).toBeFocused();
  for (const version of [LATEST, LATEST - 1]) {
    await askToDelete();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(question).toHaveCount(0);
    await expect(page.getByRole('heading', { name: titleOf(version - 1), level: 2 })).toBeVisible();
    await expect(rows.first()).toContainText('Latest');
    await expect(dots(version - 1)).toBeFocused();
  }

  await askToDelete();
  await escape(question);
  await expect(dots(LATEST - 2)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Download' })).toBeFocused();
  await escape(page.getByRole('menu'));
  await expect(dots(LATEST - 2)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(button).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Reopen presentation' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Escape does not reach the presentation while a deletion runs, or after it failed', async ({ page }) => {
  const { errors, button, list, dots, question } = await openPreview(page);
  let refuse: () => void = () => undefined;
  const refused = new Promise<void>((resolve) => { refuse = resolve; });

  await page.route('**/artifacts/deck/versions/*', async (route) => {
    await refused;
    await route.fulfill(IN_USE);
  });
  await button.click();
  await dots(LATEST).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await question.getByRole('button', { name: 'Delete' }).click();
  await expect(question).toBeFocused();
  // Nothing can close the question now, so nothing looks as if it could.
  await expect(question.getByRole('button', { name: 'Close' })).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(question).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(question).toHaveAttribute('aria-busy', 'true');
  refuse();
  await expect(question.getByRole('alert')).toContainText('New slides are being made from this version');
  await expect(question.getByRole('button', { name: 'Close' })).toBeVisible();
  await expect(question.getByRole('button', { name: 'Delete' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(list).toBeVisible();
  await expect(dots(LATEST)).toBeFocused();
  expect(errors).toEqual([]);
});

test('a double click in the menu neither answers nor closes the question that opens there', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const { errors, button, rows, dots, question } = await openPreview(page);

  await button.click();
  await expect(rows).toHaveCount(30);
  // Playwright scrolls the list for a click while the list still opens. This waits until it is open.
  await dots(LATEST).scrollIntoViewIfNeeded();
  // The second click is beside the question for the first entry, and on its button "Delete" for the last one.
  for (let version = LATEST; version > LATEST - 4; version--) {
    await dots(version).click();
    await page.getByRole('menuitem', { name: 'Delete' }).dblclick({ delay: 40 });
    await expect(question).toContainText(titleOf(version));
    await expect(question).not.toHaveAttribute('aria-busy', 'true');
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(dots(version)).toBeFocused();
  }

  expect(errors).toEqual([]);
});

test('the question about a very long title scrolls in a low window', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 400 });
  const { errors, button, dots, question } = await openPreview(page);

  await page.route('**/artifacts/deck/versions/*', (route) => route.fulfill(IN_USE));
  await button.click();
  await dots(LONG).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await question.getByRole('button', { name: 'Delete' }).click();
  await expect(question.getByRole('alert')).toBeVisible();
  const box = (await question.boundingBox())!;

  for (const name of ['Close', 'Delete', 'Cancel']) {
    const answer = question.getByRole('button', { name });

    await answer.scrollIntoViewIfNeeded();
    const { y, height } = (await answer.boundingBox())!;

    expect(y).toBeGreaterThanOrEqual(box.y);
    expect(y + height).toBeLessThanOrEqual(box.y + box.height);
  }

  expect(errors).toEqual([]);
});

test('a deletion in a narrow window leaves the list where it is', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const { errors, button, list, rows, dots, question } = await openPreview(page);
  const version = LATEST - 15;

  await button.click();
  await expect(rows).toHaveCount(30);
  await dots(version).scrollIntoViewIfNeeded();
  const top = await list.evaluate((element) => element.scrollTop);

  expect(top).toBeGreaterThan(0);
  await dots(version).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const box = (await question.boundingBox())!;

  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  await question.getByRole('button', { name: 'Delete' }).click();
  await expect(question).toHaveCount(0);
  await expect(rows).toHaveCount(29);
  await expect(dots(version)).toHaveCount(0);
  await expect(dots(version - 1)).toBeFocused();
  expect(await list.evaluate((element) => element.scrollTop)).toBe(top);
  // The version on the screen is another one, so it stays.
  await expect(page.getByRole('heading', { name: titleOf(LATEST), level: 2 })).toBeVisible();
  expect(errors).toEqual([]);
});
