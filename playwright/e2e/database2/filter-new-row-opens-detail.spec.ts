import { test, expect } from '@playwright/test';

import {
  addFilterByFieldName,
  generateRandomEmail,
  loginAndCreateGrid,
  setupFilterTest,
} from '../../support/filter-test-helpers';
import { closeRowDetail } from '../../support/row-detail-helpers';
import { DatabaseGridSelectors, RowDetailSelectors } from '../../support/selectors';

test.describe('New page opens the row for title editing', () => {
  test('opens one side peek with the title focused under an active filter', async ({ page, request }) => {
    setupFilterTest(page);
    const email = generateRandomEmail();
    await loginAndCreateGrid(page, request, email);

    // Add a Name filter (works without typing content — empty filter still counts).
    await addFilterByFieldName(page, 'Name');

    // Dismiss the filter chip popover by clicking the grid area (avoid Escape — it
    // closes the chip popover but can also dispatch to other listeners).
    await page.locator('main').click({ position: { x: 5, y: 5 }, force: true });
    await page.waitForTimeout(500);

    // Verify the filter persists.
    await expect(page.getByTestId('database-filter-condition')).toHaveCount(1);

    await DatabaseGridSelectors.newRowButton(page).click();
    await expect(RowDetailSelectors.modal(page)).toHaveAttribute('data-peek-mode', 'side');
    await expect(RowDetailSelectors.titleInput(page)).toBeFocused();
  });

  test('accepts typing immediately on consecutive new pages without filters', async ({ page, request }) => {
    setupFilterTest(page);
    const email = generateRandomEmail();
    await loginAndCreateGrid(page, request, email);

    const rows = DatabaseGridSelectors.dataRows(page);
    const initialCount = await rows.count();
    const title = RowDetailSelectors.titleInput(page);

    for (const name of ['First task', 'Next task']) {
      await DatabaseGridSelectors.newRowButton(page).click();
      await expect(RowDetailSelectors.modal(page)).toHaveAttribute('data-peek-mode', 'side');
      await expect(title).toBeFocused();
      await expect(title).toHaveText('');
      await page.keyboard.type(name);
      await expect(title).toHaveText(name);
      await expect(rows.last()).toContainText(name);
    }

    await closeRowDetail(page);
    await expect(rows).toHaveCount(initialCount + 2);
    await expect(rows.nth(initialCount)).toContainText('First task');
    await expect(rows.last()).toContainText('Next task');
  });
});
