import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, type Page, test } from '@playwright/test';

import { createDocumentPageAndNavigate } from '../../support/page-utils';
import { livePresentationEnvironment } from '../environment';
import { signIn } from '../login';
import { pptxEntries } from '../pptx-entries';

import type { Case } from './client';
import type { VersionedId } from '../../../src/components/presentation/server-contract';

const digest = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const save = (file: string, payload: unknown) =>
  writeFile(file, JSON.stringify(payload, null, 2), { flag: 'wx', mode: 0o600 });

async function importSource(page: Page, task: Case) {
  const space = page.getByTestId('space-item').first();

  await space.getByTestId('space-name').first().hover();
  const pageId = await createDocumentPageAndNavigate(page);
  const title = page.getByTestId('page-title-input').filter({ visible: true }).first();

  await title.fill(task.title);
  await title.press('Tab');
  const editor = page.locator('#editor-' + pageId);

  await editor.click();
  await editor.evaluate((root, html) => {
    const target = document.activeElement;

    if (!target || !root.contains(target)) throw new Error('Editor did not receive focus.');
    const data = new DataTransfer();

    data.setData('text/html', html);
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, task.html);
  await expect.poll(async () => (await editor.textContent())?.includes('Presentation requirements')).toBe(true);
  await expect(editor.locator('table').first()).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(async () => (await editor.textContent())?.includes('Presentation requirements')).toBe(true);
  return pageId;
}

async function reviewedTemplate(page: Page, file: string): Promise<VersionedId> {
  await page.getByTestId('present-button').click();
  await page.getByRole('menuitem', { name: 'Generate AI ppt', exact: true }).click();
  await page.getByRole('button', { name: 'Import template', exact: true }).click();
  const picker = page.getByRole('button', { name: 'Saved templates', exact: true });

  if (await picker.isVisible()) {
    await picker.click();
    await page.getByRole('menuitemradio', { name: 'Upload a new template', exact: true }).click();
  }

  await page.getByLabel('Import presentation template', { exact: true }).setInputFiles(file);
  const approve = page.getByRole('button', { name: 'Use this template', exact: true });

  await expect(approve).toBeEnabled({ timeout: 180_000 });
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/review'));

  await approve.click();
  const payload = await (await saved).json();

  expect(payload.code).toBe(0);
  expect(payload.data.content.templateSlides.length).toBe(8);
  await page.reload({ waitUntil: 'domcontentloaded' });
  return payload.data.content.reference;
}

test('capture fresh presentation pairs on one explicitly selected release', async ({ page, request }) => {
  const root = process.env.PRESENTATION_BENCHMARK_DIR;
  const release = process.env.PRESENTATION_BENCHMARK_STAGE;
  const builds = process.env.PRESENTATION_BENCHMARK_BUILDS;

  if (!root || !path.isAbsolute(root) || !builds || !release || !['before', 'after', 'astra-appflowy'].includes(release))
    throw new Error('Specify an absolute benchmark directory, stage and the verified Web, Cloud, AI and model build IDs.');
  if (process.env.PRESENTATION_BENCHMARK_LIVE !== 'yes') throw new Error('Live execution is disabled.');

  const env = livePresentationEnvironment();
  const matrix: { tasks: Case[]; templateHash: string } = JSON.parse(await readFile(path.join(root, 'matrix.json'), 'utf8'));
  const templateFile = path.join(root, 'Consulting-Strategy-Template.pptx');

  expect(digest(await readFile(templateFile))).toBe(matrix.templateHash);
  expect(matrix.tasks.length).toBe(40);
  expect(new Set(matrix.tasks.map((task) => task.group + '/' + task.key)).size).toBe(40);
  for (const task of matrix.tasks) {
    expect(digest(task.html)).toBe(task.sourceHash);
    expect(digest(task.options.instructions)).toBe(task.instructionHash);
    expect(task.key).toMatch(/^(0[1-9]|10)$/);
    expect(task.group).toMatch(/^(auto|fixed)-(ai|template)$/);
    expect(task.options.designMode).toBe(task.group.endsWith('template') ? 'template' : 'auto');
    expect(task.options.slideCountMode).toBe(task.group.startsWith('fixed') ? 'fixed' : 'auto');
    expect(task.options.slideCount).toBe(6);
    expect(task.options.slideCountSelection).toBe(task.group.startsWith('fixed') ? 'preset' : undefined);
    expect(task.options.allowWebSearch).toBe(false);
    expect(task.options.instructionsEnabled).toBe(true);
  }

  const destination = path.join(root, release);

  await mkdir(destination, { recursive: true, mode: 0o700 });
  const pin = path.join(destination, 'builds.json');
  const identity = { builds, workspace: env.workspaceId, kit: digest(await readFile(path.join(root, 'matrix.json'))) };

  if (existsSync(pin)) expect(JSON.parse(await readFile(pin, 'utf8'))).toEqual(identity);
  else await save(pin, identity);

  await signIn(page, request);
  const templatePath = path.join(destination, 'template.json');
  let template: VersionedId | null = existsSync(templatePath) ? JSON.parse(await readFile(templatePath, 'utf8')) : null;

  for (const task of matrix.tasks) {
    if (release === 'astra-appflowy' && task.group !== 'fixed-ai') continue;
    const batch = path.join(destination, task.group);
    const folder = path.join(batch, task.key);

    if (existsSync(path.join(folder, 'result.json'))) continue;
    await mkdir(batch, { recursive: true, mode: 0o700 });
    // An interrupted run may already have produced a paid job. Preserve it and stop on retry.
    await mkdir(folder, { mode: 0o700 });
    const started = Date.now();

    try {
      await page.goto('/app/' + env.workspaceId, { waitUntil: 'domcontentloaded' });
      const pageId = await importSource(page, task);

      await save(path.join(folder, 'page.json'), { pageId, started });
      if (task.group.endsWith('template') && !template) {
        template = await reviewedTemplate(page, templateFile);
        await save(templatePath, template);
        await expect(page.locator('#editor-' + pageId)).toBeVisible();
      }

      const scope = { workspaceId: env.workspaceId, pageId };
      const modulePath = '/playwright/live-presentation/quality/client.tsx';
      const attempt = await page.evaluate(async ({ modulePath, scope, task, style }) => {
        const api: typeof import('./client') = await import(modulePath);

        return api.run(scope, task, style);
      }, { modulePath, scope, task, style: task.group.endsWith('template') ? template : null });
      await save(path.join(folder, 'jobs.json'), { events: attempt.events, code: attempt.code });
      if (!attempt.result) throw new Error('Presentation request failed. Inspect the private job history.');
      const result = attempt.result;
      const bytes = Buffer.from(result.pptx, 'base64');

      expect(pptxEntries(bytes).has('ppt/slides/slide1.xml')).toBe(true);
      await writeFile(path.join(batch, task.key + '.pptx'), bytes, { flag: 'wx', mode: 0o600 });
      for (const key of ['source', 'scene', 'plan'] as const) await save(path.join(folder, key + '.json'), result[key]);

      if (task.group.startsWith('fixed')) expect(result.scene.slides.length).toBe(6);
      for (let i = 0; i < result.scene.slides.length; i++) {
        for (const miniature of [false, true]) {
          await page.evaluate(async ({ index, miniature }) => {
            (window as unknown as { qualitySlide: (index: number, small: boolean) => void }).qualitySlide(index, miniature);
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            await document.fonts.ready;
          }, { index: i, miniature });
          const slide = page.locator('#quality-preview .ps-scene' + (miniature ? '.ps-miniature' : ':not(.ps-miniature)'));

          await expect(slide).toBeVisible();
          const images = slide.locator('img');

          await expect(images).toHaveCount(result.scene.slides[i].elements.filter((e) => e.kind === 'image').length);
          await images.evaluateAll((elements) => Promise.all(elements.map((e) => (e as HTMLImageElement).decode())));
          const name = (miniature ? 'thumbnail-' : 'slide-') + String(i + 1).padStart(3, '0') + '.png';

          await slide.screenshot({ path: path.join(folder, name) });
        }
      }

      await save(path.join(folder, 'result.json'), result.result);
    } catch (error) {
      await save(path.join(folder, 'failure.json'), { elapsedMs: Date.now() - started, stage: release, case: task.key });
      throw error;
    }
  }
});
