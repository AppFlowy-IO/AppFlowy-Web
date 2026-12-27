import { expect } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { PageSelectors } from '../../support/selectors';

const { When, Then } = createBdd();

When('I append {string} to the database heading', async ({ page }, text: string) => {
  const title = page.getByTestId('page-title-input');

  await title.click();
  await page.keyboard.press('End');
  await page.keyboard.type(text, { delay: 65 });
});

When('I leave the database heading', async ({ page }) => {
  // A real outside click also dismisses a picker still covering the page.
  await page.mouse.click(24, 340);
});

Then('the database heading and sidebar show {string}', async ({ page }, name: string) => {
  await expect(page.getByTestId('page-title-input')).toHaveText(name);
  await expect(PageSelectors.itemByName(page, name)).toBeVisible();
});

Then('the database heading shows the mention picker', async ({ page }) => {
  await expect(page.getByTestId('mention-panel')).toBeVisible();
});

When('I cancel the database heading search', async ({ page }) => {
  await page.keyboard.press('Escape');
});
