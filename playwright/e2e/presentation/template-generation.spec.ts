import path from 'node:path';

import { expect, test, type Locator, type Page } from '@playwright/test';

import { templateLook } from '../../../src/components/presentation/__tests__/fixtures/template-look';

import type { GenerationRequest, ReviewedStyle, ServerSlidePlan, TemplateLook } from '../../../src/components/presentation/server-contract';

const fileName = 'brand-template.pptx';
const templateId = 'uploaded-brand';
const analyze = `styles/${templateId}/analyze`;
const review = `styles/${templateId}/review`;
const theme = {
  id: 'brand', name: 'Brand template', description: '', color: '#1F7A8C', background: '#FFFFFF',
  textColor: '#112233', font: 'Arial', bodyFont: 'Arial', footer: '', palette: [], guidelines: '',
};

function template(version: number, look?: TemplateLook): ReviewedStyle {
  return {
    reference: { id: templateId, version }, theme, ...(look && { look }),
    templateSlides: [{ id: 'brand-layout', title: 'Brand', text: '', textSlots: {}, elements: [] }],
    ...(version > 1 && { analysis: { name: 'Brand', description: 'Teal title slides', guidelines: 'Use the title layout.' } }),
  };
}

const plan: ServerSlidePlan = {
  schemaVersion: 1, title: 'Project launch',
  slides: [{ id: 'opening', title: 'Launch milestones', message: '', layout: 'title',
    templateSlideId: 'brand-layout', points: [], sourceIds: ['paragraph'], notes: '', warnings: [] }],
};

