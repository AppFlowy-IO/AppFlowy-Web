import { readFileSync, writeFileSync } from 'node:fs';

import { chromium, expect } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

// Keep the native platform for Slate keyboard history even under Desktop Chrome.
test.use({ launchOptions: { executablePath: chromium.executablePath() }, userAgent: async ({}, use) => use(undefined) });

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test('aligns space, controls, page and title tooltip like the desktop breadcrumb', async ({
      page,
      integrationsURL,
    }) => {
      const url = new URL('/breadcrumb-test?block-type=document_breadcrumb&space-breadcrumb', integrationsURL);

      url.searchParams.set('seed', JSON.stringify({ type: 'document_breadcrumb', data: {}, children: [{ text: '' }] }));
      await page.route('**/breadcrumb-test*', (route) =>
        route.fulfill({ contentType: 'text/html', body: fixtureHTML('image') })
      );
      await page.goto(url.href);
      const row = page.getByRole('navigation', { name: 'Breadcrumbs' });
      const current = row.getByRole('button', { name: 'AI trascript publish test' });
      const space = row.locator('.icon');
      const add = page.getByTestId('add-block');
      const drag = page.getByTestId('drag-block');

      await expect(current).toBeVisible({ timeout: 60000 });
      await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(colorScheme === 'dark'));
      await expect(space.locator('svg')).toBeVisible();
      await expect(drag).toBeAttached();
      const background = await current.evaluate((el) => getComputedStyle(el).backgroundColor);

      await current.hover();
      await expect(current).toHaveCSS('background-color', background);
      await expect(page.getByTestId('hover-controls')).toHaveCSS('opacity', '1');
      const tooltip = page.locator('[data-slot="tooltip-content"]');

      await expect(page.getByRole('tooltip')).toHaveText('AI trascript publish test');
      await expect(tooltip).toHaveCSS('height', '36px');
      const title = (await current.boundingBox())!;
      const center = title.y + title.height / 2;

      for (const [element, size] of [
        [space, 14],
        [row.locator(':scope > svg'), 12],
        [add, 20],
        [drag, 20],
      ] as const) {
        const box = (await element.boundingBox())!;

        expect([box.width, box.height]).toEqual([size, size]);
        expect(Math.abs(box.y + box.height / 2 - center)).toBeLessThan(1);
      }
      await expect
        .poll(async () => {
          const tip = (await tooltip.boundingBox())!;

          return (
            Math.abs(tip.x + tip.width / 2 - title.x - title.width / 2) < 1 &&
            Math.abs(tip.y - title.y - title.height - 4) < 1
          );
        })
        .toBe(true);
    });

    test('Tasks and Grid both show the current-page hint when Tasks opens Grid', async ({ page, integrationsURL }) => {
      const url = new URL('/breadcrumb-test?block-type=document_breadcrumb&row-breadcrumb', integrationsURL);

      if (colorScheme === 'dark') url.searchParams.set('shallow', '1');

      url.searchParams.set('seed', JSON.stringify({ type: 'document_breadcrumb', data: {}, children: [{ text: '' }] }));
      await page.route('**/breadcrumb-test*', (route) =>
        route.fulfill({ contentType: 'text/html', body: fixtureHTML('image') })
      );
      await page.goto(url.href);
      const trail = page.getByRole('navigation', { name: 'Breadcrumbs' });
      const label = trail.getByText('Review customer interviews');
      const grid = trail.getByRole('button', { name: 'Grid' });
      const hint = page.getByText('You are already on this page');
      const opened = page.getByTestId('image-opened-page');

      await expect(label).toBeVisible({ timeout: 60000 });
      await expect(trail.locator('.icon svg')).toBeVisible();
      await expect(grid).toHaveAttribute('aria-current', 'page');
      await label.hover();
      await expect(page.getByRole('tooltip')).toHaveText('Review customer interviews');
      await label.click();
      await expect(opened).toBeEmpty();
      await expect(hint).toHaveCount(0);
      await trail.getByRole('button', { name: 'Tasks' }).click();
      await expect(hint).toBeVisible();
      await expect(opened).toBeEmpty();
      await page.reload();
      await grid.click();
      await expect(hint).toBeVisible();
      await expect(opened).toBeEmpty();

      url.searchParams.delete('shallow');
      url.searchParams.set('board-first', '1');
      await page.goto(url.href);
      await trail.getByRole('button', { name: 'Tasks' }).click();
      await expect(opened).toHaveText('tasks');
      await expect(hint).toHaveCount(0);
    });

    test('a subpage preview closes when returning to its parent or opening another ancestor', async ({
      page,
      integrationsURL,
    }) => {
      const url = new URL('/breadcrumb-test?block-type=document_breadcrumb&preview-breadcrumb', integrationsURL);

      url.searchParams.set('seed', JSON.stringify({ type: 'document_breadcrumb', data: {}, children: [{ text: '' }] }));
      await page.route('**/breadcrumb-test*', (route) =>
        route.fulfill({ contentType: 'text/html', body: fixtureHTML('image') })
      );
      await page.goto(url.href);
      const preview = page.getByRole('dialog');
      const trail = preview.getByRole('navigation', { name: 'Breadcrumbs' });
      const route = page.getByTestId('breadcrumb-route');

      await expect(trail.getByText('Launch')).toBeVisible({ timeout: 60000 });
      await trail.getByText('Release notes').click();
      await expect(page.getByText('You are already on this page')).toBeVisible();
      await expect(preview).toBeVisible();
      await trail.getByText('Launch').click();
      await expect(preview).toHaveCount(0);
      await expect(route).toHaveText('launch');

      await page.reload();
      await trail.getByText('Product roadmap').click();
      await expect(preview).toHaveCount(0);
      await expect(route).toHaveText('roadmap');
    });

    test('insert, undo, navigate and reopen a responsive document breadcrumb', async ({ page, integrationsURL }) => {
      await page.route('**/breadcrumb-test*', (route) =>
        route.fulfill({ contentType: 'text/html', body: fixtureHTML('image') })
      );
      await page.goto(new URL('/breadcrumb-test?block-type=document_breadcrumb', integrationsURL).href);
      const snapshot = page.getByTestId('image-document-snapshot');
      const block = page.locator('[data-block-type="document_breadcrumb"]');
      const current = block.getByRole('button', { name: 'Release notes' });
      const more = block.getByRole('button', { name: 'More options' });

      await expect(snapshot).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
      await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(colorScheme === 'dark'));
      await page.getByTestId('editor-content').click();
      await page.keyboard.type(colorScheme === 'light' ? '/breadcrumb' : '/hierarchy');
      const option = page.getByRole('button', { name: /Breadcrumb/i });

      await expect(option).toBeVisible();
      if (colorScheme === 'light') await option.click();
      else await page.keyboard.press('Enter');
      await expect(current).toBeVisible();
      const [saved] = JSON.parse((await snapshot.textContent())!);

      expect(saved.type).toBe('document_breadcrumb');
      expect(saved.data).toEqual({});
      if (process.env.WEB_BLOCK) writeFileSync(process.env.WEB_BLOCK, JSON.stringify(saved));
      for (let i = 0; i < 2; i++) {
        await page.keyboard.press('ControlOrMeta+z');
        await expect(block).toHaveCount(0);
        await page.keyboard.press('ControlOrMeta+Shift+z');
        await expect(current).toBeVisible();
      }
      // The outline can identify a space without supplying any icon metadata.
      const spaceIcon = block.getByRole('button', { name: 'Engineering' }).locator('.icon svg');

      await expect(spaceIcon).toBeVisible();
      await expect(spaceIcon.locator('path')).toHaveCount(1);
      await expect(snapshot).toContainText('document_breadcrumb');
      await expect(snapshot).not.toContainText('Release notes');
      await expect(more).toHaveCount(0);
      await current.click();
      await expect(page.getByText('You are already on this page')).toBeVisible();
      await expect(page.getByTestId('image-opened-page')).toBeEmpty();
      await page.reload();
      await expect(current).toBeVisible({ timeout: 30000 });
      await expect(spaceIcon).toBeVisible();
      const handle = page.getByTestId('drag-block');

      await expect(handle).toBeAttached();
      const idle = await block.evaluate((el) => getComputedStyle(el).backgroundColor);

      await block.hover();
      await handle.click();
      await expect(page.getByTestId('controls-menu')).toBeVisible();
      await expect(block).not.toHaveCSS('background-color', idle);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('controls-menu')).toHaveCount(0);
      await expect(block).toHaveCSS('background-color', idle);
      await page.getByRole('checkbox', { name: 'Read only' }).check();
      await block.getByText('Launch').click();
      await expect(page.getByTestId('image-opened-page')).toHaveText('launch');
      await page.setViewportSize({ width: 420, height: 650 });
      await expect(more).toBeVisible();
      await expect(spaceIcon).toBeVisible();
      expect(await block.locator('nav').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await current.hover();
      await expect(page.getByRole('tooltip')).toHaveText('Release notes');
      await more.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('menu')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await more.click();
      await page.getByRole('menuitem', { name: 'Product roadmap' }).click();
      await expect(page.getByTestId('image-opened-page')).toHaveText('roadmap');
      await page.setViewportSize({ width: 1200, height: 800 });
      await expect(block.getByText('Quarterly planning')).toBeVisible();
    });
  });
}

