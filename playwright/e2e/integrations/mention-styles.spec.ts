import { expect, type Locator } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

// The last fixture is a copied block from a document.
const layoutPreviews = [
  [0, 'Document', 3], [1, 'Project tracker', 6], [2, 'Project tracker', 4], [3, 'Calendar', 7],
  [5, 'Chart', 13], [6, 'List', 6], [7, 'Gallery', 6], [8, 'Feed', 6],
  [9, 'Form', 4], [10, 'Timeline', 3], [11, 'Dashboard', 2], [12, 'Source page', 3],
] as const;

async function expectCellCard(trigger: Locator, card: Locator, height: number) {
  await expect(card).toHaveCSS('width', '280px');
  await expect(card).toHaveCSS('height', height + 'px');
  // Radix rounds the portal position to a pixel. A cell baseline can land on a half-pixel.
  await expect.poll(async () => {
    const anchor = await trigger.boundingBox();
    const panel = await card.boundingBox();

    return anchor && panel && Math.round(panel.y) - Math.round(anchor.y + anchor.height);
  }).toBe(4);
}

async function expectWrappedName(long: Locator) {
  expect(await long.evaluate((el) => el.getClientRects().length)).toBeGreaterThan(1);
  await expectIconBesideName(long, 'Q4_');
}

async function expectIconBesideName(trigger: Locator, word: string) {
  const start = await trigger.evaluate((el, prefix) => {
    const icon = el.querySelector('svg')!.getBoundingClientRect();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let name = walker.nextNode();

    while (name && !name.textContent?.startsWith(prefix)) name = walker.nextNode();
    if (!name) throw new Error('Missing page name starting with ' + prefix);
    const range = document.createRange();

    range.setStart(name, 0);
    range.setEnd(name, 1);
    const first = range.getBoundingClientRect();

    return {
      iconRight: icon.right,
      iconTop: icon.top,
      iconBottom: icon.bottom,
      left: first.left,
      middle: first.top + first.height / 2,
    };
  }, word);

  expect(start.middle).toBeGreaterThan(start.iconTop);
  expect(start.middle).toBeLessThan(start.iconBottom);
  expect(start.left).toBeGreaterThanOrEqual(start.iconRight);
  expect(start.left - start.iconRight).toBeLessThanOrEqual(5);
}

async function copyCellSelection(editor: Locator) {
  await editor.press('ControlOrMeta+a');
  return editor.evaluate((element) => {
    const data = new DataTransfer();

    element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }));
    return {
      text: data.getData('text/plain'),
      fragment: decodeURIComponent(atob(data.getData('application/x-slate-fragment'))),
    };
  });
}

test.use({
  launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROME_FOR_TESTING_EXECUTABLE },
  locale: 'en-US',
  viewport: { width: 1024, height: 960 },
});

