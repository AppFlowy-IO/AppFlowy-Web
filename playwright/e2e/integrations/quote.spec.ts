import { chromium, expect, type Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

test.use({ launchOptions: { executablePath: chromium.executablePath() } });

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test.beforeEach(async ({ page, integrationsURL }) => {
      await page.route('**/quote-test*', (route) =>
        route.fulfill({ contentType: 'text/html', body: fixtureHTML('code-block') })
      );
      await page.goto(new URL('/quote-test', integrationsURL).href, { waitUntil: 'commit' });
      const editor = page.getByTestId('editor-content');
      const snapshot = page.getByTestId('code-document-snapshot');

      await expect(snapshot).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
      await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(colorScheme === 'dark'));
      await editor.locator('.text-element').last().click();
    });

    test('the quote shortcut supports soft breaks, nested paragraphs and exiting the quote', async ({ page }) => {
      const editor = page.getByTestId('editor-content');
      const quote = editor.locator('.quote-block');
      const lines = quote.locator('.text-content');
      const direct = quote.locator('.quote-content > [data-block-type="paragraph"]');

      await page.keyboard.type('" ');
      await expect(quote).toBeVisible();
      await page.keyboard.type('First');
      await page.keyboard.press('Shift+Enter');
      await page.keyboard.type('Second');
      await expect(lines).toHaveCount(1);
      await expect.poll(() => lines.first().textContent()).toBe('First\nSecond');

      await page.keyboard.press('Enter');
      await page.keyboard.type('Parent');
      await page.keyboard.press('Enter');
      await page.keyboard.type('Child');
      await expect(direct).toHaveCount(2);
      await page.keyboard.press('Tab');
      await expect(direct).toHaveCount(1);
      await expect(direct.locator('[data-block-type="paragraph"]')).toHaveText('Child');
      await page.keyboard.press('Shift+Tab');
      await expect(direct).toHaveCount(2);

      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await page.keyboard.type('Outside');
      await expect(editor.locator(':scope > [data-block-type="paragraph"]')).toHaveText('Outside');
      await page.reload();
      await expect(lines).toHaveCount(3, { timeout: 30000 });
      expect(await lines.allTextContents()).toEqual(['First\nSecond', 'Parent', 'Child']);
      await expect(editor.locator(':scope > [data-block-type="paragraph"]')).toHaveText('Outside');
    });

    async function startQuote(page: Page) {
      const quote = page.locator('.quote-block');

      await page.keyboard.type('/quote');
      await page.getByRole('button', { name: 'Quote', exact: true }).click();
      await expect(quote).toBeVisible();
      await page.keyboard.type('First');
      await page.keyboard.press('Enter');
      await expect(quote.locator('.text-content')).toHaveCount(2);
      return quote;
    }

    for (const [command, name] of [
      ['bulleted', 'Bulleted list'],
      ['numbered', 'Numbered list'],
      ['todo', 'To-do list'],
    ]) {
      test(`${name} markers sit inside the quote before the text`, async ({ page }) => {
        const quote = await startQuote(page);
        const start = (await quote.locator('.text-content').first().boundingBox())!.x;

        await page.keyboard.type('/' + command);
        await page.getByRole('button', { name, exact: true }).click();
        await page.keyboard.type('Item');
        await page.keyboard.press('Enter');
        await page.keyboard.type('Next');
        const markers = quote.locator('.text-block-icon');

        await expect(markers).toHaveCount(2);
        for (const [index, text] of ['Item', 'Next'].entries()) {
          const line = quote.locator('.text-content').nth(index + 1);

          await expect(line).toHaveText(text);
          const marker = (await markers.nth(index).boundingBox())!;
          const content = (await line.boundingBox())!;

          expect(marker.x).toBeCloseTo(start, 0);
          expect(content.x).toBeCloseTo(marker.x + marker.width, 0);
          expect(Math.abs(marker.y + marker.height / 2 - content.y - content.height / 2)).toBeLessThan(1);
        }
      });
    }

    test('wrapped list text stays inside the quote after reload in read-only mode', async ({ page }) => {
      const quote = await startQuote(page);
      const item = quote.locator('[data-block-type="bulleted_list"]');
      const text = 'Plan a route through the park and follow the river until you reach the footbridge.';

      await page.keyboard.type('- ');
      await expect(item).toBeVisible();
      await page.keyboard.type(text);
      await expect(page.getByTestId('code-document-snapshot')).toContainText(text);
      await page.reload();
      await expect(item).toHaveText(text, { timeout: 30000 });
      await page.getByRole('checkbox', { name: 'Read only' }).check();
      await expect(page.getByTestId('editor-content')).toHaveAttribute('contenteditable', 'false');
      await page.setViewportSize({ width: 480, height: 700 });
      await page.evaluate(() => document.fonts.ready);
      const first = (await quote.locator('.text-content').first().boundingBox())!;
      const marker = (await item.locator('.text-block-icon').boundingBox())!;
      const bounds = (await quote.boundingBox())!;
      const fragments = await item.locator('.text-content').evaluate((el) => {
        const range = document.createRange();

        range.selectNodeContents(el);
        return Array.from(range.getClientRects())
          .filter((rect) => rect.width > 0)
          .map((rect) => [rect.left, rect.top, rect.right]);
      });

      expect(marker.x).toBeCloseTo(first.x, 0);
      expect(new Set(fragments.map(([, top]) => top)).size).toBeGreaterThan(1);
      for (const [left, , right] of fragments) {
        expect(left).toBeGreaterThanOrEqual(marker.x + marker.width - 0.5);
        expect(right).toBeLessThanOrEqual(bounds.x + bounds.width + 0.5);
      }
    });

    test('Enter keeps the quote caret, placeholder and typed text inside the rail', async ({ page }) => {
      const quote = await startQuote(page);
      const lines = quote.locator('.text-content');
      const snapshot = page.getByTestId('code-document-snapshot');
      const rail = (await quote.locator('.quote-rail').boundingBox())!;
      const start = (await lines.first().boundingBox())!.x;

      expect(start).toBeGreaterThan(rail.x + rail.width);
      for (const [index, text] of ['Second', 'Third'].entries()) {
        if (index) await page.keyboard.press('Enter');
        const line = lines.nth(index + 1);
        const placeholder = line.locator('.text-placeholder');

        await expect(placeholder).toHaveAttribute('data-placeholder', /start typing/);
        const caret = await line.evaluate((el) => {
          const selection = window.getSelection()!;

          if (!selection.isCollapsed || !el.contains(selection.anchorNode)) return null;
          return selection.getRangeAt(0).getBoundingClientRect().x;
        });

        expect(caret).toBeCloseTo(start, 0);
        expect((await placeholder.boundingBox())!.x).toBeCloseTo(start, 0);
        await page.keyboard.type(text);
        await expect(line).toHaveText(text);
        expect((await line.boundingBox())!.x).toBeCloseTo(start, 0);
      }
      await expect(snapshot).toContainText('Third');
      await page.reload();
      await expect(lines).toHaveText(['First', 'Second', 'Third'], { timeout: 30000 });
      for (const line of await lines.all()) expect((await line.boundingBox())!.x).toBeCloseTo(start, 0);
    });
  });
}
