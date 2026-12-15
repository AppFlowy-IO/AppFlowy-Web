import { chromium, Page } from '@playwright/test';

import { expect, fixturePath, snapshot, test } from '../../support/image';
import { fixtureHTML, test as fixture } from '../../support/integrations-server';

test.use({
  // Reset the Desktop Chrome preset so Slate uses the host platform's Redo binding.
  userAgent: async ({}, use) => use(undefined),
  launchOptions: { executablePath: chromium.executablePath() },
});

const blocks = (page: Page) => page.locator('[data-block-type="divider"]');
const handle = (page: Page) => page.getByTestId('drag-block');

async function insertDivider(page: Page) {
  await page.getByTestId('editor-content').click();
  await page.keyboard.type('/divider');
  await page.getByRole('button', { name: 'Divider', exact: true }).click();
  await expect(blocks(page).locator('hr')).toBeVisible();
  await expect(snapshot(page)).toContainText('"type":"divider"');
  await page.keyboard.type('After divider');
  await expect(page.locator('[data-block-type="paragraph"]').last()).toHaveText('After divider');
}

async function menu(page: Page) {
  await expect(handle(page)).toBeAttached();
  await blocks(page).first().hover();
  await handle(page).click();
  const actions = page.getByTestId('controls-menu');

  await expect(page.locator('.MuiPopover-paper').filter({ has: actions })).toHaveCSS('opacity', '1');
  return actions;
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test('divider menu aligns with the line and copies its own link', async ({ page }, info) => {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await insertDivider(page);
      await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(colorScheme === 'dark'));
      const actions = await menu(page);

      await expect(actions.getByText('Divider', { exact: true })).toBeVisible();
      await expect(actions.getByRole('button')).toHaveText(['Delete', 'Duplicate', 'Copy link to block', 'Turn into']);
      await expect(actions).toHaveCSS('width', '240px');
      await expect(actions.getByTestId('delete')).toHaveCSS('height', '32px');
      await expect(blocks(page)).toHaveClass(/selected/);
      await expect(actions.getByTestId('delete').locator('.image-block-icon')).toHaveCSS('width', '20px');
      await page.screenshot({ path: info.outputPath('divider.png') });
      const line = (await blocks(page).locator('hr').boundingBox())!;

      for (const control of [handle(page), page.getByTestId('add-block')]) {
        const box = (await control.boundingBox())!;

        expect(box.width).toBe(28);
        expect(Math.abs(box.y + box.height / 2 - line.y - line.height / 2)).toBeLessThanOrEqual(1);
      }
      const remove = actions.getByTestId('delete');

      await remove.hover();
      await expect(remove).toHaveCSS(
        'color',
        await page.evaluate(() => {
          const probe = document.createElement('span');

          probe.style.color = 'var(--text-error)';
          document.body.appendChild(probe);
          const color = getComputedStyle(probe).color;

          probe.remove();
          return color;
        })
      );
      const id = await blocks(page).getAttribute('data-block-id');

      expect(id).toBeTruthy();
      await actions.getByTestId('copyLinkToBlock').click();
      await expect
        .poll(() => page.evaluate(async () => new URL(await navigator.clipboard.readText()).searchParams.get('blockId')))
        .toBe(id);
      await expect(page.getByText('Copied block link to clipboard', { exact: true })).toBeVisible();
      await expect(blocks(page)).not.toHaveClass(/selected/);
      await page.reload();
      await expect(blocks(page).locator('hr')).toBeVisible();
      await page.getByLabel('Read only').check();
      await blocks(page).hover();
      await expect(handle(page)).toBeHidden();
    });

    test('duplicate and delete are separate keyboard history steps', async ({ page }) => {
      await insertDivider(page);
      await (await menu(page)).getByTestId('duplicate').click();
      await expect(blocks(page)).toHaveCount(2);
      await page.keyboard.press('ControlOrMeta+z');
      await expect(blocks(page)).toHaveCount(1);
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expect(blocks(page)).toHaveCount(2);
      await (await menu(page)).getByTestId('delete').click();
      await expect(blocks(page)).toHaveCount(1);
      await page.keyboard.press('ControlOrMeta+z');
      await expect(blocks(page)).toHaveCount(2);
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expect(blocks(page)).toHaveCount(1);
    });

    test('Turn into preserves the divider in a child page', async ({ page }, info) => {
      await insertDivider(page);
      const actions = await menu(page);
      const turn = actions.getByRole('button', { name: 'Turn into' });
      const child = page.getByRole('button', { name: 'Page', exact: true });

      await turn.hover();
      await expect(child).toBeVisible();
      await actions.getByTestId('delete').hover();
      await expect(child).toBeHidden();
      await turn.press('ArrowRight');
      await expect(child).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(turn).toBeFocused();
      await turn.hover();
      await child.click();
      await expect(page.getByTestId('image-created-page')).toContainText('"type":"divider"');
      const created = JSON.parse((await page.getByTestId('image-created-page').textContent())!);

      expect(created.page_data.children).toEqual([{ type: 'divider', data: {}, children: [] }]);
      await info.attach('divider-page.json', {
        body: JSON.stringify(created.page_data),
        contentType: 'application/json',
      });
      const subpage = page.locator('[data-block-type="sub_page"]');

      await expect(subpage).toBeVisible();
      await expect(blocks(page)).toHaveCount(0);
      await page.keyboard.press('ControlOrMeta+z');
      await expect(blocks(page)).toHaveCount(1);
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expect(subpage).toBeVisible();
      await page.reload();
      await expect(snapshot(page)).toContainText('image-child-page');
    });
  });
}

