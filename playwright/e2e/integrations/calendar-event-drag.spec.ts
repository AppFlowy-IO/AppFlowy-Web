import { expect } from '@playwright/test';

import { dragCalendarEventToCell } from '../../support/dashboard-template-2-helpers';
import { fixtureHTML, test } from '../../support/integrations-server';

test.beforeEach(async ({ page, integrationsURL }) => {
  await page.route('**/calendar-drag-fixture', (route) => route.fulfill({
    contentType: 'text/html',
    body: fixtureHTML('calendar-event-drag'),
  }));
  await page.goto(new URL('/calendar-drag-fixture', integrationsURL).href);
});

test('last-week events stay clickable when month rows grow after mount', async ({ page }) => {
  const calendar = page.getByTestId('calendar-scrollport');
  const event = calendar.locator('.fc-daygrid-day[data-date="2026-11-29"] .fc-event');

  await expect(event).toBeVisible({ timeout: 60_000 });
  // The calendar measures the viewport after FullCalendar has laid out the table.
  await calendar.evaluate((node) => node.style.setProperty('--calendar-day-min-height', '180px'));
  await event.scrollIntoViewIfNeeded();
  await expect(event).toBeInViewport();
  await event.click();
  await expect(page.getByTestId('opened-date')).toHaveText('2026-11-29');
});

test('calendar drag scrolls a clipped next-week day into the widget before dropping', async ({ page }) => {
  const source = page.locator('.fc-daygrid-day[data-date="2026-11-14"] .fc-event');
  const target = page.locator('.fc-daygrid-day[data-date="2026-11-15"]');

  await expect(source).toBeInViewport({ timeout: 60_000 });
  await expect(target).not.toBeInViewport();
  await dragCalendarEventToCell(page, source, target);

  await expect(page.getByTestId('dropped-date')).toHaveText('2026-11-15');
  await expect(target.locator('.fc-event')).toHaveText(/Customer story: Hooli/);
});
