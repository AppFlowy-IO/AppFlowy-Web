import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { waitForGridReady } from '../../support/database-ui-helpers';
import { action, frequency, repeat, saveRepeat } from '../../support/row-template-repeat';

const { When, Then } = createBdd();
const rule = {
  frequency: 'weekly',
  interval: 2,
  start: '2099-02-04T09:30',
  timezone: 'Europe/Paris',
  weekdays: [2, 4],
};

function weekday(page: Page, name: string) {
  return repeat(page).getByRole('button', { name, exact: true });
}

function layout(page: Page) {
  return repeat(page)
    .locator('button, select, input')
    .evaluateAll((controls) => controls.map((control) => control.getBoundingClientRect().toJSON()));
}

When('I select Tuesday and Thursday every two weeks starting on a Wednesday', async ({ page }) => {
  await expect(frequency(page)).toBeEnabled();
  const initial = await layout(page);

  await expect(weekday(page, 'Tuesday')).toBeDisabled();
  await frequency(page).selectOption('weekly');
  await page.getByTestId('template-repeat-start').fill(rule.start);
  await page.getByTestId('template-repeat-zone').fill(rule.timezone);
  await expect(weekday(page, 'Wednesday')).toHaveAttribute('aria-pressed', 'true');
  // Pick in reverse order and leave out the start weekday.
  await weekday(page, 'Thursday').click();
  await weekday(page, 'Wednesday').click();
  await expect(weekday(page, 'Thursday')).toBeDisabled();
  await frequency(page).selectOption('custom');
  await repeat(page).getByRole('spinbutton').fill(String(rule.interval));
  await weekday(page, 'Tuesday').click();
  const unit = page.getByTestId('template-repeat-custom-unit');

  await unit.selectOption('monthly');
  await expect(weekday(page, 'Thursday')).toBeDisabled();
  await unit.selectOption('weekly');
  await expect(weekday(page, 'Thursday')).toHaveAttribute('aria-pressed', 'true');
  await expect(weekday(page, 'Tuesday')).toHaveAttribute('aria-pressed', 'true');
  expect(await layout(page)).toEqual(initial);
});

Then('Cloud saves both weekdays in one weekly rule', async ({ page }) => {
  expect(JSON.parse(await saveRepeat(page))).toEqual(rule);
});

Then('reopening Repeat after reload shows Tuesday and Thursday selected', async ({ page }) => {
  await page.reload();
  await waitForGridReady(page);
  const read = page.waitForResponse(
    (response) => response.url().endsWith('/schedule') && response.request().method() === 'GET'
  );

  await action(page, 'repeat');
  const response = await read;

  expect(response.ok()).toBe(true);
  expect(JSON.parse((await response.json()).data)).toEqual(rule);
  await expect(frequency(page)).toHaveValue('custom');
  await expect(page.getByTestId('template-repeat-custom-unit')).toHaveValue('weekly');
  await expect(repeat(page).getByRole('spinbutton')).toHaveValue('2');
  await expect(page.getByTestId('template-repeat-start')).toHaveValue(rule.start);
  await expect(page.getByTestId('template-repeat-zone')).toHaveValue(rule.timezone);
  await expect(repeat(page).getByRole('button', { pressed: true })).toHaveCount(2);
  await expect(weekday(page, 'Tuesday')).toHaveAttribute('aria-pressed', 'true');
  await expect(weekday(page, 'Thursday')).toHaveAttribute('aria-pressed', 'true');
});
