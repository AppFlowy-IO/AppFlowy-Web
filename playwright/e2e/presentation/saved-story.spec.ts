import { expect, test, type Page } from '@playwright/test';

import type { ServerSlidePlan } from '../../../src/components/presentation/server-contract';

const options = {
  allowWebSearch: false, design: 'auto', slideCountMode: 'auto', instructions: '',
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

/** `held` keeps every source read unanswered until `releaseSources` is called. */
async function openSavedDeck(page: Page, { changedSource = false, held = false } = {}) {
  let savedPlan = structuredClone(originalPlan);
  let version = 1;
  let releaseSources = () => undefined as void;
  const sourcesReleased = held ? new Promise<void>((resolve) => { releaseSources = resolve; }) : Promise.resolve();
  const calls = {
    sources: 0, generate: [] as Record<string, unknown>[], errors: [] as string[],
    releaseSources: () => releaseSources(),
  };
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
    if (path.endsWith('/styles')) return reply({ items: [], nextCursor: null });
    if (path.endsWith('/decks')) return reply({ items: [{ ...reference(), kind: 'deck', createdAt: '2026-12-04T00:00:00Z' }], nextCursor: null });
    if (path.endsWith('/session')) return reply({
      workspaceId: 'workspace', actorId: 'actor', revision: version,
      payload: request.method() === 'PUT' ? request.postDataJSON().session : {
        artifact: reference(), narrative: null, style: null, options,
        mapStyle: { structure: 'two-sided', branchLine: 'curved' },
      },
    });
    if (path.endsWith('/artifacts/saved-deck')) return reply({
      ...reference(), workspaceId: 'workspace', sourceRevision: 'revision', origin: 'ai',
      createdAt: '2026-12-04T00:00:00Z', content: savedPlan, options,
    });
    if (path.endsWith('/artifacts/saved-deck/scene')) return reply({
      schemaVersion: 1, width: 1280, height: 720, title: savedPlan.title, theme,
      style: { id: '00000000-0000-0000-0000-000000000000', version: 1 }, warnings: [],
      slides: savedPlan.slides.map((slide) => ({
        id: slide.id, layout: slide.layout, background: 'FFFFFF', notes: '', sourceIds: [], warnings: [],
        elements: [{ id: 'title', kind: 'text', text: slide.title,
          bounds: { x: 128, y: 72, width: 1024, height: 144 }, font: 'Arial', size: 48, bold: true, color: '112233' }],
      })),
    });
    if (path.endsWith('/sources')) {
      calls.sources++;
      await sourcesReleased;
      return reply({
        schemaVersion: 1, revision: changedSource ? 'changed-revision' : 'revision', title: originalPlan.title,
        sources: [{ pageId: 'page', title: originalPlan.title, kind: 'document', revision: 'native', original: null }],
        blocks: [{ id: 'paragraph', pageId: 'page', kind: 'paragraph', text: 'Run a morning pop-up.', sourceIds: ['paragraph'], children: [], semantic: null }],
        assets: [], databaseViews: [], references: {}, dependencyRevisions: [], coverage: [],
      });
    }
    if (path.endsWith('/reusable')) return reply(null);
    if (path.endsWith('/slides/assess')) return reply({
      assessment: { condition: 'concise', recommendedSlideCount: 2 },
      sourceRevision: 'revision', promptBundleVersion: 'test', coverage: [],
    });
    if (path.endsWith('/generate')) {
      const body = request.postDataJSON();
      calls.generate.push(body);
      if (body.storyPlan) savedPlan = body.storyPlan;
      version++;
      // Model the durable save at the HTTP boundary; no live AI or user data.
      return reply({ id: 'job', state: 'succeeded', kind: 'slides', artifactId: 'saved-deck', resultVersion: version });
    }
    calls.errors.push(`Unexpected API request: ${request.method()} ${path}`);
    return route.abort();
  });
  await page.route('**/saved-story-fixture', (route) => route.fulfill({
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
  await page.goto('/saved-story-fixture');
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: originalPlan.title, exact: true })).toBeVisible();
  return calls;
}

