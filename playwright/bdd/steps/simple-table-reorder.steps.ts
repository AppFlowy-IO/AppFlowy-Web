import { expect, type Locator, type Page } from '@playwright/test';
import { createBdd, type DataTable } from 'playwright-bdd';

import { button, cell, check, open, openTableEditor, table } from '../../support/simple-table-editor';

import { test } from './simple-table-sync.steps';

const { Given, When, Then } = createBdd(test);
const widths = new WeakMap<Page, Map<string, number>>();
const roster = [
  ['Item', 'Owner', 'Due'],
  ['Launch', 'Nathan', 'Fri'],
  ['Review', 'Annie', 'Mon'],
  ['Support', 'Eva', 'Tue'],
];
const pairs = Array.from({ length: 20 }, (_, index) => {
  const label = String(index + 1).padStart(2, '0');

  return [label, 'Owner ' + label];
});

async function bounds(locator: Locator) {
  const box = await locator.boundingBox();

  if (!box) throw new Error('Missing roster control: ' + locator.toString());
  return box;
}

async function verifyRoster(page: Page, name: string, rows: string[][]) {
  await check(page, rows);
  await expect(page.locator('.simple-table')).toHaveCount(1);
  await expect(page.getByText('Before ' + name, { exact: true })).toBeVisible();
  await expect(page.getByText('After ' + name, { exact: true })).toBeVisible();
  // Keep the identity mapping alongside each verified state. A client can
  // replace a row's IDs during a move without changing the logical roster.
  const mapping = await table(page).locator('tr').evaluateAll(lines => lines.map(row => ({
    id: row.getAttribute('data-table-row'),
    cells: Array.from(row.querySelectorAll('td'), td => ({
      id: td.dataset.blockCell, value: td.textContent, width: td.getBoundingClientRect().width,
    })),
  })));

  await test.info().attach(name, {
    contentType: 'application/json', body: JSON.stringify({ viewport: page.viewportSize(), mapping }),
  });
}

const scrollTop = (page: Page) => page.locator('main').evaluate(element => element.scrollTop);

async function moveBefore(
  page: Page, axis: 'Row' | 'Column', from: number, to: number, { offscreen = false, line = 0 } = {}
) {
  const row = axis === 'Row';
  const item = (index: number) => row ? cell(page, index, line) : cell(page, line, index);
  const grip = table(page).getByRole('button', { name: axis + ' actions', exact: true });
  const indicator = table(page).locator('.simple-table-drag-preview.move');

  await item(from).hover();
  await grip.hover();
  const handle = await bounds(grip);
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;

  await page.mouse.down();
  try {
    if (offscreen) {
      const before = await scrollTop(page);

      expect(before).toBeGreaterThan(0);
      await page.mouse.move(x, 12, { steps: 12 });
      await expect(indicator).toBeVisible();
      // Keep holding the same grip. No wheel or programmatic scrolling is used here.
      await expect.poll(() => scrollTop(page)).toBe(0);
      await expect(item(to - 1)).toBeInViewport({ ratio: 1 });
      await expect(item(to)).toBeInViewport({ ratio: 1 });
    }

    const target = await bounds(item(to));

    await page.mouse.move(row ? x : target.x + 8, row ? target.y + 8 : y, { steps: 12 });
    await expect(indicator).toBeVisible();
    await expect.poll(async () => {
      const mark = await bounds(indicator);

      return Math.abs(row ? mark.y - target.y : mark.x - target.x);
    }).toBeLessThan(1);
  } finally {
    await page.mouse.up();
  }

  await expect(indicator).toHaveCount(0);
}

Given('an isolated draft contains the release roster', async ({ page, integrationsURL }) => {
  await openTableEditor(page, integrationsURL, { rows: roster, surrounding: ['Before roster', 'After roster'] }, true);
});

When('I enable its header row, center Owner and resize the roster columns', async ({ page }) => {
  await open(page, 'Row', 0, 0);
  await page.getByRole('switch', { name: 'Header row' }).check();
  await page.keyboard.press('Escape');
  await open(page, 'Column', 0, 1);
  await button(page, 'Align').hover();
  await page.getByRole('menuitemradio', { name: 'Center', exact: true }).click();
  for (const [column, delta] of [[0, -60], [1, -30]]) {
    const handle = cell(page, 3, column).locator('.simple-table-col-resize-handle');
    const box = await bounds(handle);
    const x = box.x + 1;
    const y = box.y + box.height / 2;

    await page.mouse.move(x, y);
    await page.mouse.down();
    try {
      await expect(handle).toHaveClass(/\bdragging\b/);
      await page.mouse.move(x + delta, y, { steps: 6 });
    } finally {
      await page.mouse.up();
    }
  }

  const measured = await table(page).locator('tr:first-child td').evaluateAll(cells =>
    cells.map(td => td.getBoundingClientRect().width));

  expect(measured[0]).toBeLessThan(measured[1]);
  expect(measured[1]).toBeLessThan(measured[2]);
  widths.set(page, new Map(roster[0].map((name, i) => [name, measured[i]])));
});

