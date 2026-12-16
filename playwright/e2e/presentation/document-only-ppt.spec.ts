import { expect, test, type Page } from '@playwright/test';

const reference = { id: 'saved-map', version: 3 };
const options = {
  allowWebSearch: false, design: 'auto', slideCountMode: 'preset', slideCount: 8, instructions: '',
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
  await expect(page.getByRole('switch', { name: /story plan/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit story plan' })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Use mind map as outline' })).toHaveCount(0);
  await expect(page.getByText(hint, { exact: true })).toHaveCount(0);
  await expect(page.getByText(/slides available for this request|Generating and regenerating use this allowance/)).toHaveCount(0);
  await expect(page.getByText('Mind-map branches are included as the proposed narrative', { exact: false })).toHaveCount(0);
  return { calls, generate };
}

for (const configuration of [{ savedMap: false }, { savedMap: true }, { savedMap: true, revision: 'new-revision' }]) {
  test(`PPT uses only the document with no mind-map setting (${JSON.stringify(configuration)})`, async ({ page }) => {
    const { calls, generate } = await openSetup(page, configuration);

    await expect(page.getByRole('button', { name: 'Auto', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await generate.click();
    await expect.poll(() => calls.generate.length).toBe(1);
    expect(calls.generate[0]).toMatchObject({ options: { slideCountMode: 'auto', slideCount: null } });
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
    const six = dialog.getByRole('button', { name: '6', exact: true });
    const instructions = dialog.getByRole('textbox', { name: 'Additional instructions' });

    await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(colorScheme === 'dark'));
    const auto = dialog.getByRole('button', { name: 'Auto', exact: true });
    const selectedFill = await auto.evaluate((el) => getComputedStyle(el).backgroundColor);
    const plainFill = await six.evaluate((el) => getComputedStyle(el).backgroundColor);

    expect(selectedFill).not.toBe(plainFill);
    await expect(dialog.getByRole('button', { name: 'Let AI choose', exact: true })).toHaveCSS('background-color', selectedFill);
    await auto.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(six).toBeFocused();
    await expect(six).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('Space');
    await expect(six).toHaveAttribute('aria-pressed', 'true');
    await expect(six).toHaveCSS('background-color', selectedFill);
    await expect(auto).toHaveCSS('background-color', plainFill);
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
    await expect(six).toHaveAttribute('aria-pressed', 'true');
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

test('changing the count during analysis only generates the newly submitted selection', async ({ page }) => {
  const { calls, generate } = await openSetup(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });

  await page.route('**/slides/assess', async (route) => {
    await held;
    await route.fulfill({ json: { code: 0, data: {
      assessment: { condition: 'concise', recommendedSlideCount: 8 },
      sourceRevision: 'revision', promptBundleVersion: 'test', coverage: [],
    } } });
  }, { times: 1 });
  const assessing = page.waitForRequest('**/slides/assess');

  await generate.click();
  const first = await assessing;

  try {
    await page.getByRole('button', { name: '6', exact: true }).click();
    await expect(generate).toBeEnabled();
    expect(calls.generate).toHaveLength(0);
  } finally {
    release();
  }

  await expect.poll(() => first.failure()?.errorText).toContain('ERR_ABORTED');
  await generate.click();
  await expect.poll(() => calls.generate.length).toBe(1);
  expect(calls.generate[0]).toMatchObject({ options: { slideCountMode: 'preset', slideCount: 6 } });
  expect(calls.assess).toBe(1);
  expect(calls.errors).toEqual([]);
});
