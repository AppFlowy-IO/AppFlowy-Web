import { expect, test, type Page } from '@playwright/test';

import type { GenerationRequest, VersionedId } from '../../../src/components/presentation/server-contract';

interface Template extends VersionedId {
  name: string;
}

const LONG = 'A calm look for the yearly meeting of the harbour club and all of its guests, '.repeat(4).trim();
const options = {
  allowWebSearch: false, design: 'auto', slideCountMode: 'auto', slideCount: null, instructions: '', tone: 'auto',
  contentDensity: 'auto', reviewOutline: false, includeProperties: false, templateReuse: 'auto',
};
const themeOf = (name: string) => ({
  id: name, name, description: '', color: '#1F7A8C', background: '#FFFFFF', textColor: '#112233',
  font: 'Arial', bodyFont: 'Arial', footer: '', palette: [], guidelines: '',
});
const slide = { id: 'opening', title: 'Open the harbour café', layout: 'title', message: '', points: [], sourceIds: [], notes: '', warnings: [] };

/**
 * The settings of a page in a workspace with some templates, or its slides if there are any. Everything is answered here;
 * no live AI or user data.
 */
async function openPage(page: Page, { madeWith }: { madeWith?: Template } = {}) {
  let templates: Template[] = [
    { id: 'harbour', version: 2, name: 'Harbour' }, { id: 'attic', version: 4, name: 'Attic' }, { id: 'long', version: 1, name: LONG },
  ];
  let session = { revision: 1, payload: { artifact: null, narrative: null, style: null as VersionedId | null, options } };
  const errors: string[] = [];
  const deletions: string[] = [];
  const generated: GenerationRequest[] = [];
  let listed = 0;

  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/presentation/workspace/**', async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const endpoint = pathname.replace('/api/presentation/workspace/', '');
    const reply = (data: unknown) => route.fulfill({ json: { code: 0, data } });
    const refuse = (status: number, reason: string) => route.fulfill({ status, json: { code: 1008, message: reason, reason, retryable: false } });

    if (endpoint === 'status') return reply({
      schemaVersion: 1, plan: 'paid', isPro: true, promptBundleVersion: 'fixture', themes: [], slideSchemas: [1],
      remainingSlides: 30, maxSlides: 30, aiResponses: { accountingReady: true, remaining: 10 },
      usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 },
    });
    if (endpoint === 'styles') {
      listed++;
      return reply({ items: templates.map(({ id, version }) => ({ id, version, kind: 'style' })), nextCursor: null });
    }

    if (endpoint === 'session') {
      if (request.method() === 'PUT') session = { revision: session.revision + 1, payload: request.postDataJSON().session };
      return reply({ workspaceId: 'workspace', actorId: 'actor', ...session });
    }

    if (endpoint === 'decks')
      return reply({ items: madeWith ? [{ id: 'deck', version: 1, kind: 'deck', createdAt: '2026-12-20T09:00:00Z', own: true }] : [], nextCursor: null });
    if (endpoint === 'slides/history') return reply({ items: [], nextCursor: null });
    if (endpoint === 'artifacts/deck') return reply({
      id: 'deck', version: 1, workspaceId: 'workspace', sourceRevision: 'source', origin: 'ai', createdAt: '2026-12-20T09:00:00Z',
      content: { schemaVersion: 1, title: 'Harbour café', slides: [slide] }, options: { ...options, design: 'template' },
    });
    if (endpoint === 'artifacts/deck/scene') return reply({
      schemaVersion: 1, width: 1280, height: 720, title: 'Harbour café', theme: themeOf(madeWith!.name), warnings: [],
      style: { id: madeWith!.id, version: madeWith!.version },
      slides: [{ ...slide, background: 'FFFFFF', elements: [{ id: 'title', kind: 'text', text: slide.title,
        bounds: { x: 100, y: 100, width: 900, height: 100 }, font: 'Arial', size: 48, color: '1F7A8C' }] }],
    });
    if (endpoint === 'artifacts/deck/feedback') return reply({ version: 1, rating: null });
    if (endpoint === 'download') return reply({ id: 'export', kind: 'export', state: 'succeeded' });
    if (endpoint === 'exports/export/download') return route.fulfill({
      contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', body: 'slides',
    });
    if (endpoint === 'sources') return reply({
      schemaVersion: 1, revision: 'source', title: 'Product launch', references: {}, assets: [], coverage: [], databaseViews: [],
      sources: [{ pageId: 'page', title: 'Product launch', kind: 'document', revision: 'native' }],
      blocks: [{ id: 'text', pageId: 'page', kind: 'paragraph', text: 'We open in May.', sourceIds: ['text'], children: [] }],
    });
    if (endpoint === 'slides/assess') return reply({
      assessment: { condition: 'concise', recommendedSlideCount: 1 }, sourceRevision: 'source', promptBundleVersion: 'fixture', coverage: [],
    });
    if (endpoint === 'generate') {
      generated.push(request.postDataJSON());
      return refuse(400, 'INVALID_MODEL_OUTPUT');
    }

    const template = templates.find(({ id }) => endpoint === `artifacts/${id}`);

    if (!template) return refuse(404, endpoint.startsWith('artifacts/') ? 'TEMPLATE_DELETED' : 'RESOURCE_NOT_FOUND');
    const { id, version, name } = template;

    if (request.method() === 'DELETE') {
      deletions.push(`${id} ${searchParams.get('expectedVersion')}`);
      if (Number(searchParams.get('expectedVersion')) !== version) return refuse(409, 'OPERATION_CONFLICT');
      templates = templates.filter((other) => other !== template);
      return reply({ deleted: true });
    }

    return reply({ id, version, origin: 'reviewed_style', content: {
      reference: { id, version }, theme: themeOf(name), analysis: { name, description: 'Calm colors', guidelines: '' },
      templateSlides: [{ id: 'layout', title: 'Layout', text: '', textSlots: {}, elements: [] }],
    } });
  });
  await page.route('**/template-deletion-fixture', (route) => route.fulfill({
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
  await page.goto('/template-deletion-fixture');
  const list = page.getByRole('button', { name: 'Saved templates', exact: true });
  const question = page.getByRole('dialog', { name: 'Delete this template?' });
  const row = (name: string) => page.getByRole('menuitemradio', { name, exact: true });
  const trash = (name: string) => page.getByRole('menuitem', { name: `Delete ${name}`, exact: true });

  if (!madeWith) {
    const importTemplate = page.getByRole('button', { name: 'Import template', exact: true });

    await expect(importTemplate).toBeEnabled({ timeout: 30_000 });
    await importTemplate.click();
  }

  return {
    errors, deletions, generated, list, question, row, trash,
    reads: () => listed,
    session: () => session.payload,
    change: (id: string, version: number) => { templates = templates.map((item) => (item.id === id ? { ...item, version } : item)); },
    answer: (name: string) => question.getByRole('button', { name, exact: true }),
    choose: async (name: string) => {
      await list.click();
      await row(name).click();
      await expect(list).toHaveText(name);
    },
    ask: async (name: string) => {
      await list.click();
      await trash(name).click();
      await expect(question).toBeVisible();
    },
  };
}

