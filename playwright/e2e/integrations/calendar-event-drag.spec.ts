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

test('both resize handles start on the date being resized', async ({ page }) => {
  const event = page.locator('.fc-daygrid-event').filter({ hasText: 'Shift' });
  const day = (date: string) => page.locator('.fc-daygrid-day[data-date="2026-11-' + date + '"]');

  await expect(event).toBeInViewport({ timeout: 60_000 });
  await event.hover();
  for (const [side, date] of [['start', '03'], ['end', '05']]) {
    const handle = event.locator('.fc-event-resizer-' + side);
    const bounds = (await day(date).boundingBox())!;
    const rect = (await handle.boundingBox())!;

    expect.soft(rect.x).toBeGreaterThanOrEqual(bounds.x);
    expect.soft(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width);
  }

  const start = (await event.locator('.fc-event-resizer-start').boundingBox())!;
  const target = (await day('02').boundingBox())!;

  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, start.y + start.height / 2, { steps: 15 });
  await page.mouse.up();
  await expect(day('02').locator('.fc-event')).toHaveText('Shift');
});
