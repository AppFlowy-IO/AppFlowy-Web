import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { FormSelectors } from '../../support/selectors';

const { When, Then } = createBdd();

When('I show question {int} only when the first checkbox is checked', async ({ page }, index: number) => {
  const card = FormSelectors.questionCardAt(page, index - 1).locator('..');
  const toggle = card.getByRole('button', { name: /^Show when/ });

  await toggle.click();
  await card.getByRole('button', { name: 'Add condition…', exact: true }).click();
  await page.getByRole('menuitem').first().click();
  await expect(toggle).toContainText('Show when ·');
});

When('I toggle the preview checkbox', async ({ page }) => {
  await FormSelectors.previewDialog(page).getByRole('checkbox').click();
});

function previewAnswers(page: Page) {
  return FormSelectors.previewDialog(page)
    .locator('[data-testid^="public-form-question-"]')
    .filter({ has: page.getByRole('textbox') });
}

Then('the form preview has {int} text answer(s)', async ({ page }, count: number) => {
  await expect(previewAnswers(page)).toHaveCount(count);
});

Then('preview answer {int} shows a required error', async ({ page }, index: number) => {
  await expect(
    previewAnswers(page)
      .nth(index - 1)
      .getByText('Required', { exact: true })
  ).toBeVisible();
});

Then('preview answer {int} is empty without an error', async ({ page }, index: number) => {
  const answer = previewAnswers(page).nth(index - 1);

  await expect(answer.getByRole('textbox')).toHaveValue('');
  await expect(answer.getByText('Required', { exact: true })).toHaveCount(0);
});

When('I fill preview answer {int} with {string}', async ({ page }, index: number, text: string) => {
  await previewAnswers(page)
    .nth(index - 1)
    .getByRole('textbox')
    .fill(text);
});

Then('the form preview reports one invalid answer', async ({ page }) => {
  await expect(FormSelectors.previewDialog(page).getByRole('alert')).toHaveText(/review 1 answer/i);
});
