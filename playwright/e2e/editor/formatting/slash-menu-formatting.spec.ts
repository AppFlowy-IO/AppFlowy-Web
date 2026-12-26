import { test, expect } from '@playwright/test';

import { signInAndWaitForApp } from '../../../support/auth-flow-helpers';
import { signInAndCreateDatabaseView, waitForGridReady } from '../../../support/database-ui-helpers';
import { createDocumentPageAndNavigate } from '../../../support/page-utils';
import { openRowDetail, typeInRowDocument } from '../../../support/row-detail-helpers';
import { EditorSelectors } from '../../../support/selectors';
import { generateRandomEmail } from '../../../support/test-config';

/**
 * Slash Menu - Text Formatting Tests
 * Migrated from: cypress/e2e/editor/formatting/slash-menu-formatting.cy.ts
 */
test.describe('Slash Menu - Text Formatting', () => {
  const testEmail = generateRandomEmail();

  test.beforeEach(async ({ page }) => {
    page.on('pageerror', () => {
      // Suppress all uncaught exceptions
    });

    await page.setViewportSize({ width: 1280, height: 720 });
  });

  /**
   * Helper: sign in and create a fresh empty document page.
   */
  async function setupEditor(page: import('@playwright/test').Page, request: import('@playwright/test').APIRequestContext) {
    await signInAndWaitForApp(page, request, testEmail);
    await expect(page).toHaveURL(/\/app/, { timeout: 30000 });
    await page.waitForTimeout(2000);

    await createDocumentPageAndNavigate(page);
    await EditorSelectors.firstEditor(page).click({ force: true });
    await page.waitForTimeout(500);
  }

  test('keeps a filtered slash menu beside its line when the editor moves', async ({ page, request }) => {
    await setupEditor(page, request);
    await page.keyboard.type('/to-do');
    const command = page.getByText('/to-do', { exact: true });
    const option = page.getByTestId('slash-menu-todoList');

    await expect(command).toBeVisible();
    await expect(option).toBeVisible();
    const top = () => option.evaluate((node) => Math.round(node.getBoundingClientRect().top));

    // Wait for the opening transition before measuring the displacement.
    await option.evaluate(async (node) => {
      const popup = node.closest('[data-testid="slash-panel"]');

      await Promise.all(popup?.getAnimations({ subtree: true }).map((animation) => animation.finished) ?? []);
    });
    const initial = await top();

    for (const offset of [52, 0]) {
      // Simulate a connection notice appearing and disappearing without relying on the network.
      await command.evaluate((node, height) => {
        const editor = node.closest<HTMLElement>('[data-slate-editor]')!;

        editor.style.marginTop = height + 'px';
      }, offset);
      await expect.poll(top).toBe(initial + offset);
      await expect(command).toHaveText('/to-do');
    }

    await page.keyboard.press('Escape');
    await expect(option).toBeHidden();
  });

  test('keeps an empty search result off the first command in a database row', async ({ page, request }) => {
    await signInAndCreateDatabaseView(page, request, generateRandomEmail(), 'Grid', { verify: waitForGridReady });
    await openRowDetail(page);
    const prompt = page.getByTestId('blank-page-new-template');

    await expect(prompt).toBeVisible();
    await typeInRowDocument(page, '/summ');
    await expect(prompt).toBeHidden();

    const command = page.getByText('/summ', { exact: true });
    const menu = page.getByTestId('slash-panel').locator('.appflowy-scroller').first();

    await expect(menu).toContainText('No results');
    await expect.poll(async () => {
      const line = await command.boundingBox();
      const panel = await menu.boundingBox();

      return !!line && !!panel && panel.y + panel.height <= line.y;
    }).toBe(true);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(command).toBeVisible();
  });

  test('keeps slash commands visible when the full menu fits on neither side', async ({ page, request }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupEditor(page, request);

    for (let i = 0; i < 6; i++) {
      await page.keyboard.type('Overview');
      await page.keyboard.press('Enter');
    }

    await page.keyboard.type('/link');
    const command = page.getByText('/link', { exact: true });
    const menu = page.getByTestId('slash-panel').locator('.appflowy-scroller').first();

    await expect(command).toBeVisible();
    await expect(menu).toBeVisible();
    // Exercise both placements without moving the caret or reopening the menu.
    for (const height of [800, 700, 800]) {
      await page.setViewportSize({ width: 1280, height });
      await expect.poll(async () => {
        const line = await command.boundingBox();
        const panel = await menu.boundingBox();

        if (!line || !panel) return false;

        return panel.y + panel.height <= line.y || panel.y >= line.y + line.height;
      }).toBe(true);
    }

    for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowDown');
    await expect.poll(() => menu.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await expect(command).toHaveText('/link');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  });

  test('should show text formatting options in slash menu', async ({ page, request }) => {
    await setupEditor(page, request);

    // Type slash to open menu
    await page.keyboard.type('/');
    await page.waitForTimeout(1000);

    // Verify text formatting options are visible
    await expect(page.getByTestId('slash-menu-text')).toBeVisible();
    await expect(page.getByTestId('slash-menu-heading1')).toBeVisible();
    await expect(page.getByTestId('slash-menu-heading2')).toBeVisible();
    await expect(page.getByTestId('slash-menu-heading3')).toBeVisible();

    // Close menu
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
  });

  test('should allow selecting Heading 1 from slash menu', async ({ page, request }) => {
    await setupEditor(page, request);

    // Type slash to open menu
    await page.keyboard.type('/');
    await page.waitForTimeout(1000);

    // Click Heading 1
    await page.getByTestId('slash-menu-heading1').click();
    await page.waitForTimeout(1000);

    // Type some text
    await page.keyboard.type('Test Heading');
    await page.waitForTimeout(500);

    // Verify the text was added
    await expect(EditorSelectors.slateEditor(page)).toContainText('Test Heading');
  });
});
