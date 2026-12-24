import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import type { GenerationRequest, ReviewedStyle, ServerSlidePlan } from '../../../src/components/presentation/server-contract';

const fileName = 'brand-template.pptx';
const templateId = 'uploaded-brand';
const analyze = `styles/${templateId}/analyze`;
const review = `styles/${templateId}/review`;
const theme = {
  id: 'brand', name: 'Brand template', description: '', color: '#1F7A8C', background: '#FFFFFF',
  textColor: '#112233', font: 'Arial', bodyFont: 'Arial', footer: '', palette: [], guidelines: '',
};

function template(version: number): ReviewedStyle {
  return {
    reference: { id: templateId, version }, theme,
    templateSlides: [{ id: 'brand-layout', title: 'Brand', text: '', textSlots: {}, elements: [] }],
    ...(version > 1 && { analysis: { name: 'Brand', description: 'Teal title slides', guidelines: 'Use the title layout.' } }),
  };
}

const plan: ServerSlidePlan = {
  schemaVersion: 1, title: 'Project launch',
  slides: [{ id: 'opening', title: 'Launch milestones', message: '', layout: 'title',
    templateSlideId: 'brand-layout', points: [], sourceIds: ['paragraph'], notes: '', warnings: [] }],
};

async function openTemplateSetup(page: Page, failFirstAnalysis: boolean, themes = [theme]) {
  const requests: string[] = [];
  const errors: string[] = [];
  const generated: GenerationRequest[] = [];
  const assessments: GenerationRequest[] = [];
  const approved = template(3);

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
    requests.push(endpoint);
    if (endpoint === 'template') {
      expect(request.method()).toBe('POST');
      expect(url.searchParams.get('filename')).toBe(fileName);
      expect(request.headers()['content-type']).toBe('application/vnd.openxmlformats-officedocument.presentationml.presentation');
      return reply({ style: template(1), requiresReview: true, warnings: [] });
    }

    if (endpoint === analyze) {
      expect(request.postDataJSON().expectedVersion).toBe(1);
      if (failFirstAnalysis && requests.filter((call) => call === analyze).length === 1) {
        return route.fulfill({ status: 400, json: { code: 1008, reason: 'INVALID_MODEL_OUTPUT' } });
      }

      return reply({ origin: 'template', content: template(2) });
    }

    if (endpoint === review) {
      expect(request.method()).toBe('PUT');
      expect(request.postDataJSON().expectedVersion).toBe(2);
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
      slides: [{ ...plan.slides[0], background: 'FFFFFF', elements: [{ id: 'title', kind: 'text', text: 'Launch milestones',
        bounds: { x: 100, y: 100, width: 900, height: 100 }, font: 'Arial', size: 48, color: '1F7A8C' }] }],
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
  const { requests, generated, assessments, errors } = await openTemplateSetup(page, false);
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
    const { requests, generated, approved, errors, assessments } = await openTemplateSetup(page, failFirstAnalysis);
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

test('a refused file and a refused review say why where the member is looking', async ({ page }) => {
  // A laptop, on which the settings with a template are longer than the dialog.
  await page.setViewportSize({ width: 1440, height: 800 });
  const { errors } = await openTemplateSetup(page, false);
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
  await openTemplateSetup(page, false);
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

test('reselecting Import template keeps the edited review draft', async ({ page }) => {
  const { requests, generated } = await openTemplateSetup(page, false);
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
  const { generated, assessments, errors } = await openTemplateSetup(page, false, []);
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
