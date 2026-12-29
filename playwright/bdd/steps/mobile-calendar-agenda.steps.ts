import { devices, expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import {
  assertEventExists,
  doubleClickCalendarDay,
  editEventTitle,
  generateRandomEmail,
  getToday,
  loginAndCreateCalendar,
  setupCalendarTest,
  submitEventPopover,
  waitForCalendarLoad,
} from '../../support/calendar-test-helpers';
import { RowDetailSelectors } from '../../support/selectors';

const { Given, When, Then } = createBdd();
const calendar = (page: Page) => page.locator('.mobile-calendar');
const selectedDay = (page: Page) => calendar(page).locator('[aria-pressed=true]');
const moveInput = (page: Page, name: string) => calendar(page).getByLabel(`Move ${name}`, { exact: true });

// Use the browser's timezone and calendar arithmetic, including across DST and month boundaries.
async function dateFromToday(page: Page, days: number) {
  return page.evaluate((offset) => {
    const date = new Date();

    date.setDate(date.getDate() + offset);
    return {
      label: date.toLocaleDateString(undefined, { dateStyle: 'full' }),
      value: date.toLocaleDateString('sv-SE'),
    };
  }, days);
}

Given('a mobile calendar with {string} scheduled today', async ({ page, request }, name: string) => {
  setupCalendarTest(page);
  await loginAndCreateCalendar(page, request, generateRandomEmail());
  await waitForCalendarLoad(page);
  await doubleClickCalendarDay(page, getToday());
  await editEventTitle(page, name);
  await submitEventPopover(page);
  await assertEventExists(page, name);

  // Keep the authenticated page and its recording when switching to a phone.
  const cdp = await page.context().newCDPSession(page);

  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await cdp.send('Emulation.setUserAgentOverride', { userAgent: devices['Pixel 7'].userAgent });
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    mobile: true,
    width: 390,
    height: 844,
    screenWidth: 390,
    screenHeight: 844,
    deviceScaleFactor: 2,
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(moveInput(page, name)).toHaveValue((await dateFromToday(page, 0)).value, { timeout: 45000 });
});

When('I move {string} to tomorrow in the agenda', async ({ page }, name: string) => {
  await moveInput(page, name).fill((await dateFromToday(page, 1)).value);
});

Then('the agenda shows {string} {int} day(s) from today', async ({ page }, name: string, days: number) => {
  const day = await dateFromToday(page, days);

  await expect(calendar(page).getByRole('button', { name: day.label, pressed: true })).toBeVisible();
  await expect(moveInput(page, name)).toHaveValue(day.value);
});

When('I visit the agenda row {string} and go back', async ({ page }, name: string) => {
  const start = page.url();

  await calendar(page).getByRole('button', { name }).click();
  await expect(RowDetailSelectors.modal(page).getByRole('heading', { name, exact: true })).toBeVisible();
  await RowDetailSelectors.openFullPageButton(page).click();
  await expect(page).toHaveURL(/[?&]r=/);
  await expect(calendar(page)).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(start);
  await expect(calendar(page).getByRole('button', { name })).toBeFocused();
});

When('I navigate calendar days with {string}', async ({ page }, key: string) => {
  await selectedDay(page).press(key);
});

Then('the calendar focuses the day {int} day(s) from today', async ({ page }, days: number) => {
  const day = await dateFromToday(page, days);

  await expect(calendar(page).getByRole('button', { name: day.label, pressed: true })).toBeVisible();
  await expect(selectedDay(page)).toBeFocused();
});

When('I undo the calendar move and return to today', async ({ page }) => {
  await calendar(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await calendar(page).getByRole('button', { name: 'Today', exact: true }).click();
});

When('I reload the mobile calendar', async ({ page }) => {
  await page.reload({ waitUntil: 'domcontentloaded' });
});
