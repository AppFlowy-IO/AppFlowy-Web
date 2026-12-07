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

/**
 * `held` keeps every source read unanswered until `releaseSources` is called. `webSearch` and
 * `createdAt` describe the saved deck. `shared` opens the deck the way the Share panel does, and
 * `otherPage` makes it a deck of another page: the workspace list names it, this page's list does not.
 */
async function openSavedDeck(page: Page, {
  changedSource = false, held = false, webSearch = false, createdAt = '2026-12-04T00:00:00Z', shared = false, otherPage = false,
} = {}) {
  let savedPlan = structuredClone(originalPlan);
  let version = 1;
  let releaseSources = () => undefined as void;
  const sourcesReleased = held ? new Promise<void>((resolve) => { releaseSources = resolve; }) : Promise.resolve();
  const deckOptions = { ...options, allowWebSearch: webSearch };
  const calls = {
    sources: 0, generate: [] as Record<string, unknown>[], errors: [] as string[],
    /** Whether each source read asked for a web search. */
    webSearches: [] as boolean[],
    /** How often this page's own deck list was read. */
    pageLists: 0,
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
    if (path.endsWith('/decks')) {
      const ofThisPage = new URL(request.url()).searchParams.has('pageId');

      if (ofThisPage) calls.pageLists++;
      return reply({ items: ofThisPage && otherPage ? [] : [{ ...reference(), kind: 'deck', createdAt }], nextCursor: null });
    }
    if (path.endsWith('/session')) return reply({
      workspaceId: 'workspace', actorId: 'actor', revision: version,
      payload: request.method() === 'PUT' ? request.postDataJSON().session : {
        artifact: reference(), narrative: null, style: null, options: deckOptions,
        mapStyle: { structure: 'two-sided', branchLine: 'curved' },
      },
    });
    if (path.endsWith('/artifacts/saved-deck')) return reply({
      ...reference(), workspaceId: 'workspace', sourceRevision: otherPage ? 'another-page-revision' : 'revision', origin: 'ai',
      createdAt, content: savedPlan, options: deckOptions,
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
      const searched: boolean = request.postDataJSON().options.allowWebSearch;

      calls.sources++;
      calls.webSearches.push(searched);
      await sourcesReleased;
      return reply({
        schemaVersion: 1, title: originalPlan.title,
        // A web search adds its results to the evidence, so the same page reads as another revision.
        revision: changedSource ? 'changed-revision' : searched === webSearch ? 'revision' : 'other-evidence-revision',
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
  await page.route('**/saved-story-fixture*', (route) => route.fulfill({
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
  await page.goto(shared ? '/saved-story-fixture?shared=saved-deck' : '/saved-story-fixture');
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

test('a story is saved under the settings of its deck after the settings panel was changed', async ({ page }) => {
  const calls = await openSavedDeck(page);
  await page.getByRole('button', { name: 'Regenerate', exact: true }).click();
  const webSearch = page.getByRole('switch', { name: 'Allow web search' });
  await expect(webSearch).not.toBeChecked();
  await webSearch.click();
  await expect(webSearch).toBeChecked();
  await page.getByRole('button', { name: 'Back to presentation' }).click();
  await page.getByRole('button', { name: 'Edit story plan', exact: true }).click();
  const title = page.getByRole('textbox', { name: 'Presentation title' });
  await title.press('End');
  await title.pressSequentially(' revised');
  await page.getByRole('button', { name: 'Save and regenerate', exact: true }).click();
  // The deck was made without a web search. Read with one, its unchanged page would not match it,
  // and the save would be refused as a changed document.
  await expect(page.getByRole('heading', { name: `${originalPlan.title} revised`, exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(calls.webSearches).toEqual([false, false]);
  expect(calls.generate).toHaveLength(1);
  expect(calls.generate[0]).toMatchObject({
    artifact: { id: 'saved-deck', version: 1 }, storyPlanSourceRevision: 'revision',
    options: { allowWebSearch: false }, storyPlan: { title: `${originalPlan.title} revised` },
  });
  expect(calls.errors).toEqual([]);
});

const webResultsExpired =
  'This presentation used web search, and those results have expired, so its story plan can no longer be changed. Regenerate to make a new presentation.';
const madeFromAnotherPage = 'This presentation was made from another page. Open it from that page to change its story plan.';

test('a story plan whose web results expired says so when its editor opens, and searches nothing', async ({ page }) => {
  const calls = await openSavedDeck(page, { webSearch: true, createdAt: new Date(Date.now() - 2 * 3_600_000).toISOString() });
  const edit = page.getByRole('button', { name: 'Edit story plan', exact: true });
  // The preview says nothing: the deck can still be presented, exported and regenerated.
  await expect(page.getByText(webResultsExpired)).toHaveCount(0);
  await edit.click();
  await expect(page.getByText(webResultsExpired)).toBeVisible();
  const title = page.getByRole('textbox', { name: 'Presentation title' });
  await title.press('End');
  await title.pressSequentially(' draft');
  await expect(title).toHaveValue(`${originalPlan.title} draft`);
  await expect(page.getByRole('button', { name: 'Save and regenerate', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Back without saving' }).click();
  await expect(page.getByRole('heading', { name: originalPlan.title, exact: true })).toBeVisible();
  await expect(page.getByText(webResultsExpired)).toHaveCount(0);
  await expect(edit).toBeEnabled();
  // Reading the page for this deck would search the web again. Nothing did.
  expect(calls.sources).toBe(0);
  expect(calls.generate).toHaveLength(0);
  expect(calls.errors).toEqual([]);
});

test('a story plan made with web search is saved while its web results are current', async ({ page }) => {
  const calls = await openSavedDeck(page, { webSearch: true, createdAt: new Date(Date.now() - 5 * 60_000).toISOString() });
  await page.getByRole('button', { name: 'Edit story plan', exact: true }).click();
  await expect(page.getByText(webResultsExpired)).toHaveCount(0);
  const title = page.getByRole('textbox', { name: 'Presentation title' });
  await title.press('End');
  await title.pressSequentially(' revised');
  // Opening the editor never starts a web search: the page is read once, by the save.
  expect(calls.sources).toBe(0);
  await page.getByRole('button', { name: 'Save and regenerate', exact: true }).click();
  await expect(page.getByRole('heading', { name: `${originalPlan.title} revised`, exact: true })).toBeVisible();
  expect(calls.webSearches).toEqual([true]);
  expect(calls.generate).toHaveLength(1);
  expect(calls.generate[0]).toMatchObject({ options: { allowWebSearch: true }, storyPlan: { title: `${originalPlan.title} revised` } });
  expect(calls.errors).toEqual([]);
});

test('a deck that Share opened from another page says so instead of reporting a changed page', async ({ page }) => {
  const calls = await openSavedDeck(page, { shared: true, otherPage: true });
  const edit = page.getByRole('button', { name: 'Edit story plan', exact: true });
  const save = page.getByRole('button', { name: 'Save and regenerate', exact: true });
  await expect(edit).toBeEnabled();
  // Showing the deck asks nothing about its page.
  expect(calls.pageLists).toBe(0);
  await edit.click();
  await expect(page.getByText(madeFromAnotherPage)).toBeVisible();
  const title = page.getByRole('textbox', { name: 'Presentation title' });
  await title.press('End');
  await title.pressSequentially(' draft');
  await expect(save).toBeDisabled();
  // This page's evidence differs from the deck's, but this page did not change.
  await expect.poll(() => calls.sources).toBe(1);
  await expect(page.getByText(changedInStory)).toHaveCount(0);
  await page.getByRole('button', { name: 'Back without saving' }).click();
  await expect(page.getByRole('heading', { name: originalPlan.title, exact: true })).toBeVisible();
  await expect(page.getByText(madeFromAnotherPage)).toBeVisible();
  await expect(page.getByText(changedInPreview)).toHaveCount(0);
  await expect(edit).toBeDisabled();
  expect(calls.pageLists).toBe(1);
  expect(calls.generate).toHaveLength(0);
  expect(calls.errors).toEqual([]);
});

test('a deck that Share opened from this page saves its story', async ({ page }) => {
  const calls = await openSavedDeck(page, { shared: true });
  await page.getByRole('button', { name: 'Edit story plan', exact: true }).click();
  const title = page.getByRole('textbox', { name: 'Presentation title' });
  await title.press('End');
  await title.pressSequentially(' revised');
  await page.getByRole('button', { name: 'Save and regenerate', exact: true }).click();
  await expect(page.getByRole('heading', { name: `${originalPlan.title} revised`, exact: true })).toBeVisible();
  await expect(page.getByText(madeFromAnotherPage)).toHaveCount(0);
  expect(calls.pageLists).toBe(1);
  expect(calls.generate).toHaveLength(1);
  expect(calls.errors).toEqual([]);
});