test('a template is deleted only after the question, and its row is gone at once', async ({ page }) => {
  const { errors, deletions, reads, list, question, row, trash, answer, choose, ask } = await openPage(page);

  await choose('Harbour');
  await list.click();
  // Without a pointer above the row.
  for (const name of ['Harbour', 'Attic', LONG]) await expect(trash(name)).toBeVisible();
  await expect(page.getByRole('menuitem')).toHaveCount(3);
  await trash('Attic').click();
  await expect(question).toContainText('“Attic” will be deleted for everyone in this workspace. Slides that already use it keep their design. This can’t be undone.');
  await answer('Cancel').click();
  await expect(question).toHaveCount(0);
  await expect(list).toHaveText('Harbour');
  expect(deletions).toEqual([]);

  await ask('Attic');
  await answer('Delete').click();
  await expect(question).toHaveCount(0);
  await expect(list).toHaveText('Harbour');
  await list.click();
  await expect(row('Harbour')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('menuitemradio')).toHaveText(['Upload a new template', 'Harbour', LONG]);
  expect({ deletions, reads: reads(), errors }).toEqual({ deletions: ['attic 4'], reads: 1, errors: [] });
});

test('without the chosen template the dialog is back at the upload, and without the last one the list is gone', async ({ page }) => {
  const { errors, deletions, list, session, answer, choose, ask, question } = await openPage(page);
  const upload = page.getByLabel('Import presentation template', { exact: true });
  const generate = page.getByRole('button', { name: 'Generate presentation', exact: true });

  await choose('Harbour');
  await expect(upload).toHaveCount(0);
  await expect(generate).toBeEnabled();
  await expect.poll(() => session().style).toEqual({ id: 'harbour', version: 2 });
  await ask('Harbour');
  await answer('Delete').click();
  await expect(list).toHaveText('Upload a new template');
  await expect(upload).toHaveCount(1);
  await expect(generate).toBeDisabled();
  await expect.poll(() => session().style).toBeNull();

  for (const name of ['Attic', LONG]) {
    await expect(question).toHaveCount(0);
    await ask(name);
    await answer('Delete').click();
  }

  await expect(list).toHaveCount(0);
  await expect(upload).toBeFocused();
  expect({ deletions, errors }).toEqual({ deletions: ['harbour 2', 'attic 4', 'long 1'], errors: [] });
});