test.beforeEach(async ({ page }) => {
  // A wildcard also intercepts editor modules loaded by writable documents.
  await page.route(
    (url) => url.pathname === '/mentions',
    (route) => route.fulfill({ contentType: 'text/html', body: fixtureHTML('mention-styles') })
  );
});

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });
    test('missing page hover', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?body=document&missingPage', integrationsURL).href);
      const trigger = page.getByRole('button', { name: 'Page not found', exact: true });
      const card = page.locator('[data-reference-page-id="missing"]');

      await trigger.hover({ timeout: 45000 });
      await expect(card).toBeVisible();
      await expect(trigger).toHaveCSS('font-weight', '400');
      await expect(card).toHaveCSS('width', '280px');
      await expect(card).toHaveCSS('height', '100px');
      await expect(trigger).toHaveCSS('height', '24px');
      if (colorScheme === 'light') await expect(trigger).toHaveCSS('color', 'rgb(187, 190, 204)');
      await expect(card).toHaveCSS('padding', '12px');
      await expect(card).toHaveCSS('border-radius', '8px');
      await expect(card).toHaveCSS('border-width', '0px');
      await expect(card).toHaveCSS('box-shadow', /0px 0px 0px 1px/);
      await expect(card).toHaveCSS('gap', '8px');
      const title = card.getByText('Page not found', { exact: true });
      const description = card.getByText(/Ask the page owner for an updated link/);

      await expect(title).toHaveCSS('font-weight', '700');
      await expect(title).toHaveCSS('width', '256px');
      await expect(title).toHaveCSS('line-height', '20px');
      await expect(description).toHaveCSS('font-size', '12px');
      await expect(description).toHaveCSS('line-height', '16px');
      await expect(card.getByRole('button')).toHaveCount(0);
      await expect.poll(async () => {
        const anchor = await trigger.boundingBox();
        const message = await card.boundingBox();

        return anchor && message && [
          Math.round(message.x - anchor.x),
          Math.round(message.y - anchor.y - anchor.height),
        ];
      }).toEqual([0, 4]);
      await card.hover();
      await expect(card).toBeVisible();
      await page.mouse.move(1, 1);
      await expect(card).toHaveCount(0);
    });

    test('a standalone database uses its current view name in the label and card', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?body=document&layouts&standalone&noCover', integrationsURL).href);
      const label = page.locator('[data-mention-id="db"]');

      await expect(label).toHaveText('Current grid', { timeout: 45000 });
      await label.hover();
      await expect(page.locator('[data-slot="tooltip-content"]')).toContainText('Current grid');
    });

    test('status hints align below the reference and keep recovery actions reachable', async ({ page, integrationsURL }) => {
      test.setTimeout(90000);
      for (const [state, label, message] of [
        ['deny', 'No access', 'Check the link and try again.'],
        ['login', 'Sign in required', 'Please sign in with your AppFlowy account.'],
        ['retry', 'Couldn’t load page', 'Check your connection and reload the page.'],
        ['trash', 'Archived brief', 'Moved to Trash'],
      ] as const) {
        await page.goto(new URL('/mentions?body=document&missingPage&' + state, integrationsURL).href);
        const trigger = page.locator('button.mention-unpublished');
        const hint = page.locator('[data-reference-page-id="missing"]');

        await expect(trigger).toHaveText(label, { timeout: 45000 });
        await trigger.hover();
        await expect(hint).toContainText(message);
        await expect(hint).toHaveCSS('font-size', '14px');
        await expect(hint).toHaveCSS('line-height', '20px');
        await expect(hint).toHaveCSS('border-radius', '8px');
        await expect(hint).toHaveCSS('padding', '8px 12px');
        if (state === 'trash') {
          await expect(hint).toHaveCSS('height', '56px');
          await expect(hint.locator('time')).toHaveAttribute('datetime', '2026-12-07T12:00:00');
        } else {
          await expect(hint).toHaveCSS('width', '320px');
          // Linux and macOS fit different numbers of words in the same width.
          // Measure the text independently so clipping or extra padding still fails.
          const lines = await hint.locator('p').evaluate((paragraph) => {
            const range = document.createRange();

            range.selectNodeContents(paragraph);
            return new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size;
          });

          expect(lines).toBeGreaterThanOrEqual(state === 'retry' ? 1 : 2);
          expect(lines).toBeLessThanOrEqual(state === 'retry' ? 2 : 3);
          await expect(hint).toHaveCSS('height', `${16 + lines * 20}px`);
        }

        await expect.poll(async () => {
          const a = await trigger.boundingBox();
          const b = await hint.boundingBox();

          return a && b && [Math.round(b.x - a.x), Math.round(b.y - a.y - a.height)];
        }).toEqual([0, 4]);
        if (state === 'retry') {
          await hint.hover();
          await expect(hint.getByRole('button', { name: 'Retry' })).toBeEnabled();
          await hint.getByRole('button', { name: 'Retry' }).click();
        } else {
          await page.keyboard.press('Escape');
        }

        await expect(hint).toHaveCount(0);
      }
    });

    test('layout previews keep the caret and use the parent page for copied blocks', async ({ page, integrationsURL }) => {
      test.setTimeout(90000);
      await page.goto(new URL('/mentions?body=document&layouts', integrationsURL).href);
      const editor = page.locator('[data-slate-editor="true"]').first();
      const card = page.locator('[data-slot="tooltip-content"]');

      await expect(editor).toBeVisible({ timeout: 45000 });
      await editor.getByText('today', { exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(colorScheme === 'dark'));
      for (const [layout, name, shapes] of layoutPreviews) {
        const trigger = editor.locator(`[data-mention-id="${layout === 1 ? 'db' : 'layout-' + layout}"]`);

        if (layout === 1 || layout === 2) {
          await expect(trigger.locator('.mention-content')).toHaveText('Project tracker');
        }

        await trigger.hover();
        await expect(trigger).toHaveCSS('height', '28px');
        await expect(trigger.locator('.link-arrow-overlay')).toHaveCount(layout === 2 ? 0 : 1);
        await expect(card).toContainText(name);
        if (layout === 12) {
          await expect(trigger).toHaveText('Source page - Block content');
          await expect(card).not.toContainText('Block content');
        }

        await expect(card).toHaveCSS('width', '280px');
        await expect(card).toHaveCSS('height', layout ? '224px' : '132px');
        const breadcrumb = card.locator('[data-preview-breadcrumb]');

        await expect(breadcrumb).toHaveText(layout === 1 || layout === 2 ? 'Product / Design' : 'Product / ... / Design tasks');
        await expect(breadcrumb).toHaveCSS('height', '18px');
        await expect(breadcrumb).toHaveCSS('font-size', '12px');
        const title = breadcrumb.locator('..').locator('div').first();
        const icon = title.locator('[data-preview-icon]');
        const hasLayoutIcon = [6, 7, 8, 9, 10, 11, 12].includes(layout);

        await expect(icon).toHaveCount(hasLayoutIcon ? 1 : 0);
        if (hasLayoutIcon) {
          await expect(icon).toHaveCSS('width', '20px');
          await expect(title).toHaveCSS('column-gap', layout === 6 ? '8px' : '4px');
        }

        await expect(card.locator('[data-preview-layout]')).toHaveAttribute('data-preview-layout', String(layout === 12 ? 0 : layout));
        await expect(card.locator('img')).toHaveCount(layout ? 1 : 0);
        const artwork = card.locator('[data-preview-layout]');

        await expect(artwork).toHaveCSS('height', '52px');
        if (layout === 1 || layout === 3) {
          await expect(artwork.locator('path')).toHaveCount(shapes);
        } else {
          await expect(artwork.locator('rect')).toHaveCount(shapes);
          await expect(artwork).not.toHaveCSS('fill', 'rgba(0, 0, 0, 0)');
        }

        await expect(breadcrumb.locator('..').locator('.truncate').first()).toHaveCSS('font-weight', '700');
        if (layout === 5) {
          await expect(artwork.locator('rect').first()).toHaveAttribute('width', '12');
          await expect(artwork.locator('rect').first()).toHaveAttribute('y', '32');
          await expect(artwork.locator('rect').last()).toHaveAttribute('height', '52');
        }

        if (layout === 2) {
          await expect(card).toContainText('📌');
          await page.getByRole('button', { name: 'Rename database' }).evaluate((el: HTMLButtonElement) => el.click());
          await expect(trigger.locator('.mention-content')).toHaveText('Roadmap');
          await expect(page.getByRole('tooltip')).toHaveText('Roadmap');
          await page.getByRole('button', { name: 'Restrict database' }).evaluate((el: HTMLButtonElement) => el.click());
          await expect(trigger.locator('.mention-content')).toHaveText('Board');
          await expect(page.getByRole('tooltip')).toHaveText('Board');
          await expect(card).not.toContainText('Roadmap');
          await expect(breadcrumb).toHaveText('Product');
        }

        if (layout === 9) {
          await page.getByRole('button', { name: 'Rename', exact: true }).evaluate((el: HTMLButtonElement) => el.click());
          await expect(breadcrumb).toHaveText('Product / ... / Renamed');
          await page.getByRole('button', { name: 'Restrict parent' }).evaluate((el: HTMLButtonElement) => el.click());
          await expect(breadcrumb).toHaveText('Product');
          await expect(card).not.toContainText('Renamed');
          await page.getByRole('button', { name: 'Restore parent' }).evaluate((el: HTMLButtonElement) => el.click());
          await expect(breadcrumb).toHaveText('Product / ... / Design tasks');
        }

        await expect(editor).toBeFocused();
        if (layout === 12) {
          await page.getByRole('button', { name: 'Revoke' }).evaluate((el: HTMLButtonElement) => el.click());
          await expect(trigger).not.toContainText('Block content');
        } else {
          await page.keyboard.press('Escape');
        }

        await expect(card).toHaveCount(0);
      }
    });

    test('uncovered previews keep full height and use the uncovered artwork', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?body=document&layouts&noCover', integrationsURL).href);
      const card = page.locator('[data-slot="tooltip-content"]');

      for (const layout of [3, 7, 11]) {
        await page.locator(`[data-mention-id="layout-${layout}"]`).hover({ timeout: 45000 });
        await expect(card).toHaveCSS('height', '132px');
        await expect(card.locator('[data-preview-breadcrumb]')).toHaveCSS('height', '18px');
        const artwork = card.locator('[data-preview-layout]');

        await expect(artwork).toHaveCSS('height', '52px');
        if (layout === 3) await expect(artwork.locator('path')).toHaveCount(8);
        if (layout === 7) await expect(artwork.locator('rect')).toHaveCount(9);
        if (layout === 7) await expect(artwork.locator('rect').first()).toHaveAttribute('rx', '2');
        if (layout === 11) await expect(artwork.locator('rect').first()).toHaveAttribute('rx', '4');
        await page.keyboard.press('Escape');
        await expect(card).toHaveCount(0);
      }
    });

    test('a tab shares its live database name and cover across hover sessions', async ({ page, integrationsURL }) => {
      // Only the database container has a cover. Its initial snapshot stays
      // deliberately stale after the events to expose duplicate lookups.
      await page.goto(new URL('/mentions?body=document&layouts&noCover', integrationsURL).href);
      const label = page.locator('[data-mention-id="db"]');
      const card = page.locator('[data-slot="tooltip-content"]');
      const notify = (name: string) => page.getByRole('button', { name, exact: true })
        .evaluate((el: HTMLButtonElement) => el.click());

      await expect(label).toHaveText('Project tracker', { timeout: 45000 });
      await label.hover();
      await expect(card).toHaveCSS('height', '224px');
      await expect(card.locator('img')).toHaveCount(1);
      await expect(card.locator('[data-preview-layout] path')).toHaveCount(6);
      await card.hover({ position: { x: 25, y: 22 } });
      await expect(card).toBeVisible();
      await page.mouse.move(1, 1);
      await expect(card).toHaveCount(0);

      await notify('Rename database');
      await expect(label).toHaveText('Roadmap');
      await label.hover();
      await expect(page.getByRole('tooltip')).toHaveText('Roadmap');
      await page.mouse.move(1, 1, { steps: 10 });
      await expect(card).toHaveCount(0);

      await notify('Restrict database');
      await expect(label).toHaveText('Grid');
      await label.hover();
      await expect(page.getByRole('tooltip')).toHaveText('Grid');
      await expect(card).toHaveCSS('height', '132px');
      await expect(card.locator('img')).toHaveCount(0);
      await expect(card.locator('[data-preview-breadcrumb]')).toHaveText('Product');
      await label.click();
      await expect(page.locator('body')).toHaveAttribute('data-opened', 'layout-1');
    });

    test('a tab handles retry, revoked access, restoration and missing metadata', async ({ page, integrationsURL }) => {
      test.setTimeout(90000);
      const label = page.locator('[data-mention-id="db"]');
      const status = page.locator('[data-reference-page-id="layout-1"]');
      const notify = (name: string) => page.getByRole('button', { name, exact: true })
        .evaluate((el: HTMLButtonElement) => el.click());

      await page.goto(new URL('/mentions?body=document&layouts&retryTab', integrationsURL).href);
      await expect(label).toContainText('Couldn’t load page', { timeout: 45000 });
      await label.hover();
      await status.hover();
      await status.getByRole('button', { name: 'Retry' }).click();
      await expect(label).toHaveText('Project tracker');
      await label.hover();
      await expect(page.getByRole('tooltip')).toHaveText('Project tracker');
      await notify('Restrict tab');
      await expect(page.locator('[data-preview-layout]')).toHaveCount(0);
      await expect(label).toHaveText('No access');
      await label.click();
      await expect(status).toContainText('Check the link');
      await expect(page.locator('body')).not.toHaveAttribute('data-opened');
      await notify('Restore tab');
      await expect(label).toHaveText('Project tracker');
      await label.click();
      await expect(page.locator('body')).toHaveAttribute('data-opened', 'layout-1');

      await page.goto(new URL('/mentions?body=document&layouts&missingTab', integrationsURL).href);
      await expect(label).toHaveText('Page not found');
      await label.hover();
      await expect(status).toHaveCSS('height', '100px');
      await label.click();
      await expect(page.locator('body')).not.toHaveAttribute('data-opened');

      await page.goto(new URL('/mentions?missingTab', integrationsURL).href);
      for (const field of ['row-title-input', 'property']) {
        const tab = page.getByTestId(field).locator('[data-mention-id="tasks-db"]');

        await expect(tab).toHaveText('Page not found');
        await tab.hover();
        await expect(page.getByRole('tooltip')).toContainText('Ask the page owner');
        const card = page.locator('[data-slot="tooltip-content"]');

        await expect(card).toHaveCSS('width', '280px');
        await expect(card).toHaveCSS('height', '100px');
        await card.hover();
        await page.mouse.move(1, 1);
        await expect(card).toHaveCount(0);
      }
    });

    test('bottom-edge Retry and Open Trash stay above the trigger during pointer transfer', async ({ page, integrationsURL }) => {
      test.setTimeout(90000);
      for (const [state, action] of [['retry', 'Retry'], ['trash', 'Open Trash']]) {
        const request = state === 'trash' ? 'trash&deferTrash' : state;

        await page.goto(new URL('/mentions?body=document&missingPage&' + request, integrationsURL).href);
        const label = page.locator('button.mention-unpublished');
        const hint = page.locator('[data-reference-page-id="missing"]');

        await expect(label).toBeVisible({ timeout: 45000 });
        await label.evaluate((element) => {
          const main = element.closest('main')!;
          const shift = innerHeight - element.getBoundingClientRect().bottom - 66;

          main.style.paddingTop = parseFloat(getComputedStyle(main).paddingTop) + shift + 'px';
        });
        await label.hover();
        const clearance = async () => {
          const a = await label.boundingBox();
          const b = await hint.boundingBox();

          return a && b && Math.round(a.y - b.y - b.height);
        };

        await expect.poll(clearance).toBe(4);
        await hint.hover();
        const button = hint.getByRole('button', { name: action, exact: true });

        if (state === 'trash') {
          // Let the compact hint settle while the permission check is still pending.
          await page.evaluate(() => new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          ));
          await expect(button).toHaveCount(0);
          await expect(hint).toHaveAttribute('data-side', 'top');
          await page.evaluate(() => window.dispatchEvent(new Event('resolve-trash')));
        }

        await expect(button).toBeEnabled();
        await expect.poll(clearance).toBe(4);
        await button.click();
        if (state === 'trash') {
          await expect(page.getByTestId('current-route')).toHaveText('/app/trash');
        } else {
          await expect(hint).toHaveCount(0);
        }
      }
    });

    test('a late database lookup cannot reopen a dismissed preview', async ({ page, integrationsURL }) => {
      for (const dismissal of ['leave', 'escape']) {
        await page.goto(new URL('/mentions?body=document&layouts&defer', integrationsURL).href);
        const label = page.locator('[data-mention-id="db"]');

        await label.hover({ timeout: 45000 });
        await expect(page.locator('body')).toHaveAttribute('data-waiting', 'layout-1');
        await expect(label).toHaveAttribute('data-state', 'delayed-open');
        if (dismissal === 'leave') await page.mouse.move(1, 1);
        else await page.keyboard.press('Escape');
        await expect(label).toHaveAttribute('data-state', 'closed');
        await page.evaluate(() => window.dispatchEvent(new Event('resolve-tab')));
        await expect(page.locator('body')).toHaveAttribute('data-loaded', 'layout-1');
        await expect(label).toHaveAttribute('data-state', 'closed');
        await expect(page.locator('[data-preview-layout]')).toHaveCount(0);
      }
    });

    test('grid Text cells use the selected layout and copied blocks preview their source page', async ({
      page,
      integrationsURL,
    }) => {
      await page.goto(new URL('/mentions?grid&layouts', integrationsURL).href);
      const cell = page.locator('[data-column-id="notes"]');
      const card = page.locator('[data-slot="tooltip-content"]');

      await expect(cell.locator('[data-mention-id="layout-12"]')).toHaveText('Source page - Block content', {
        timeout: 45000,
      });
      for (const [layout, name] of layoutPreviews) {
        const id = layout === 1 ? 'db' : 'layout-' + layout;
        const trigger = cell.locator(`[data-mention-id="${id}"]`);

        await trigger.hover();
        await expect(card.getByRole('tooltip')).toHaveText(name);
        await expect(card.locator('[data-preview-layout]')).toHaveAttribute('data-preview-layout', String(layout === 12 ? 0 : layout));
        await expect(card.locator('[data-preview-breadcrumb]')).toHaveText(
          layout === 1 || layout === 2 ? 'Product / Design' : 'Product / ... / Design tasks'
        );
        await expectCellCard(trigger, card, layout === 0 ? 132 : 224);
        await page.mouse.move(1, 1);
        await expect(card).toHaveCount(0);
      }
    });

    test('grid primary and Text cells preview the page and database without entering edit mode', async ({
      page,
      integrationsURL,
    }) => {
      await page.clock.setFixedTime(new Date('2026-12-08T12:00:00'));
      await page.goto(new URL('/mentions?grid', integrationsURL).href);
      const card = page.locator('[data-slot="tooltip-content"]');
      const editor = page.getByTestId('rich-text-cell-editor');
      const row = page.locator('[data-grid-row="0"]');

      await expect(row).toHaveCount(2, { timeout: 45000 });
      await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(colorScheme === 'dark'));
      for (const field of ['title', 'notes']) {
        const cell = page.locator(`[data-column-id="${field}"]`);

        for (const [id, name, layout, destination] of [
          ['page', 'Design tasks', '0', 'page'],
          ['tasks-db', 'Project tracker', '1', 'tasks-grid'],
        ]) {
          const trigger = cell.locator(`[data-mention-id="${id}"]`);

          await expect(trigger).toHaveText(name);
          if (id === 'tasks-db') await expectIconBesideName(trigger, 'Project');
          await trigger.locator('.cell-reference-icon').hover();
          await expect(card.getByRole('tooltip')).toHaveText(name);
          await expect(card.locator('[data-preview-breadcrumb]')).toHaveText('Product / Design');
          await expect(card.locator('[data-preview-layout]')).toHaveAttribute('data-preview-layout', layout);
          await expect(card.locator('img')).toHaveCount(1);
          await expectCellCard(trigger, card, 224);
          await card.hover();
          await expect(card).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(card).toHaveCount(0);
          await expect(editor).toHaveCount(0);
          await trigger.locator('.cell-reference-icon').click();
          await expect(page.locator('body')).toHaveAttribute('data-opened', destination);
          await expect(editor).toHaveCount(0);
          // Navigation is recorded by the fixture. The grid stays mounted under the pointer.
          await page.mouse.move(1, 1);
          await expect(card).toHaveCount(0);
        }
      }
    });

    test('Escape cancels the pending grid preview until the pointer returns', async ({ page, integrationsURL }) => {
      await page.clock.install({ time: new Date('2026-12-08T12:00:00') });
      await page.goto(new URL('/mentions?grid', integrationsURL).href);
      const cell = page.locator('[data-column-id="notes"]');
      const tab = cell.locator('[data-mention-id="tasks-db"]');
      const card = page.locator('[data-slot="tooltip-content"]');

      await expect(tab).toHaveText('Project tracker', { timeout: 45000 });
      await page.clock.pauseAt(new Date('2026-12-08T12:01:00'));
      for (const [trigger, caption] of [
        [tab.locator('.cell-reference-icon'), 'Project tracker'],
        [cell.locator('[data-mention-id="missing"]'), 'Ask the page owner'],
        [cell.locator('.mention-inline').filter({ hasText: '12/08/2026' }), 'December 8, 2026'],
        [cell.locator('.mention-inline').filter({ hasText: '12/09/2026' }), 'December 9, 2026'],
        [cell.locator('[data-mention-id="andrew"]'), 'andrew@example.org'],
      ] as const) {
        await trigger.hover();
        await page.clock.runFor(120);
        await page.keyboard.press('Escape');
        await page.clock.runFor(650);
        await expect(card).toHaveCount(0);
        await page.mouse.move(1, 1);
        await trigger.hover();
        await page.clock.runFor(650);
        await expect(card).toContainText(caption);
        await page.mouse.move(1, 1);
        await page.clock.runFor(250);
        await expect(card).toHaveCount(0);
      }
    });

    test('grid Copy follows database access and preserves the rich tab reference', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?grid&permissions', integrationsURL).href);
      const cell = page.locator('[data-column-id="notes"]');
      const editor = cell.getByTestId('rich-text-cell-editor');
      const tab = editor.locator('[data-mention-id="tasks-db"]');
      const notify = (name: string) => page.getByRole('button', { name, exact: true })
        .evaluate((el: HTMLButtonElement) => el.click());

      await cell.getByText('Review', { exact: false }).first().click({ position: { x: 8, y: 8 }, timeout: 45000 });
      await expect(editor).toBeFocused();
      await expect(tab).toHaveText('Project tracker');
      const initial = await copyCellSelection(editor);

      expect(initial.text).toContain(' Launch checklist Project tracker together');
      expect(initial.fragment).toContain('"database_view_id":"tasks-grid"');
      expect(initial.fragment).toContain('"title":"Tasks"');
      await notify('Deny tab');
      await expect(tab).toHaveText('No access');
      await notify('Stale metadata');
      const denied = await copyCellSelection(editor);

      expect(denied.text).toContain(' Launch checklist No access together');
      expect(denied.text).not.toContain('Project tracker');
      expect(denied.fragment).toBe(initial.fragment);
      await notify('Fail access check');
      await expect(tab).toContainText('Couldn’t load page');
      const failed = await copyCellSelection(editor);

      expect(failed.text).toContain(' Launch checklist Couldn’t load page together');
      expect(failed.fragment).toBe(initial.fragment);
      await notify('Restore access');
      await expect(tab).toHaveText('Project tracker');
      expect((await copyCellSelection(editor)).text).toBe(initial.text);
    });

    test('grid Copy hides cached tab names during a page access check', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?grid&layouts&permissions', integrationsURL).href);
      const cell = page.locator('[data-column-id="notes"]');
      const editor = cell.getByTestId('rich-text-cell-editor');
      const board = editor.locator('[data-mention-id="layout-2"]');
      const notify = (name: string) => page.getByRole('button', { name, exact: true })
        .evaluate((el: HTMLButtonElement) => el.click());

      await cell.getByText('Review', { exact: false }).first().click({ position: { x: 8, y: 8 }, timeout: 45000 });
      await expect(board).toContainText('Project tracker');
      const initial = await copyCellSelection(editor);

      await notify('Hold access check');
      await expect(board).toHaveText('Untitled');
      const pending = await copyCellSelection(editor);

      expect(pending.text).toContain('Document Project tracker Untitled Calendar');
      expect(pending.fragment).toBe(initial.fragment);
      await notify('Fail access check');
      await expect(board).toContainText('Couldn’t load page');
      expect((await copyCellSelection(editor)).text).toContain('Document Project tracker Couldn’t load page Calendar');
      await notify('Restore access');
      await expect(board).toContainText('Project tracker');
      expect((await copyCellSelection(editor)).text).toBe(initial.text);
    });

    test('grid renders, previews, opens and copies a tab without page ID or title', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?grid&titlelessTab', integrationsURL).href);
      const cell = page.locator('[data-column-id="notes"]');
      const tab = cell.locator('[data-mention-id="tasks-db"]');
      const card = page.locator('[data-slot="tooltip-content"]');

      await expect(tab).toHaveText('Project tracker', { timeout: 45000 });
      await tab.locator('.cell-reference-icon').hover();
      await expect(card.getByRole('tooltip')).toHaveText('Project tracker');
      await expect(card.locator('[data-preview-layout]')).toHaveAttribute('data-preview-layout', '1');
      await tab.locator('.cell-reference-icon').click();
      await expect(page.locator('body')).toHaveAttribute('data-opened', 'tasks-grid');
      await cell.getByText('Review', { exact: false }).first().click({ position: { x: 8, y: 8 } });
      const editor = cell.getByTestId('rich-text-cell-editor');

      await expect(editor.locator('[data-mention-id="tasks-db"]')).toHaveText('Project tracker');
      const { text, fragment } = await copyCellSelection(editor);

      expect(text).toContain(' Project tracker together');
      expect(fragment).toContain('"database_view_id":"tasks-grid"');
      expect(fragment).not.toContain('"title":"Project tracker"');
    });

    test('grid Copy follows container renames for both database and page mentions', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?grid&layouts', integrationsURL).href);
      const cell = page.locator('[data-column-id="notes"]');
      const editor = cell.getByTestId('rich-text-cell-editor');

      await cell.getByText('Review', { exact: false }).first().click({ position: { x: 8, y: 8 }, timeout: 45000 });
      await expect(editor.locator('[data-mention-id="db"]')).toHaveText('Project tracker');
      await page.getByRole('button', { name: 'Rename database' }).evaluate((el: HTMLButtonElement) => el.click());
      await expect(editor.locator('[data-mention-id="db"], [data-mention-id="layout-2"]')).toHaveText(['Roadmap', '📌Roadmap']);
      const { text, fragment } = await copyCellSelection(editor);

      expect(text).toContain('Document Roadmap Roadmap Calendar');
      expect(fragment).toContain('"database_view_id":"layout-1"');
      expect(fragment).toContain('"page_id":"layout-2"');
    });

    test('read-only grid cells show uncovered and unavailable cards and dismiss on pointer exit', async ({
      page,
      integrationsURL,
    }) => {
      await page.clock.setFixedTime(new Date('2026-12-08T12:00:00'));
      await page.goto(new URL('/mentions?grid&readonly&noCover', integrationsURL).href);
      const card = page.locator('[data-slot="tooltip-content"]');

      for (const field of ['title', 'notes']) {
        const cell = page.locator(`[data-column-id="${field}"]`);
        const tab = cell.locator('[data-mention-id="tasks-db"]');
        const missing = cell.locator('[data-mention-id="missing"]');

        await expect(tab).toHaveText('Project tracker', { timeout: 45000 });
        await tab.locator('.cell-reference-icon').hover();
        await expect(card.locator('[data-preview-layout="1"]')).toBeVisible();
        await expect(card.locator('img')).toHaveCount(0);
        await expectCellCard(tab, card, 132);
        await page.mouse.move(1, 1);
        await expect(card).toHaveCount(0);

        await missing.hover();
        await expectCellCard(missing, card, 100);
        await expect(card).toContainText('Ask the page owner for an updated link');
        await expect(card.getByRole('button')).toHaveCount(0);
        await missing.click();
        await page.mouse.move(1, 1);
        await expect(card).toHaveCount(0);
        await cell.locator('[data-mention-id="trash"]').hover();
        await expect(card).toContainText('12/7/2026');
        await page.mouse.move(1, 1);
        await expect(card).toHaveCount(0);
        await expect(page.getByTestId('rich-text-cell-editor')).toHaveCount(0);
        await expect(page.locator('body')).not.toHaveAttribute('data-opened');
      }
    });

    test('grid date, reminder and person cards use the saved cell mentions', async ({ page, integrationsURL }) => {
      await page.clock.setFixedTime(new Date('2026-12-08T12:00:00'));
      await page.goto(new URL('/mentions?grid&legacy', integrationsURL).href);
      const card = page.locator('[data-slot="tooltip-content"]');
      const primary = page.locator('[data-column-id="title"]');
      const text = page.locator('[data-column-id="notes"]');

      await expect(primary.locator('.mention')).toHaveCount(10, { timeout: 45000 });
      for (const [trigger, caption] of [
        [primary.locator('.mention-inline').filter({ hasText: '12/08/2026' }), 'December 8, 2026'],
        [text.locator('.mention-inline').filter({ hasText: '12/09/2026' }), 'December 9, 2026 09:00'],
        [text.locator('.mention-inline').filter({ hasText: '12/07/2026' }), 'December 7, 2026 09:00'],
        [primary.locator('[data-mention-id="andrew"]'), 'andrew@example.org'],
        [text.locator('[data-mention-id="former"]'), 'Deleted'],
      ] as const) {
        await trigger.hover();
        await expect(card).toContainText(caption);
        await page.mouse.move(1, 1, { steps: 5 });
        await expect(card).toHaveCount(0);
      }

      await expect(page.getByTestId('rich-text-cell-editor')).toHaveCount(0);
    });

    test('hover cards preserve a grid Text cell draft and caret through Escape', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?grid', integrationsURL).href);
      const cell = page.locator('[data-column-id="notes"]');
      const editor = cell.getByTestId('rich-text-cell-editor');
      const card = page.locator('[data-slot="tooltip-content"]');

      await cell.getByText('Review', { exact: false }).first().click({ position: { x: 8, y: 8 }, timeout: 45000 });
      await expect(editor).toBeFocused();
      await page.keyboard.type(' draft');
      const tab = editor.locator('[data-mention-id="tasks-db"]');

      await expect(tab).toHaveText('Project tracker');
      await tab.locator('.cell-reference-icon').hover();
      await expect(card.getByRole('tooltip')).toHaveText('Project tracker');
      await card.hover();
      await expect(editor).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(card).toHaveCount(0);
      await expect(editor).toBeFocused();
      await page.keyboard.type(' kept');
      await expect(editor).toContainText('draft kept');
      await page.mouse.click(1, 1);
      await expect(editor).toHaveCount(0);
      await expect(cell).toContainText('draft kept');
      await page.reload();
      await expect(cell).toContainText('draft kept');
      await cell.locator('[data-mention-id="tasks-db"] .cell-reference-icon').hover();
      await expect(card.getByRole('tooltip')).toHaveText('Project tracker');
      await expect(card.locator('[data-preview-layout="1"]')).toBeVisible();
    });

    test('database names wrap beside the icon in row titles and Text properties', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?longDb', integrationsURL).href);
      const card = page.locator('[data-slot="tooltip-content"]');

      for (const field of ['row-title-input', 'property']) {
        const area = page.getByTestId(field);
        const tab = area.locator('[data-mention-id="tasks-db"]');

        await expect(tab).toContainText('Q4_', { timeout: 45000 });
        await expectWrappedName(tab);
        expect(await area.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await tab.locator('.cell-reference-icon').hover();
        await expect(page.getByRole('tooltip')).toHaveText(await tab.innerText());
        await expect(card).toHaveCSS('width', '280px');
        await expect(card.locator('[data-preview-layout="1"]')).toBeVisible();
        await page.mouse.move(1, 1);
        await expect(card).toHaveCount(0);
      }
    });

    test('cell database cards recheck inherited access before trusting renames', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?permissions', integrationsURL).href);
      const notify = (name: string) => page.getByRole('button', { name, exact: true })
        .evaluate((el: HTMLButtonElement) => el.click());
      const tabs = page.locator('[data-mention-id="tasks-db"]');

      await expect(tabs).toHaveText(['Project tracker', 'Project tracker'], { timeout: 45000 });
      await tabs.first().hover();
      await expect(page.getByRole('tooltip')).toHaveText('Project tracker');
      await notify('Deny database');
      await expect(tabs).toHaveText(['Grid', 'Grid']);
      await notify('Stale metadata');
      await expect(tabs).toHaveText(['Grid', 'Grid']);
      await page.mouse.move(1, 1);
      await tabs.last().hover();
      await expect(page.getByRole('tooltip')).toHaveText('Grid');
      await notify('Deny tab');
      await expect(tabs).toHaveText(['No access', 'No access']);
      await notify('Stale metadata');
      await expect(tabs).toHaveText(['No access', 'No access']);
      await expect(page.locator('[data-preview-layout]')).toHaveCount(0);
      await tabs.last().click();
      await expect(page.locator('body')).not.toHaveAttribute('data-opened');
      await notify('Restore access');
      await expect(tabs).toHaveText(['Project tracker', 'Project tracker']);
      await tabs.first().hover();
      await expect(page.getByRole('tooltip')).toHaveText('Project tracker');
    });

    for (const body of ['document', 'row']) {
      test(`person cards in the ${body} body preserve editing and respect guest access`, async ({
        page,
        integrationsURL,
      }) => {
        test.setTimeout(90000);

        if (body === 'row') {
          // The writable row editor checks its local first-body journal before loading a document.
          await page.addInitScript(() => {
            if (location.pathname !== '/mentions') return;

            localStorage.setItem(
              'token',
              JSON.stringify({
                user: { id: 'fixture-reader' },
                access_token: 'fixture',
                refresh_token: 'fixture',
                expires_at: Math.floor(Date.now() / 1000) + 3600,
              })
            );
          });
        }

        const url = new URL('/mentions?body=' + body, integrationsURL);
        const mention = page.locator('.mention-person');
        const card = page.locator('[data-slot="tooltip-content"]');

        await page.goto(url.href);
        await expect(mention).toHaveText('@Andrew', { timeout: 45000 });
        const editor = page.locator('[data-slate-editor="true"]').first();

        await editor.getByText('today', { exact: true }).click();
        await page.keyboard.press('End');
        await mention.hover();
        await expect(mention).toHaveCSS('cursor', 'pointer');
        await expect(card).toContainText('andrew@example.org');
        await expect(card.locator('strong')).toHaveText('open source');
        await expect(card).toHaveCSS('width', '280px');
        if (process.env.CAPTURE) {
          await page.screenshot({ path: process.env.CAPTURE + '/' + colorScheme + '-' + body + '.png', animations: 'disabled' });
        }

        await expect(editor).toBeFocused();
        await page.context().route('https://appflowy.com/**', (route) => route.fulfill({ body: 'Profile link' }));
        const popup = page.waitForEvent('popup');

        await card.getByRole('link', { name: 'appflowy' }).click();
        await (await popup).close();
        await page.bringToFront();
        await expect(editor).toBeFocused();
        await expect(page.locator('.mention.selected')).toHaveCount(0);
        await page.mouse.move(2, 2, { steps: 8 });
        await expect(card).toHaveCount(0);
        await page.keyboard.type('!');
        await expect(editor).toContainText('today!');
        await expect(mention).toHaveText('@Andrew');

        await page.goto(url.href + '&readonly&profile=restricted');
        // The restricted reader starts a new editor, including on a cold Vite load.
        await expect(editor).toBeVisible({ timeout: 45000 });
        await expect(mention).toHaveText('@Andrew');
        await mention.hover();
        await expect(mention).toHaveCSS('cursor', 'pointer');
        await expect(card).toContainText('Andrew');
        await expect(card).not.toContainText('andrew@example.org');
        await expect(card.locator('img, strong, a')).toHaveCount(0);
      });
    }

    test('profile updates reach both mounted mentions without reloading', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?roster', integrationsURL).href);
      const mentions = page.locator('[data-mention-id="andrew"]');

      await expect(mentions).toHaveText(['@Andrew', '@Andrew'], { timeout: 45000 });
      await page.getByRole('button', { name: 'Update profile' }).click();
      await expect(mentions).toHaveText(['@Alex', '@Alex']);
      await mentions.last().hover();
      const card = page.locator('[data-slot="tooltip-content"]');

      await expect(card).toContainText('Alex');
      await expect(card).not.toContainText('Andrew');
    });

    test('legacy Desktop mentions survive editing and reopening both fields', async ({ page, integrationsURL }) => {
      await page.goto(new URL('/mentions?legacy', integrationsURL).href);
      const title = page.getByTestId('row-title-input');
      const property = page.getByTestId('property');

      for (const field of [title, property]) {
        await expect(field.locator('.mention-person').first()).toHaveText('@Andrew', { timeout: 45000 });
        await expect(field.locator('[data-mention-id="page"]')).toHaveText('Design tasks');
      }

      await title.getByText('together', { exact: true }).click();
      await page.keyboard.press('End');
      await page.keyboard.type('!');
      await page.mouse.click(10, 10);
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('title'))).toContain('together!');

      const reminder = property.locator('.mention').nth(1).locator('.mention-inline');

      await reminder.click();
      await page.getByRole('button', { name: /Reminder.*At time of event/i }).click();
      await page.getByRole('button', { name: '5 minutes before', exact: true }).click();
      await page.keyboard.press('Escape');
      await page.mouse.click(10, 10);
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('notes'))).toContain('fiveMinsBefore');

      await page.reload();
      await expect(title).toContainText('together!');
      for (const field of [title, property]) {
        await expect(field.locator('.mention')).toHaveCount(10);
        await expect(field.locator('.mention-person').first()).toHaveText('@Andrew');
        await expect(field.locator('[data-mention-id="tasks-db"]')).toContainText('Project tracker');
      }

      await reminder.click();
      await expect(page.getByRole('button', { name: /Reminder.*5 minutes before/i })).toBeVisible();
    });

    test('following a bio link preserves the row title caret', async ({ page, integrationsURL }) => {
      await page.context().route('https://appflowy.com/**', (route) => route.fulfill({ body: 'Profile link' }));
      await page.goto(new URL('/mentions', integrationsURL).href);
      const title = page.getByTestId('row-title-input');
      const mention = title.locator('.mention-person').first();

      // Wait for the tab's resolved name before positioning the caret beside it.
      await expect(title.locator('[data-mention-id="tasks-db"]')).toHaveText('Project tracker', { timeout: 45000 });
      const lastWord = title.getByText('together', { exact: true });
      const end = await lastWord.evaluate((word) => {
        const rect = Array.from(word.getClientRects()).at(-1)!;

        return { x: rect.right - 1, y: rect.top + rect.height / 2 };
      });

      // Place the caret with a single click. A keyboard shortcut immediately
      // after focus can race Slate's handling of the initial selection.
      await page.mouse.click(end.x, end.y);
      await expect(title).toBeFocused();
      await expect.poll(() => title.evaluate((element) => {
        const selection = window.getSelection();

        if (!selection?.isCollapsed || !selection.anchorNode || !element.contains(selection.anchorNode)) return false;
        const beforeCaret = document.createRange();

        beforeCaret.selectNodeContents(element);
        beforeCaret.setEnd(selection.anchorNode, selection.anchorOffset);
        return beforeCaret.toString().endsWith('together');
      })).toBe(true);
      await mention.hover();
      const popup = page.waitForEvent('popup');

      await page.getByRole('link', { name: 'appflowy' }).click();
      await (await popup).close();
      await page.bringToFront();
      await page.keyboard.type('!');
      await expect(title).toContainText('together!');
      await expect(mention).toHaveText('@Andrew');
    });

    test('person cards adapt to the profile and reader permissions', async ({ page, integrationsURL }) => {
      for (const [profile, label, height] of [
        ['guest', 'Guest', 268],
        ['contact', 'Contact', 308],
        ['invited', 'Member (Invited)', 308],
        ['restricted', 'Member', 248],
      ] as const) {
        await page.goto(new URL('/mentions?profile=' + profile, integrationsURL).href);
        await page.getByTestId('property').locator('.mention-person').first().hover({ timeout: 45000 });
        const card = page.locator('[data-slot="tooltip-content"]');

        await expect(card).toContainText(label);
        await expect(card).toHaveCSS('height', height + 'px');
        await expect(card.locator('[data-slot="avatar"]').first()).toHaveCSS(
          'width',
          profile === 'contact' || profile === 'invited' ? '90px' : '100px'
        );
        if (profile === 'restricted') {
          await expect(card).not.toContainText('andrew@example.org');
          await expect(card).not.toContainText('open source');
          await expect(card.locator('img')).toHaveCount(0);
        }
      }
    });

    test('row title and Text property mentions', async ({ page, integrationsURL }) => {
      test.setTimeout(150000);

      await page.clock.setFixedTime(new Date('2026-12-08T12:00:00'));
      await page.goto(new URL('/mentions', integrationsURL).href);
      const property = page.getByTestId('property');
      const title = page.getByTestId('row-title-input');

      await expect(property.locator('.mention')).toHaveCount(10, { timeout: 45000 });
      await expect(title.locator('.mention')).toHaveCount(10);
      await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(colorScheme === 'dark'));
      await expect(property).toContainText('Design tasks');
      const iconSecondary = colorScheme === 'dark' ? 'rgb(181, 187, 211)' : 'rgb(111, 116, 140)';
      const textPrimary = colorScheme === 'dark' ? 'rgb(228, 232, 245)' : 'rgb(33, 35, 42)';

      for (const field of [title, property]) {
        const documentLink = field.locator('[data-mention-id="page"]');
        const databaseLink = field.locator('[data-mention-id="tasks-db"]');

        await expect(databaseLink).toHaveText('Project tracker');
        await expect(databaseLink.locator('svg path').first()).toHaveCSS('stroke', iconSecondary);
        await expect(documentLink.locator('svg path').first()).toHaveCSS('stroke', iconSecondary);
        await expect(documentLink.locator('.link-arrow-overlay path').last()).toHaveCSS('stroke', iconSecondary);
        for (const name of [
          documentLink.getByText('Design tasks', { exact: true }),
          databaseLink.getByText('Project tracker', { exact: true }),
        ]) {
          await expect(name).toHaveCSS('color', textPrimary);
          await expect(name).toHaveCSS('opacity', '1');
        }
      }

      const capture = async (name: string) => {
        if (!process.env.CAPTURE) return;
        await page.waitForTimeout(250);
        await page.screenshot({
          path: process.env.CAPTURE + '/' + colorScheme + '-' + name + '.png',
          animations: 'disabled',
        });
      };

      const tooltip = page.getByRole('tooltip');
      const picker = page.getByRole('switch', { name: /include time/i });
      const editor = page.getByTestId('rich-text-cell-editor');
      const expected = [
        'December 8, 2026',
        'December 9, 2026 09:00',
        'December 7, 2026 09:00',
        'andrew@example.org',
        'Deleted',
        'Design tasks',
        '12/7/2026',
        'could not be found',
      ];

      await capture('normal');
      for (const [area, loc] of [
        ['title', title],
        ['text', property],
      ] as const) {
        const tab = loc.locator('[data-mention-id="tasks-db"]');

        await tab.hover();
        await expect(page.locator('[data-preview-layout="1"]')).toBeVisible();
        await expect(tooltip).toHaveText('Project tracker');
        await expectCellCard(tab, page.locator('[data-slot="tooltip-content"]'), 224);
        await page.locator('[data-slot="tooltip-content"]').hover({ position: { x: 24, y: 24 } });
        await expect(tooltip).toHaveText('Project tracker');
        await page.mouse.move(10, 10);
        await expect(tooltip).toHaveCount(0);
        await expect(loc.getByText('Archived brief', { exact: true })).toBeVisible();
        await expect(loc.locator('.mention').nth(2).locator('.mention-inline')).toHaveClass(/text-text-error/);
        expect(await loc.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        const long = loc.locator('[data-mention-id="long"]');

        await expectWrappedName(long);
        for (const [index, kind] of [
          'date',
          'reminder',
          'overdue',
          'person',
          'deleted',
          'page',
          'trash',
          'missing',
        ].entries()) {
          await loc.locator('.mention').nth(index).locator('span').first().hover();
          await expect(page.locator('[data-slot="tooltip-content"]')).toContainText(expected[index]);
          if (kind === 'missing') {
            const message = page.locator('[data-slot="tooltip-content"]');

            await expectCellCard(loc.locator('[data-mention-id="missing"]'), message, 100);
            await expect(message.getByText('Page not found', { exact: true }).first()).toBeVisible();
          }

          if (kind === 'page') {
            await expect(tooltip).toHaveText('Design tasks');
            await expect(page.locator('[data-slot="tooltip-content"] img')).toHaveCount(1);
            await expect(tooltip.locator('img')).toHaveCount(0);
          }

          if (kind === 'person') {
            await expect(loc.locator('.mention-person').first()).toHaveCSS('cursor', 'pointer');
            const card = page.locator('[data-slot="tooltip-content"]');
            const banner = card.locator('img').first();

            await expect(card).toHaveCSS('width', '280px');
            await expect(card).toHaveCSS('height', '336px');
            await expect(card).toHaveCSS('border-radius', '12px');
            await expect(banner).toHaveCSS('width', '264px');
            await expect(banner).toHaveCSS('height', '80px');
            await expect(card.locator('[data-slot="avatar"]').first()).toHaveCSS('border-width', '5px');
            await expect(banner).toHaveAttribute('src', /banner_yellow\.png/);
            await expect.poll(() => banner.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
            await expect(card).not.toContainText('Image load failed');
            await expect(card.locator('strong').first()).toHaveText('open source');
            await expect(card.getByRole('link', { name: 'appflowy' }).first()).toHaveAttribute(
              'href',
              'https://appflowy.com'
            );
            await expect(card).not.toContainText('](');
          }

          if (kind === 'deleted') {
            await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCSS('height', '196px');
          }

          await capture(area + '-' + kind);
          await page.mouse.move(10, 10, { steps: 5 });
          await expect(tooltip).toHaveCount(0);
        }
      }

      for (const [index, name] of ['title-date-picker', 'title-reminder-picker'].entries()) {
        await title.locator('.mention').nth(index).locator('.mention-inline').click();
        await expect(picker).toBeVisible();
        await expect(page.getByRole('button', { name: /Reminder.*At time of event/i })).toHaveCount(index);
        await capture(name);
        await page.keyboard.press('Escape');
        await expect(picker).toHaveCount(0);
      }

      await property.locator('.mention').nth(1).locator('.mention-inline').click();
      await expect(page.getByRole('button', { name: /Reminder.*At time of event/i })).toBeVisible();
      await capture('direct-reminder');
      await page.keyboard.press('Escape');
      await page.mouse.click(10, 10);
      await property.locator('.mention').first().locator('.mention-inline').click();
      await expect(picker).toBeVisible();
      await expect(page.locator('[data-radix-popper-content-wrapper] input').first()).toHaveValue('12/08/2026');
      await capture('direct-date');
      await page.keyboard.press('Escape');
      await page.mouse.click(10, 10);
      await property
        .getByText('Review', { exact: false })
        .first()
        .click({ position: { x: 5, y: 8 } });
      await expect(editor).toBeFocused();
      await expect(property.locator(':scope > div').first()).toHaveCSS('outline-style', 'solid');
      await capture('focus');
      await property.locator('.mention').nth(1).locator('.mention-inline').click();
      await expect(picker).toBeVisible();
      const reminder = page.getByRole('button', { name: /Reminder.*At time of event/i });

      await expect(reminder).toBeVisible();
      await capture('picker');
      await reminder.click();
      await page.getByRole('button', { name: '5 minutes before', exact: true }).click();
      await expect(page.getByRole('button', { name: /Reminder.*5 minutes before/i })).toBeVisible();
      await page.keyboard.press('Escape');
      await page.mouse.click(10, 10);
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem('notes'))).toContain('fiveMinsBefore');
      await property.locator('[data-mention-id="trash"]').click();
      await expect(page.locator('body')).not.toHaveAttribute('data-opened');
      await property.locator('[data-mention-id="page"]').click();
      await expect(page.locator('body')).toHaveAttribute('data-opened', 'page');
      await page.getByText('Rename', { exact: true }).evaluate((el) => (el as HTMLElement).click());
      await expect(property).toContainText('Renamed');
      await expect(title).toContainText('Renamed');
      await capture('rename');
      await page.goto(new URL('/mentions?readonly', integrationsURL).href);
      await expect(property).toContainText('Design tasks');
      await capture('readonly');
      for (const loc of [property, title]) {
        await loc.locator('.mention').first().locator('.mention-inline').click();
        await expect(picker).toHaveCount(0);
        await expect(loc.locator('[contenteditable=true]')).toHaveCount(0);
      }
    });
  });
}
