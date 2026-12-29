import { block, expect, insert, more, test } from '../../support/bookmark';

for (const trigger of ['six-dot', 'three-dot']) {
  for (const change of ['source', 'access']) {
    test(`${trigger} menu closes and releases selection after a remote ${change} change`, async ({ page }) => {
      await insert(page);
      if (trigger === 'six-dot') {
        await block(page).hover();
        await page.getByTestId('drag-block').click();
      } else {
        await more(page);
      }

      const menu = page.getByTestId('bookmark-menu');
      const card = block(page).locator('.bookmark-block');

      await expect(menu).toBeVisible();
      await expect(card).toHaveAttribute('data-selected', 'true');
      // Apply the change while the menu is open, without dismissing it with a pointer event.
      if (change === 'source') {
        await page.evaluate(() => document.dispatchEvent(new CustomEvent('test-image-update', {
          detail: { url: 'https://example.com/new-source' },
        })));
      } else {
        await page.getByLabel('Read only', { exact: true }).evaluate((input: HTMLInputElement) => input.click());
      }
      await expect(menu).toBeHidden();
      await expect(card).toHaveAttribute('data-selected', 'false');
    });
  }
}