test('a deletion that failed says why, and can be tried again', async ({ page }) => {
  const { errors, deletions, list, question, answer, ask, change } = await openPage(page);

  await page.route('**/artifacts/attic?expectedVersion=*', (route) => route.fulfill({
    status: 503, json: { code: 1008, message: 'The service is busy.', reason: 'POOL_EXHAUSTED', retryable: true },
  }), { times: 1 });
  await ask('Attic');
  await answer('Delete').click();
  await expect(question.getByRole('alert')).toHaveText('The service is busy.');
  await expect(answer('Delete')).toBeFocused();
  // Somebody else changes the template before the second try.
  change('attic', 5);
  await page.keyboard.press('Enter');
  await expect(question).toHaveCount(0);
  await list.click();
  await expect(page.getByRole('menuitemradio')).toHaveText(['Upload a new template', 'Harbour', LONG]);
  expect({ deletions, errors }).toEqual({ deletions: ['attic 4', 'attic 5'], errors: [] });
});

test('the keyboard deletes a template, and Escape closes only the question', async ({ page }) => {
  const { errors, deletions, list, question, row, trash, answer } = await openPage(page);
  const askWithKeys = async () => {
    await page.keyboard.press('Enter');
    await expect(row('Upload a new template')).toBeFocused();
    for (const item of [row('Harbour'), trash('Harbour')]) {
      await page.keyboard.press('ArrowDown');
      await expect(item).toBeFocused();
    }

    await page.keyboard.press('Enter');
    await expect(answer('Cancel')).toBeFocused();
  };

  await list.focus();
  await askWithKeys();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Create presentation' })).toBeVisible();
  await expect(list).toBeFocused();
  await expect(list).toHaveText('Upload a new template');

  await askWithKeys();
  await page.keyboard.press('Tab');
  await expect(answer('Delete')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(question).toHaveCount(0);
  await expect(list).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio')).toHaveText(['Upload a new template', 'Attic', LONG]);
  expect({ deletions, errors }).toEqual({ deletions: ['harbour 2'], errors: [] });
});

test('Escape closes only the question in its first moment as well', async ({ page }) => {
  const { errors, deletions, list, question, trash } = await openPage(page);

  await list.click();
  // The menu still closes then, and the question does not count as the top layer yet.
  const pressed = page.evaluate(() => new Promise<void>((resolve) => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector('[role=dialog] [role=dialog]')) return;
      observer.disconnect();
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      resolve();
    }).observe(document.body, { childList: true, subtree: true });
  }));

  await trash('Attic').click();
  await pressed;
  await expect(question).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Create presentation' })).toBeVisible();
  await expect(list).toBeFocused();
  expect({ deletions, errors }).toEqual({ deletions: [], errors: [] });
});

test('a long name leaves its delete button and the question inside a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const { errors, deletions, list, question, row, trash, answer } = await openPage(page);
  const inside = async (item: ReturnType<typeof trash>) => {
    const { x, width } = (await item.boundingBox())!;

    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(360);
    return x;
  };

  await list.click();
  await page.getByRole('menu').evaluate((menu) => Promise.all(menu.getAnimations().map(({ finished }) => finished)));
  // At the end of its row, and at the same place in each row.
  const place = await inside(trash('Harbour'));

  expect(await inside(trash(LONG))).toBe(place);
  expect(place).toBeGreaterThan(await inside(row(LONG)));
  await trash(LONG).click();
  await expect(question).toContainText(LONG);
  for (const item of [question, answer('Cancel'), answer('Delete')]) await inside(item);
  await answer('Delete').click();
  await expect(question).toHaveCount(0);
  expect({ deletions, errors }).toEqual({ deletions: ['long 1'], errors: [] });
});

test('slides keep the design of a deleted template, and Regenerate asks for another one', async ({ page }) => {
  const { errors, generated, list, choose } = await openPage(page, { madeWith: { id: 'boat', version: 3, name: 'Paper boat' } });
  const message = page.getByText('The selected template was deleted. Choose another one, or let AI choose the design.');
  const regenerate = page.getByRole('button', { name: 'Regenerate presentation', exact: true });

  await expect(page.locator('.ps-preview-main .ps-scene')).toContainText(slide.title, { timeout: 30_000 });
  await expect(page.getByText('Paper boat · 1 slide')).toBeVisible();
  await expect(message).toHaveCount(0);
  await page.getByRole('button', { name: 'Export PPTX', exact: true }).click();
  const [file] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: 'Download PowerPoint (.pptx)', exact: true }).click(),
  ]);

  expect(file.suggestedFilename()).toBe('Harbour café.pptx');
  await page.getByRole('button', { name: 'Regenerate', exact: true }).click();
  await expect(message).toBeVisible();
  await expect(regenerate).toBeDisabled();
  await expect(list).toHaveText('Upload a new template');
  await choose('Attic');
  await expect(message).toHaveCount(0);
  await regenerate.click();
  await expect.poll(() => generated.length).toBe(1);
  expect(generated[0]).toMatchObject({ style: { id: 'attic', version: 4 }, options: { design: 'template' } });
  expect(errors).toEqual([]);
});
