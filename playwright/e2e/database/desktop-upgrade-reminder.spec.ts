import { expect, test } from '@playwright/test';

import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { setDesktopReminderHistory } from '../../support/auth-utils';
import { createDatabaseView, waitForGridReady } from '../../support/database-ui-helpers';
import { DatabaseViewSelectors } from '../../support/selectors';
import { generateRandomEmail } from '../../support/test-config';

test('database page and new view share two reminders across reload', async ({ page, request }) => {
  await signInAndWaitForApp(page, request, generateRandomEmail(), 0);
  await setDesktopReminderHistory(page, 'fresh');
  const reminder = page.getByRole('dialog', { name: 'Update AppFlowy Desktop to see all rows' });

  await createDatabaseView(page, 'Grid', 0);
  await expect(reminder).toContainText('0.16.0');
  await expect(reminder.getByRole('link', { name: 'Download AppFlowy' })).toHaveAttribute('href', 'https://appflowy.com/download');
  await expect(reminder).toContainText('views added to an existing database as empty');
  await reminder.getByRole('button', { name: 'Continue' }).click();
  await waitForGridReady(page);

  await page.reload();
  const plus = DatabaseViewSelectors.addViewButton(page);

  await plus.click();
  await expect(reminder).toBeVisible();
  await expect(page.getByTestId('add-list-view-button')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(reminder).toBeHidden();
  await expect(page.getByTestId('add-list-view-button')).toBeHidden();

  await plus.click();
  await expect(page.getByTestId('add-list-view-button')).toBeVisible();
  await expect(reminder).toBeHidden();
});

test('already upgraded continues the new view action and skips future reminders', async ({ page, request }) => {
  await page.addInitScript(() => localStorage.setItem('dark-mode', 'true'));
  await signInAndWaitForApp(page, request, generateRandomEmail(), 0);
  await createDatabaseView(page, 'Grid', 0);
  await waitForGridReady(page);
  await setDesktopReminderHistory(page, 'fresh');
  const plus = DatabaseViewSelectors.addViewButton(page);
  const reminder = page.getByRole('dialog', { name: 'Update AppFlowy Desktop to see all rows' });

  await plus.click();
  await expect(page.locator('html')).toHaveAttribute('data-dark-mode', 'true');
  await reminder.getByRole('checkbox', { name: 'I already use AppFlowy Desktop 0.16.0 or later' }).check();
  await reminder.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByTestId('add-list-view-button')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.reload();
  await plus.click();
  await expect(page.getByTestId('add-list-view-button')).toBeVisible();
  await expect(reminder).toBeHidden();
});

test('mobile New view waits for confirmation before showing its layout choices', async ({ page, request }) => {
  await signInAndWaitForApp(page, request, generateRandomEmail(), 0);
  await createDatabaseView(page, 'Grid', 0);
  await waitForGridReady(page);
  await setDesktopReminderHistory(page, 'fresh');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await waitForGridReady(page);
  await page.getByTestId('database-view-pill').click();
  const sheet = page.getByTestId('mobile-sheet');
  const newView = sheet.getByRole('button', { name: 'New view' });

  await newView.click();
  const reminder = page.getByRole('dialog', { name: 'Update AppFlowy Desktop to see all rows' });

  await expect(reminder).toBeVisible();
  await reminder.getByRole('button', { name: 'Cancel' }).click();
  await expect(newView).toBeVisible();
  await newView.click();
  await reminder.getByRole('button', { name: 'Continue' }).click();
  await expect(sheet.getByRole('button', { name: 'Grid', exact: true })).toBeVisible();
});

test('cancelling a CSV batch leaves the import dialog open and sends no creation request', async ({ page, request }) => {
  await signInAndWaitForApp(page, request, generateRandomEmail(), 0);
  await setDesktopReminderHistory(page, 'fresh');
  await page.getByTestId('inline-add-page').first().click();
  await page.getByTestId('add-import-button').click();
  const imports: string[] = [];

  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/database/import/csv')) imports.push(req.url());
  });
  await page.getByTestId('import-csv-input').setInputFiles({
    name: 'sample.csv', mimeType: 'text/csv', buffer: Buffer.from('Name\nFirst row\n'),
  });
  const reminder = page.getByRole('dialog', { name: 'Update AppFlowy Desktop to see all rows' });

  await expect(reminder).toBeVisible();
  await reminder.getByRole('button', { name: 'Cancel' }).focus();
  await expect(reminder.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(reminder).toBeHidden();
  await expect(page.getByTestId('import-dialog')).toBeVisible();
  expect(imports).toEqual([]);
});

test('two tabs share the last display', async ({ page, request }) => {
  await signInAndWaitForApp(page, request, generateRandomEmail(), 0);
  await createDatabaseView(page, 'Grid', 0);
  await waitForGridReady(page);
  await page.reload();
  await waitForGridReady(page);
  await setDesktopReminderHistory(page, 'fresh');

  const second = await page.context().newPage();

  await second.goto(page.url());
  await waitForGridReady(second);
  const tabs = [page, second];
  const reminders = tabs.map((tab) => tab.getByRole('dialog', { name: 'Update AppFlowy Desktop to see all rows' }));
  const plus = tabs.map((tab) => DatabaseViewSelectors.addViewButton(tab));

  await plus[0].click();
  await reminders[0].getByRole('button', { name: 'Cancel' }).click();
  await Promise.all(plus.map((button) => button.click()));
  await expect.poll(async () => (await Promise.all(reminders.map((notice) => notice.isVisible()))).filter(Boolean).length).toBe(1);
  const winner = await reminders[0].isVisible() ? 0 : 1;

  await expect(tabs[1 - winner].getByTestId('add-list-view-button')).toBeVisible();
  await reminders[winner].getByRole('button', { name: 'Continue' }).click();
  await expect(tabs[winner].getByTestId('add-list-view-button')).toBeVisible();
});