test('Flutter divider shortcuts keep the next line editable', async ({ page }) => {
  await page.getByTestId('editor-content').click();
  for (const [index, shortcut] of ['---', '***', '___'].entries()) {
    await page.keyboard.type(shortcut);
    await expect(blocks(page)).toHaveCount(index + 1);
    await page.keyboard.type('Next line');
    await expect(page.locator('[data-block-type="paragraph"]').last()).toHaveText('Next line');
    await page.keyboard.press('Enter');
  }
});

// Flutter Node.toJson omits empty data and children on a divider.
fixture('opens a Flutter divider with omitted empty fields', async ({ page, integrationsURL }) => {
  await page.route(`**${fixturePath}*`, (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('image') })
  );
  const url = new URL(fixturePath, integrationsURL);

  // The fixture consumes Slate nodes, which require a structural text child.
  const native = { type: 'divider' };

  url.searchParams.set('seed', JSON.stringify({ ...native, children: [{ type: 'text', children: [{ text: '' }] }] }));
  await page.goto(url.href);
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(blocks(page).locator('hr')).toBeVisible();
  await (await menu(page)).getByTestId('duplicate').click();
  await expect(blocks(page)).toHaveCount(2);
  await page.reload();
  await expect(blocks(page)).toHaveCount(2);
});

test('keyboard navigation cancels a pending pointer dismissal', async ({ page }) => {
  await insertDivider(page);
  const actions = await menu(page);
  const turn = actions.getByRole('button', { name: 'Turn into' });
  const child = page.getByRole('button', { name: 'Page', exact: true });

  await turn.hover();
  await expect(child).toBeVisible();
  await page.clock.install();
  await actions.getByTestId('delete').hover();
  await turn.press('ArrowRight');
  await page.clock.runFor(300);
  await expect(child).toBeFocused({ timeout: 1500 });
  await page.keyboard.press('ArrowLeft');
  await expect(turn).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(actions).toBeHidden();
});

test('revoking write access closes both menus and clears the selection', async ({ page }) => {
  await insertDivider(page);
  const actions = await menu(page);

  await actions.getByRole('button', { name: 'Turn into' }).hover();
  const child = page.getByRole('button', { name: 'Page', exact: true });

  await expect(child).toBeVisible();
  await page.getByLabel('Read only').evaluate((input: HTMLInputElement) => input.click());
  await expect(child).toBeHidden();
  await expect(actions).toBeHidden();
  await expect(blocks(page)).not.toHaveClass(/selected/);
  await expect(blocks(page).locator('hr')).toBeVisible();
});

test('a denied clipboard write shows only an error and leaves the divider intact', async ({ page }) => {
  await insertDivider(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
    });
  });
  await (await menu(page)).getByTestId('copyLinkToBlock').click();
  await expect(page.getByText('Error copying to clipboard', { exact: true })).toBeVisible();
  await expect(page.getByText('Copied block link to clipboard', { exact: true })).toHaveCount(0);
  await expect(blocks(page)).not.toHaveClass(/selected/);
  await expect(blocks(page).locator('hr')).toBeVisible();
});

test('a late page response cannot replace a changed divider or leave an orphan page', async ({ page }) => {
  const url = new URL(page.url());

  url.searchParams.set('controlled-page', '1');
  url.searchParams.set('block-type', 'divider');
  await page.goto(url.href);
  await expect(snapshot(page)).toHaveAttribute('data-ready', 'true');
  await insertDivider(page);
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const creating = page.waitForRequest('**/fixtures/create-page');
  const deleted = page.waitForRequest('**/fixtures/delete-page/image-child-page');

  await page.route('**/fixtures/create-page', async (route) => {
    await gate;
    await route.fulfill({ status: 204 });
  });
  await page.route('**/fixtures/delete-page/*', (route) => route.fulfill({ status: 204 }));
  await (await menu(page)).getByRole('button', { name: 'Turn into' }).hover();
  await page.getByRole('button', { name: 'Page', exact: true }).click();
  await creating;
  await page.getByRole('button', { name: 'Remote edit' }).click();
  await expect(snapshot(page)).toContainText('collaborator');
  finish();
  expect((await deleted).method()).toBe('DELETE');
  await expect(page.locator('[data-block-type="sub_page"]')).toHaveCount(0);
  await page.reload();
  await expect(blocks(page).locator('hr')).toBeVisible();
  await expect(snapshot(page)).toContainText('collaborator');
});