test('a long row title contributes to the breadcrumb collapse threshold', async ({ page, integrationsURL }) => {
  const url = new URL('/breadcrumb-test?block-type=document_breadcrumb&row-breadcrumb&wide-row-trail', integrationsURL);

  url.searchParams.set('seed', JSON.stringify({ type: 'document_breadcrumb', data: {}, children: [{ text: '' }] }));
  await page.route('**/breadcrumb-test*', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('image') })
  );
  await page.goto(url.href);
  const trail = page.getByRole('navigation', { name: 'Breadcrumbs' });
  const label = trail.getByText('Review customer interviews');
  const more = trail.getByRole('button', { name: 'More options' });

  await expect(label).toBeVisible({ timeout: 60000 });
  await expect(trail.getByText('Team')).toBeVisible();
  await trail.evaluate((row) => { row.style.width = '390px'; });
  await expect(more).toBeVisible();
  await expect(label).toBeVisible();
  await more.click();
  await expect(page.getByRole('menuitem', { name: 'Team' })).toBeVisible();
  await page.keyboard.press('Escape');
  await trail.evaluate((row) => { row.style.removeProperty('width'); });
  await expect(trail.getByText('Team')).toBeVisible();
  await expect(more).toHaveCount(0);
});

test('opens a Flutter block and preserves text before a second insertion', async ({ page, integrationsURL }) => {
  const native = process.env.NATIVE_BLOCK
    ? JSON.parse(readFileSync(process.env.NATIVE_BLOCK, 'utf8'))
    : { type: 'document_breadcrumb', data: {} };
  const url = new URL('/breadcrumb-test?block-type=document_breadcrumb', integrationsURL);

  url.searchParams.set('seed', JSON.stringify({ ...native, children: [{ text: '' }] }));
  await page.route('**/breadcrumb-test*', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('image') })
  );
  await page.goto(url.href);
  const block = page.locator('[data-block-type="document_breadcrumb"]');

  await expect(block.getByText('Release notes')).toBeVisible({ timeout: 60000 });
  await page.locator('[data-block-type="paragraph"]').last().click();
  await page.keyboard.type('Keep me /navigation');
  await page.getByRole('button', { name: /Breadcrumb/i }).click();
  await expect(block).toHaveCount(2);
  await expect(page.locator('[data-block-type="paragraph"]').first()).toHaveText('Keep me ');
  await page.reload();
  await expect(block.getByText('Release notes')).toHaveCount(2);
});