for (const dark of [false, true]) {
  test(`reopened saved story can be edited, discarded, regenerated and reopened (dark=${dark})`, async ({ page }) => {
    await page.addInitScript((dark) => localStorage.setItem('dark-mode', String(dark)), dark);
    const calls = await openSavedDeck(page);
    await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(dark));
    const edit = page.getByRole('button', { name: 'Edit story plan', exact: true });
    await expect(edit).toBeEnabled();
    const checked = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/sources'));
    await edit.click();
    const title = page.getByRole('textbox', { name: 'Presentation title' });
    await expect(title).toHaveValue(originalPlan.title);
    await title.press('End');
    await title.pressSequentially(' draft');
    await expect(title).toHaveValue(`${originalPlan.title} draft`);
    // Opening the editor checks the page once, in the background. Nothing is generated by editing.
    await expect.poll(() => calls.sources).toBe(1);
    expect(calls.generate).toHaveLength(0);
    // Closing the editor ends a check that is still unanswered, so let the page take the answer in first.
    await (await checked).finished();
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await page.getByRole('button', { name: 'Back without saving' }).click();
    await expect(page.getByRole('heading', { name: originalPlan.title, exact: true })).toBeVisible();
    await expect(edit).toBeEnabled();
    await edit.click();
    await expect(title).toHaveValue(originalPlan.title);
    // The page is known to be unchanged: reopening the editor does not check it again.
    expect(calls.sources).toBe(1);
    await title.press('End');
    await title.pressSequentially(' revised');
    await page.getByRole('button', { name: 'Move slide 2 up', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Slide 1 title', exact: true })).toHaveValue('Test the concept');
    await page.getByRole('button', { name: 'Save and regenerate', exact: true }).click();
    await expect(page.getByRole('heading', { name: `${originalPlan.title} revised`, exact: true })).toBeVisible();
    // Saving reads the source again before it regenerates.
    expect(calls.sources).toBe(2);
    expect(calls.generate).toHaveLength(1);
    expect(calls.generate[0]).not.toHaveProperty('narrative');
    expect(calls.generate[0]).toMatchObject({
      artifact: { id: 'saved-deck', version: 1 }, storyPlanSourceRevision: 'revision',
      sources: [{ pageId: 'page', expectedRevision: 'native' }],
      storyPlan: { title: `${originalPlan.title} revised`, slides: [{ id: 'slide-1' }, { id: 'slide-0' }] },
    });
    await page.reload();
    await expect(edit).toBeEnabled();
    await edit.click();
    await expect(title).toHaveValue(`${originalPlan.title} revised`);
    await expect(page.getByRole('textbox', { name: 'Slide 1 title', exact: true })).toHaveValue('Test the concept');
    await expect.poll(() => calls.sources).toBe(3);
    expect(calls.generate).toHaveLength(1);
    expect(calls.errors).toEqual([]);
  });
}

const changedInStory = 'Source changed since generation. Your saved plan remains unchanged. Regenerate when ready.';
const changedInPreview = 'The page has changed since this presentation was saved. Regenerate to use its current content.';

test('reopened story reports a changed document when its editor opens and keeps what was typed', async ({ page }) => {
  const calls = await openSavedDeck(page, { changedSource: true, held: true });
  const edit = page.getByRole('button', { name: 'Edit story plan', exact: true });
  const save = page.getByRole('button', { name: 'Save and regenerate', exact: true });
  await edit.click();
  const title = page.getByRole('textbox', { name: 'Presentation title' });
  await expect(title).toHaveValue(originalPlan.title);
  // The page check started with the editor and has not answered: typing does not wait for it.
  await expect.poll(() => calls.sources).toBe(1);
  await title.press('End');
  await title.pressSequentially(' dra');
  await expect(save).toBeEnabled();
  await expect(page.getByText(changedInStory)).toHaveCount(0);
  calls.releaseSources();
  await expect(page.getByText(changedInStory)).toBeVisible();
  await expect(save).toBeDisabled();
  // The answer arrives mid-word: the field keeps its focus, caret and text.
  await expect(title).toBeFocused();
  await title.pressSequentially('ft');
  await expect(title).toHaveValue(`${originalPlan.title} draft`);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(calls.generate).toHaveLength(0);
  await page.getByRole('button', { name: 'Back without saving' }).click();
  await expect(page.getByRole('heading', { name: originalPlan.title, exact: true })).toBeVisible();
  await expect(page.getByText(changedInPreview)).toBeVisible();
  await expect(edit).toBeDisabled();
  expect(calls.sources).toBe(1);
  expect(calls.errors).toEqual([]);
});

test('reopened story saved before the page check answers keeps edits and blocks regeneration', async ({ page }) => {
  const calls = await openSavedDeck(page, { changedSource: true, held: true });
  await page.getByRole('button', { name: 'Edit story plan', exact: true }).click();
  const title = page.getByRole('textbox', { name: 'Presentation title' });
  await title.press('End');
  await title.pressSequentially(' draft');
  await page.getByRole('button', { name: 'Save and regenerate', exact: true }).click();
  // Saving starts its own read of the source while the editor's is still unanswered.
  await expect.poll(() => calls.sources).toBe(2);
  calls.releaseSources();
  await expect(page.getByRole('alert')).toContainText('The source changed. Start a new presentation from the updated page.');
  await expect(title).toHaveValue(`${originalPlan.title} draft`);
  await expect(page.getByRole('button', { name: 'Save and regenerate', exact: true })).toBeDisabled();
  expect(calls.generate).toHaveLength(0);
  await page.getByRole('button', { name: 'Back without saving' }).click();
  await expect(page.getByRole('heading', { name: originalPlan.title, exact: true })).toBeVisible();
  expect(calls.errors).toEqual([]);
});

test('a generation started after leaving the story editor is not cancelled by the editor page check', async ({ page }) => {
  const calls = await openSavedDeck(page, { held: true });
  await page.getByRole('button', { name: 'Edit story plan', exact: true }).click();
  await expect.poll(() => calls.sources).toBe(1);
  // The check is unanswered when the editor closes. It ends there.
  await page.getByRole('button', { name: 'Back without saving' }).click();
  await page.getByRole('button', { name: 'Regenerate', exact: true }).click();
  await page.getByRole('button', { name: 'Regenerate presentation', exact: true }).click();
  // Generating reads the page itself. An answer to the editor's check arriving now would change
  // the source under the settings and cancel this click without a word.
  await expect.poll(() => calls.sources).toBe(2);
  calls.releaseSources();
  await expect.poll(() => calls.generate.length).toBe(1);
  expect(calls.generate[0]).not.toHaveProperty('storyPlan');
  expect(calls.generate[0]).toMatchObject({ sources: [{ pageId: 'page', expectedRevision: 'native' }] });
  await expect(page.getByRole('heading', { name: originalPlan.title, exact: true })).toBeVisible();
  expect(calls.errors).toEqual([]);
});