/** `pictures` are the PNG files of the template by asset. An older server has none. */
async function openTemplateSetup(page: Page, { failFirstAnalysis = false, themes = [theme], look, pictures = {} }: {
  failFirstAnalysis?: boolean; themes?: (typeof theme)[]; look?: TemplateLook; pictures?: Record<string, string>;
} = {}) {
  const requests: string[] = [];
  const errors: string[] = [];
  const generated: GenerationRequest[] = [];
  const assessments: GenerationRequest[] = [];
  const approved = template(3, look);

  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/presentation/workspace/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const endpoint = url.pathname.replace('/api/presentation/workspace/', '');
    const reply = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (endpoint === 'status') return reply({
      schemaVersion: 1, plan: 'paid', isPro: true, promptBundleVersion: 'fixture', themes, slideSchemas: [1],
      remainingSlides: 30, maxSlides: 30, aiResponses: { accountingReady: true, remaining: 10 },
      usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 },
    });
    if (['styles', 'decks', 'slides/history'].includes(endpoint)) return reply({ items: [], nextCursor: null });
    if (endpoint === 'session') return reply({
      revision: 1, payload: request.method() === 'PUT' ? request.postDataJSON().session : {
        artifact: null, style: null, narrative: null, options: { design: 'auto', slideCountMode: 'auto', allowWebSearch: false },
      },
    });
    const asset = /^(?:styles\/uploaded-brand|artifacts\/deck)\/assets\/(.+)$/.exec(endpoint)?.[1];

    if (asset) return pictures[asset]
      ? route.fulfill({ contentType: 'image/png', body: Buffer.from(pictures[asset], 'base64') })
      : route.fulfill({ status: 404, json: { code: 1068, reason: 'RESOURCE_NOT_FOUND' } });
    requests.push(endpoint);
    // Cloud makes new slides on the pages of a template only for a Web that can draw them.
    if (['reusable', 'slides/assess', 'generate'].includes(endpoint)) expect(url.searchParams.get('compositeSlides')).toBe('true');
    if (endpoint === 'template') {
      expect(request.method()).toBe('POST');
      expect(url.searchParams.get('filename')).toBe(fileName);
      expect(request.headers()['content-type']).toBe('application/vnd.openxmlformats-officedocument.presentationml.presentation');
      return reply({ style: template(1, look), requiresReview: true, warnings: [] });
    }

    if (endpoint === analyze) {
      expect(request.postDataJSON().expectedVersion).toBe(1);
      if (failFirstAnalysis && requests.filter((call) => call === analyze).length === 1) {
        return route.fulfill({ status: 400, json: { code: 1008, reason: 'INVALID_MODEL_OUTPUT' } });
      }

      return reply({ origin: 'template', content: template(2, look) });
    }

    if (endpoint === review) {
      expect(request.method()).toBe('PUT');
      expect(request.postDataJSON().expectedVersion).toBe(2);
      expect(request.postDataJSON().style.look).toEqual(look);
      return reply({ origin: 'reviewed_style', content: approved });
    }

    if (endpoint === 'sources') return reply({
      schemaVersion: 1, revision: 'source-v1', title: 'Project launch', references: {}, assets: [], coverage: [], databaseViews: [],
      sources: [{ pageId: 'page', title: 'Project launch', kind: 'document', revision: 'native' }],
      blocks: [{ id: 'paragraph', pageId: 'page', kind: 'paragraph', text: 'Launch in December.', sourceIds: ['paragraph'], children: [] }],
    });
    if (endpoint === 'reusable') return reply(null);
    if (endpoint === 'slides/assess') {
      assessments.push(request.postDataJSON());
      return reply({ assessment: { condition: 'concise', recommendedSlideCount: 1 }, sourceRevision: 'source-v1', promptBundleVersion: 'fixture', coverage: [] });
    }

    if (endpoint === 'generate') {
      generated.push(request.postDataJSON());
      return reply({ id: 'job', kind: 'slides', state: 'succeeded', artifactId: 'deck', resultVersion: 1 });
    }

    if (endpoint === 'artifacts/deck') return reply({ id: 'deck', version: 1, workspaceId: 'workspace', content: plan, sourceRevision: 'source-v1' });
    if (endpoint === 'artifacts/deck/scene') return reply({
      schemaVersion: 1, width: 1280, height: 720, title: plan.title, theme, style: approved.reference, warnings: [],
      slides: [{ ...plan.slides[0], background: look?.opening.direction.paper.slice(1) ?? 'FFFFFF', elements: [
        ...(look?.opening.art ? [{ id: 'template-page', kind: 'image', asset_id: look.opening.art.assetId, revision: look.opening.art.revision,
          attribution: '', bounds: { x: 0, y: 0, width: 1280, height: 720 } }] : []),
        { id: 'title', kind: 'text', text: 'Launch milestones',
          bounds: { x: 100, y: 100, width: 900, height: 100 }, font: 'Arial', size: 48, color: '1F7A8C' },
      ] }],
    });
    if (endpoint === 'artifacts/deck/feedback') return reply({ version: 1, rating: null });
    if (endpoint === `artifacts/${templateId}`) return reply({ origin: 'reviewed_style', content: approved });
    errors.push(endpoint);
    return route.abort();
  });
  await page.route('**/template-generation-fixture', (route) => route.fulfill({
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
  await page.goto('/template-generation-fixture');
  return { requests, generated, approved, errors, assessments };
}

test('a fresh source check reports lookup and opening separately without submitting a new job', async ({ page }) => {
  const { requests, generated, assessments, errors } = await openTemplateSetup(page);
  const progress = page.locator('footer').getByRole('status');
  let finishLookup!: () => void;
  let finishScene!: () => void;
  const lookup = new Promise<void>((resolve) => { finishLookup = resolve; });
  const scene = new Promise<void>((resolve) => { finishScene = resolve; });

  await page.route((url) => url.pathname === '/api/presentation/workspace/reusable', async (route) => {
    await lookup;
    await route.fulfill({ json: { code: 0, data: {
      id: 'saved', kind: 'slides', state: 'succeeded', artifactId: 'deck', resultVersion: 1,
    } } });
  });
  await page.route('**/artifacts/deck/scene?*', async (route) => {
    await scene;
    await route.fallback();
  });

  await page.getByRole('button', { name: 'Generate presentation', exact: true }).click();
  try {
    await expect(progress).toHaveText('Checking for a saved presentation…');
    expect(requests).toEqual(['sources']);
    finishLookup();
    await expect(progress).toHaveText('Opening your presentation…');
    await expect(page.getByRole('textbox', { name: 'Additional instructions' })).toBeDisabled();
  } finally {
    finishLookup();
    finishScene();
  }

  await expect(page.getByRole('heading', { name: plan.title, exact: true })).toBeVisible();
  expect({ generated, assessments, errors }).toEqual({ generated: [], assessments: [], errors: [] });
});

for (const failFirstAnalysis of [false, true]) {
  const scenario = failFirstAnalysis ? 'after retrying failed theme analysis' : 'on the first analysis';

  test(`uploads a PowerPoint template and generates the deck with the approved design ${scenario}`, async ({ page }) => {
    const { requests, generated, approved, errors, assessments } = await openTemplateSetup(page, { failFirstAnalysis });
    const importTemplate = page.getByRole('button', { name: 'Import template', exact: true });

    await expect(importTemplate).toBeEnabled({ timeout: 60_000 });
    await importTemplate.click();
    await page.getByLabel('Import presentation template', { exact: true }).setInputFiles(
      path.resolve('playwright/live-presentation/fixtures', fileName)
    );
    const useTemplate = page.getByRole('button', { name: 'Use this template', exact: true });
    const generate = page.getByRole('button', { name: 'Generate presentation', exact: true });

    if (failFirstAnalysis) {
      const retry = page.getByRole('button', { name: 'Retry analysis', exact: true });

      await expect(retry).toBeVisible();
      await expect(useTemplate).toBeDisabled();
      await expect(generate).toBeDisabled();
      await page.getByRole('textbox', { name: 'Additional instructions' }).fill('Use six slides');
      await expect(retry).toBeVisible();
      await retry.click();
    }

    await expect(useTemplate).toBeEnabled();
    await expect(generate).toBeDisabled();
    await useTemplate.click();
    await generate.click();
    await expect(page.getByRole('heading', { name: plan.title, exact: true })).toBeVisible();
    await expect(page.locator('.ps-preview-main .ps-scene')).toContainText('Launch milestones');
    expect(assessments.map((body) => body.style)).toEqual([approved.reference]);
    expect(generated).toHaveLength(1);
    expect(generated[0]).toMatchObject({
      style: approved.reference, options: { design: 'template' }, sources: [{ pageId: 'page', expectedRevision: 'native' }],
    });
    const expected = ['template', ...(failFirstAnalysis ? [analyze, analyze] : [analyze]), review, 'slides/assess', 'generate'];

    expect(requests.filter((endpoint) => expected.includes(endpoint))).toEqual(expected);
    expect(errors).toEqual([]);
  });
}

async function uploadForReview(page: Page) {
  const select = page.getByRole('button', { name: 'Import template', exact: true });

  await select.click();
  await page.getByLabel('Import presentation template', { exact: true }).setInputFiles(
    path.resolve('playwright/live-presentation/fixtures', fileName)
  );
  const approve = page.getByRole('button', { name: 'Use this template', exact: true });

  await expect(approve).toBeEnabled();
  return { select, approve };
}

/** The colors that a member sees there, the most used one first. */
const colorsOf = async (target: Locator) => colorsIn(target.page(), await target.screenshot());

/** The colors at the very edge of a slide, on its left side. */
async function edgeOf(slide: Locator) {
  const { x, y, height } = (await slide.boundingBox())!;

  return colorsIn(slide.page(), await slide.page().screenshot({ clip: { x: Math.round(x), y: y + 1, width: 1, height: height - 2 } }));
}

async function colorsIn(page: Page, picture: Buffer): Promise<string[]> {
  return page.evaluate(async (png) => {
    const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d') as OffscreenCanvasRenderingContext2D;
    const uses = new Map<string, number>();

    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);

    for (let at = 0; at < data.length; at += 4) {
      const color = '#' + [...data.slice(at, at + 3)].map((part) => part.toString(16).padStart(2, '0')).join('');

      uses.set(color, (uses.get(color) ?? 0) + 1);
    }

    return [...uses].sort((a, b) => b[1] - a[1]).map(([color]) => color);
  }, picture.toString('base64'));
}

// One pixel each, #7a1f3d and #e8c16a. No page of the template has these colors without its picture.
const pictures = {
  [templateLook.opening.art!.assetId]: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mOokrcFAAHtANc5LQ5NAAAAAElFTkSuQmCC',
  [templateLook.content.art!.assetId]: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mN4cTALAASoAhQmGpZrAAAAAElFTkSuQmCC',
};

// A plain slide has a hairline, so that a white one stands out from the page. A picture reaches the edge.
for (const { server, sent, cover, edge, content } of [
  { server: 'shows the pictures', sent: pictures, cover: '#7a1f3d', edge: '#7a1f3d', content: '#e8c16a' },
  { server: 'with an older server shows the plain colors', sent: {}, cover: '#12243a', edge: '#122339', content: '#fdfbf7' },
]) {
  test(`a template ${server} of its pages before new slides are made on them`, async ({ page }) => {
    const { errors } = await openTemplateSetup(page, { look: templateLook, pictures: sent });
    const { approve } = await uploadForReview(page);
    const pages = page.locator('.ps-ppt-template-review figure');

    await expect(pages).toHaveText(['Opening', 'Content', 'Closing']);
    for (const [index, color] of [cover, content, cover].entries())
      await expect.poll(async () => (await colorsOf(pages.nth(index).locator('div')))[0]).toBe(color);
    await approve.click();
    await page.getByRole('button', { name: 'Generate presentation', exact: true }).click();
    const slide = page.locator('.ps-preview-main .ps-scene');

    // The line for screen readers and the words. Nothing is said about a picture that is missing.
    await expect(slide).toHaveText('Slide 1 of 1: Launch milestonesLaunch milestones');
    await expect.poll(async () => (await colorsOf(slide))[0]).toBe(cover);
    // The words stand on the page, not behind it.
    expect(await colorsOf(slide)).toContain('#1f7a8c');
    expect(await edgeOf(slide)).toEqual([edge]);
    expect(errors).toEqual([]);
  });
}

test('tells what the import could not keep, also after a reload', async ({ page }) => {
  const loss = 'A video on slide 3 was left out.';
  const { errors } = await openTemplateSetup(page);
  const answer = (endpoint: string, data: unknown) => page.route(`**/api/presentation/workspace/${endpoint}*`,
    (route) => route.fulfill({ json: { code: 0, data } }));

  await answer('template', { style: template(1), requiresReview: true, warnings: [loss] });
  await uploadForReview(page);
  await expect(page.getByText(loss)).toBeVisible();

  await answer('styles', { items: [{ id: templateId, version: 2 }], nextCursor: null });
  await answer(`artifacts/${templateId}`, { origin: 'template', importWarnings: [loss], content: template(2) });
  await page.reload();
  await page.getByRole('button', { name: 'Import template', exact: true }).click();
  await page.getByRole('button', { name: 'Saved templates', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Brand template · Review required', exact: true }).click();
  await expect(page.getByText(loss)).toBeVisible();
  expect(errors).toEqual([]);
});

test('a refused file and a refused review say why where the member is looking', async ({ page }) => {
  // A laptop, on which the settings with a template are longer than the dialog.
  await page.setViewportSize({ width: 1440, height: 800 });
  const { errors } = await openTemplateSetup(page);
  const refuseOnce = (endpoint: string, reason: string) => page.route(`**/api/presentation/workspace/${endpoint}*`,
    (route) => route.fulfill({ status: 400, json: { code: 1008, reason } }), { times: 1 });

  await refuseOnce('template', 'PRESENTATION_FILE_INVALID');
  await page.getByRole('button', { name: 'Import template', exact: true }).click();
  await page.getByLabel('Import presentation template', { exact: true }).setInputFiles(
    path.resolve('playwright/live-presentation/fixtures', fileName)
  );
  await expect(page.getByText('We couldn’t import this template.')).toBeInViewport({ ratio: 1 });

  const { approve } = await uploadForReview(page);
  const place = () => approve.evaluate((button) => button.getBoundingClientRect().top);

  await refuseOnce(review, 'INVALID_STYLE_COLOR');
  await approve.scrollIntoViewIfNeeded();
  const before = await place();

  await approve.click();
  await expect(page.getByText('We couldn’t save this template.')).toBeInViewport({ ratio: 1 });
  expect(await place()).toBe(before);
  expect(errors).toEqual([]);
});

test('a question of the AI does not throw the member back to the top of the settings', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await openTemplateSetup(page);
  const { approve } = await uploadForReview(page);
  const question = 'What should the audience decide?';

  await approve.click();
  await expect(approve).toHaveCount(0);
  await page.route('**/api/presentation/workspace/slides/assess*', (route) => route.fulfill({ json: { code: 0, data: {
    assessment: { condition: 'ambiguous', question, recommendedSlideCount: 1 }, sourceRevision: 'source-v1', promptBundleVersion: 'fixture', coverage: [],
  } } }));
  await page.getByRole('textbox', { name: 'Additional instructions' }).scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Generate presentation', exact: true }).click();
  await expect(page.getByText(question)).toBeInViewport({ ratio: 1 });
});

test('a click on the checkbox of a template leaves the heading of the settings in sight', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await openTemplateSetup(page, { look: templateLook });
  await uploadForReview(page);
  const order = 'Follow the order of its slides when the topics are similar';

  await page.getByText(order).click();
  await expect(page.getByRole('checkbox', { name: order })).not.toBeChecked();
  await expect(page.getByRole('heading', { name: 'Create presentation' })).toBeInViewport({ ratio: 1 });
});

test('reselecting Import template keeps the edited review draft', async ({ page }) => {
  const { requests, generated } = await openTemplateSetup(page);
  const { select, approve } = await uploadForReview(page);
  const name = page.getByRole('textbox', { name: 'Template name' });

  await name.click();
  await name.press('End');
  await page.keyboard.type(' revised');
  await select.click();
  await expect(name).toHaveValue('Brand template revised', { timeout: 2000 });
  await expect(approve).toBeEnabled();
  expect(requests.filter((item) => item === analyze)).toHaveLength(1);
  expect(generated).toHaveLength(0);
});

test('Let AI choose clears an approved template even without catalog themes', async ({ page }) => {
  const { generated, assessments, errors } = await openTemplateSetup(page, { themes: [] });
  const { approve } = await uploadForReview(page);

  await approve.click();
  await expect(approve).toHaveCount(0);
  await page.getByRole('button', { name: 'Let AI choose', exact: true }).click();
  await page.getByRole('button', { name: 'Generate presentation', exact: true }).click();
  await expect.poll(() => generated.length).toBe(1);
  expect(assessments).toHaveLength(1);
  for (const body of [assessments[0], generated[0]]) {
    expect(body.options.design).toBe('auto');
    expect(body.style).toBeUndefined();
    expect(body.options.themeId).not.toBe(theme.id);
  }

  expect(errors).toEqual([]);
});
