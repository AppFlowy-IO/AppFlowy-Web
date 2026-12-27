import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { check, openTableEditor, table } from '../../support/simple-table-editor';

import { test } from './simple-table-sync.steps';

const { Given, When, Then } = createBdd(test);
const title = 'Wide planning table';
const notes = Array.from({ length: 10 }, (_, i) => 'Context ' + String(i + 1).padStart(2, '0'));
const rows = [
  ['Task', 'Owner', 'Phase', 'Due', 'Cost', 'Region', 'Priority', 'Note'],
  ['Launch', 'Nathan', 'Build', 'Fri', '10', 'EU', 'P1', 'Alpha'],
  ['Review', 'Annie', 'Plan', 'Mon', '20', 'US', 'P2', 'Bravo'],
];
const bodyText = (page: Page) => page.locator('[data-slate-editor="true"] [data-slate-string]');

async function layout(page: Page) {
  return table(page).evaluate(element => {
    const outer = element.closest('main')!;
    const inner = element.querySelector('.simple-table-scroll-container')!;
    const last = element.querySelector('tr:last-child')!.getBoundingClientRect();

    return {
      id: element.closest('[data-block-type="simple_table"]')!.getAttribute('data-block-id'),
      x: inner.scrollLeft, maxX: inner.scrollWidth - inner.clientWidth,
      y: outer.scrollTop, maxY: outer.scrollHeight - outer.clientHeight,
      room: outer.getBoundingClientRect().bottom - last.bottom, height: last.height,
      widths: Array.from(element.querySelectorAll('tr:first-child > td'), td => td.getBoundingClientRect().width),
    };
  });
}

const before = new WeakMap<Page, Awaited<ReturnType<typeof layout>>>();

Given('an isolated wide planning table is followed by ten context paragraphs', async ({ page, integrationsURL }) => {
  // Keep the same short viewport for all four variants and for the reload.
  await page.setViewportSize({ width: 1100, height: 240 });
  await openTableEditor(page, integrationsURL, { rows, surrounding: [title, ...notes] }, true);
  await expect(bodyText(page)).toHaveText([title, ...rows.flat(), ...notes]);
  await page.getByText(title, { exact: true }).click();
});

When('I position the planning table so a new row {string}', async ({ page }, fit: string) => {
  const initial = await layout(page);
  const target = fit === 'fits' ? initial.height + 20 : 20;

  // Scroll the outer page through the gutter, leaving the table's own offset alone.
  await page.mouse.move(80, 100);
  await page.mouse.wheel(0, Math.round(target - initial.room));
  await expect.poll(async () => Math.abs((await layout(page)).room - target)).toBeLessThan(1);
  const current = await layout(page);

  expect(current.room >= current.height).toBe(fit === 'fits');
  expect(current.maxY - current.y).toBeGreaterThan(current.height);
});

When('I click the {string} control on the wide planning table', async ({ page }, control: string) => {
  const corner = control === 'corner';
  const button = table(page).locator(corner ? '.simple-table-add-corner-btn' : '.simple-table-add-row-btn');

  await expect(button).toBeInViewport({ ratio: 1 });
  await button.hover();
  await expect(button).toHaveCSS('opacity', '1');
  const snapshot = await layout(page);

  expect(snapshot.id).toBeTruthy();
  expect(snapshot.x).toBeGreaterThan(0);
  expect(snapshot.x).toBeLessThan(snapshot.maxX);
  before.set(page, snapshot);
  await button.click();
  await expect(table(page).locator('tr')).toHaveCount(4);
  await expect.poll(async () => {
    const { x, maxX } = await layout(page);

    return Math.abs(x - (corner ? maxX : snapshot.x));
  }).toBeLessThan(1);
});

Then('only the overflowing part of the new row scrolls into view', async ({ page }) => {
  const start = before.get(page)!;
  const end = await layout(page);

  await test.info().attach('planning table geometry', {
    contentType: 'application/json', body: JSON.stringify({ start, end, viewport: page.viewportSize() }),
  });
  expect(end.room).toBeGreaterThanOrEqual(-1);
  expect(Math.abs(end.y - start.y - Math.max(0, end.height - start.room))).toBeLessThan(1);
});

Then('the {string} addition preserves all planning entries and adds only empty cells', async ({ page }, control: string) => {
  const original = before.get(page)!;
  const expanded = control === 'corner' ? rows.map(row => [...row, '']) : rows;

  await check(page, [...expanded, expanded[0].map(() => '')]);
  await expect(page.locator('.simple-table')).toHaveCount(1);
  await expect(table(page)).not.toHaveClass(/enable-header-(row|column)/);
  await expect(bodyText(page)).toHaveText([title, ...rows.flat(), ...notes]);
  const current = await layout(page);

  expect(current.id).toBe(original.id);
  expect(current.widths.slice(0, 8)).toEqual(original.widths);
});
