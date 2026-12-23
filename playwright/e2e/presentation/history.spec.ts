import { expect, test, type Page } from '@playwright/test';

const theme = {
  id: 'paper', name: 'Paper', description: '', color: '#112233', background: '#FFFFFF',
  textColor: '#112233', font: 'Arial', bodyFont: 'Arial', footer: '', palette: [], guidelines: '',
};
const options = {
  allowWebSearch: false, design: 'auto', slideCountMode: 'auto', slideCount: null, instructions: '',
  tone: 'auto', contentDensity: 'auto', reviewOutline: false, includeProperties: false, templateReuse: 'auto',
};
const LATEST = 45;
const titleOf = (version: number) => (version === LATEST ? 'Open the harbour café in May' : `Harbour café, draft ${version}`);

/** A page with one deck that was generated many times. Everything is answered here; no live AI or user data. */
async function openPreview(page: Page) {
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/presentation/**', async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const version = Number(searchParams.get('version')) || LATEST;
    const createdAt = new Date(Date.UTC(2026, 11, 23) - (LATEST - version) * 3_600_000).toISOString();
    const reply = (data: unknown) => route.fulfill({ json: { code: 0, data } });
    const slides = ['Why now', 'Who does what'].map((title, index) => ({
      id: `slide-${index}`, title: index ? title : titleOf(version), layout: 'title', message: '', points: [], sourceIds: ['paragraph'], notes: '', warnings: [],
    }));

    if (pathname.endsWith('/slides/history')) {
      const start = Number(searchParams.get('after') ?? 0);
      const end = Math.min(LATEST, start + Number(searchParams.get('limit')));

      return reply({
        items: Array.from({ length: end - start }, (_, index) => LATEST - start - index).map((number) => ({
          id: 'deck', version: number, latest: number === LATEST, title: titleOf(number), slideCount: 2, pageIds: ['page'],
          createdAt: new Date(Date.UTC(2026, 11, 23) - (LATEST - number) * 3_600_000).toISOString(), edit: false, own: true,
        })),
        nextCursor: end < LATEST ? String(end) : null,
      });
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
  return {
    errors,
    button: page.getByRole('button', { name: 'History', exact: true }),
    list: page.getByRole('dialog', { name: 'Presentation history' }),
    rows: page.getByRole('dialog', { name: 'Presentation history' }).getByRole('listitem').getByRole('button'),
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