When('I drag the Support row above Launch', async ({ page }) => moveBefore(page, 'Row', 3, 1));
When('I drag the Due column before Item', async ({ page }) => moveBefore(page, 'Column', 2, 0));

Given('an isolated draft contains a roster below a title', async ({ page, integrationsURL }) => {
  await openTableEditor(page, integrationsURL, {
    rows: [['Releases', '', ''], ['Launch', 'Nathan', 'Fri'], ['Support', 'Eva', 'Tue']],
  }, true);
});

When('I drag the Due column before Owner below the title', async ({ page }) =>
  moveBefore(page, 'Column', 2, 1, { line: 1 }));

Then('the title still spans the roster with its columns in this order', async ({ page }, expected: DataTable) => {
  await check(page, [['Releases', '', ''], ...expected.raw()]);
  await expect(cell(page, 0, 0)).toHaveAttribute('colspan', '3');
});

Then('the release roster keeps its column layout in this order', async ({ page }, expected: DataTable) => {
  const rows = expected.raw();

  await verifyRoster(page, 'roster', rows);
  await expect(table(page)).toHaveClass(/enable-header-row/);
  await expect(table(page)).not.toHaveClass(/enable-header-column/);
  const layout = await table(page).locator('td').evaluateAll(cells => cells.map(td => ({
    width: td.getBoundingClientRect().width,
    align: getComputedStyle(td.querySelector('[data-slate-string]')!).textAlign,
  })));

  layout.forEach(({ width, align }, i) => {
    const name = rows[0][i % rows[0].length];

    expect(width).toBeCloseTo(widths.get(page)!.get(name)!, 0);
    expect(align).toMatch(name === 'Owner' ? /^center$/ : /^(left|start)$/);
  });
});

Given('an isolated draft contains a long roster with 20 numbered owner pairs', async ({ page, integrationsURL }) => {
  await page.setViewportSize({ width: 1280, height: 460 });
  await openTableEditor(page, integrationsURL, {
    rows: pairs, surrounding: ['Before long roster', 'After long roster'],
  }, true);
  await verifyRoster(page, 'long roster', pairs);
  await expect(table(page)).not.toHaveClass(/enable-header-/);
});

When('I scroll to row 19 until rows 02 and 03 are offscreen', async ({ page }) => {
  await cell(page, 18, 0).scrollIntoViewIfNeeded();
  await expect(cell(page, 18, 0)).toBeInViewport({ ratio: 1 });
  await expect(cell(page, 1, 0)).not.toBeInViewport();
  await expect(cell(page, 2, 0)).not.toBeInViewport();
});

When('I drag row 19 through the upper edge and drop it between rows 02 and 03', async ({ page }) => {
  await moveBefore(page, 'Row', 18, 2, { offscreen: true });
});

Then('the long roster has row 19 in third place with every owner still paired', async ({ page }) => {
  await verifyRoster(page, 'long roster', [...pairs.slice(0, 2), pairs[18], ...pairs.slice(2, 18), pairs[19]]);
  await expect(table(page)).not.toHaveClass(/enable-header-/);
});

Then('the roster stops scrolling after release and responds to the mouse wheel', async ({ page }) => {
  const positions = await page.locator('main').evaluate(async element => {
    const samples = [];

    for (let frame = 0; frame < 10; frame++) {
      await new Promise(requestAnimationFrame);
      samples.push(element.scrollTop);
    }

    return samples;
  });

  expect(new Set(positions).size).toBe(1);
  await page.mouse.move(150, 220);
  await page.mouse.wheel(0, 140);
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(positions[0]);
});

When('I visit another page and reopen the roster draft', async ({ page }) => {
  await page.getByRole('button', { name: 'Second page', exact: true }).click();
  await expect(page.getByText('Notes', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'First page', exact: true }).click();
  await expect(table(page)).toBeVisible();
  await page.reload();
});
