/**
 * Database Grid Edit Operations E2E Tests
 *
 * Tests creating a grid, refreshing, editing first row, and verifying persistence.
 * Migrated from: cypress/e2e/database/grid-edit-operations.cy.ts
 */
import { test, expect } from '@playwright/test';
import { loginAndCreateGrid } from '../../support/field-type-helpers';
import { AddPageSelectors, DatabaseGridSelectors, GridFieldSelectors } from '../../support/selectors';
import { generateRandomEmail } from '../../support/test-config';
import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { waitForGridReady } from '../../support/database-ui-helpers';

test.describe('Database Grid Edit Operations', () => {
  test.beforeEach(async ({ page }) => {
    page.on('pageerror', (err) => {
      if (
        err.message.includes('Minified React error') ||
        err.message.includes('View not found') ||
        err.message.includes('No workspace or service found')
      ) {
        return;
      }
    });

    await page.setViewportSize({ width: 1280, height: 720 });
  });

  test('keeps the whole property editor on screen when inserting past the right edge', async ({ page, request }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1360, height: 800 });
    await loginAndCreateGrid(page, request, generateRandomEmail());

    const header = GridFieldSelectors.allFieldHeaders(page).last();
    const input = page.getByTestId('property-name-input');
    const menu = page.locator('[data-slot="dropdown-menu-content"]').filter({ has: input });

    for (let index = 0; index < 8; index++) {
      const box = await header.boundingBox();

      if (!box) throw new Error('Missing last column header');
      // Click the visible part without scrolling the new column into view.
      await page.mouse.click(box.x + 16, box.y + box.height / 2);
      await page.getByTestId('grid-field-insert-right').click();
      await expect(input).toBeFocused();
      await expect(menu).toBeInViewport({ ratio: 1 });
      if (box.x + box.width > 1360) return;

      await input.fill('Column ' + index);
      await input.press('Enter');
      await expect(input).toBeHidden();
    }

    throw new Error('The grid did not reach the right edge');
  });

  test('should create a database grid page, refresh, edit first row, and verify the changes', async ({
    page,
    request,
  }) => {
    const testEmail = generateRandomEmail();

    // Given: a signed-in user in the app
    await signInAndWaitForApp(page, request, testEmail);
    await expect(page).toHaveURL(/\/app/, { timeout: 30000 });
    await page.waitForTimeout(3000);

    // When: creating a new grid database via the add page menu
    await expect(AddPageSelectors.inlineAddButton(page).first()).toBeVisible({ timeout: 10000 });
    await AddPageSelectors.inlineAddButton(page).first().click();
    await page.waitForTimeout(1000);
    await expect(AddPageSelectors.addGridButton(page)).toBeVisible({ timeout: 10000 });
    await AddPageSelectors.addGridButton(page).click();
    await page.waitForTimeout(8000);

    // Then: the grid should persist after a page refresh
    const currentUrl = page.url();
    await page.reload();
    await page.waitForTimeout(5000);

    const urlParts = currentUrl.split('/');
    const lastPart = urlParts[urlParts.length - 1] || '';
    if (lastPart) {
      await expect(page).toHaveURL(new RegExp(lastPart));
    }

    await waitForGridReady(page);

    // When: editing the first cell with test text
    await page.waitForTimeout(2000);
    await DatabaseGridSelectors.firstCell(page).click({ force: true });
    await page.waitForTimeout(1000);

    const toolbar = page.getByTestId('rich-text-cell-toolbar');
    const testText = 'Test Edit ' + Date.now();

    await page.keyboard.type('Draft');
    await page.keyboard.press('ControlOrMeta+a');
    await expect(toolbar.getByTestId('toolbar-bold-button')).toBeVisible();
    await page.keyboard.insertText(testText);
    await expect(toolbar).toBeHidden();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(2000);

    // Then: the edit should persist after another refresh
    await page.reload();
    await page.waitForTimeout(5000);
    await expect(DatabaseGridSelectors.grid(page)).toBeVisible();
    await expect(DatabaseGridSelectors.grid(page)).toContainText(testText.substring(0, 10));
  });
});
