import { expect, Page } from '@playwright/test';

import { fixtureHTML, test as base } from '../../support/integrations-server';

const initial = [
  ['Alpha', 'Beta', 'Gamma'],
  ['Delta', 'Echo', 'Fox'],
  ['Golf', 'Hat', 'Ink'],
];
const test = base.extend<{ grid: { rows: string[][]; secondTable?: boolean } }>({ grid: { rows: initial } });
const seed = (rows: string[][]) => ({
  type: 'simple_table',
  data: {},
  children: rows.map((row) => ({
    type: 'simple_table_row',
    data: {},
    children: row.map((text) => ({
      type: 'simple_table_cell',
      data: {},
      children: [{ type: 'paragraph', data: {}, children: [{ type: 'text', children: [{ text }] }] }],
    })),
  })),
});
const table = (page: Page) => page.locator('.simple-table').first();
const cell = (page: Page, r: number, c: number) => table(page).locator('tr').nth(r).locator('td').nth(c);
const undo = (page: Page) => page.keyboard.press('ControlOrMeta+z');
const redo = (page: Page) => page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y');

async function check(page: Page, expected: string[][]) {
  await expect
    .poll(() =>
      table(page)
        .locator('tr')
        .evaluateAll((rows) =>
          rows.map((row) => Array.from(row.querySelectorAll('td'), (td) => td.textContent?.replaceAll('\uFEFF', '')))
        )
    )
    .toEqual(expected);
}

async function drag(page: Page, from: number[], to: number[]) {
  const origin = cell(page, from[0], from[1]);

  await page.getByTestId('hover-controls').waitFor({ state: 'attached' });
  await origin.hover();
  const start = await origin.boundingBox();
  const end = await cell(page, to[0], to[1]).boundingBox();

  if (!start || !end) throw new Error('Missing table endpoints');
  await page.mouse.move(start.x + 14, start.y + 17);
  await page.mouse.down();
  // Wait for the browser to anchor the selection before dragging across cells.
  await expect.poll(() => origin.evaluate((td) => td.contains(window.getSelection()?.anchorNode ?? null))).toBe(true);
  await page.mouse.move(end.x + 45, end.y + 17, { steps: 20 });
  await page.mouse.up();
  await expect(table(page).locator('.range-cell')).toHaveCount(
    (Math.abs(from[0] - to[0]) + 1) * (Math.abs(from[1] - to[1]) + 1)
  );
}

test.beforeEach(async ({ page, integrationsURL, grid }, info) => {
  await page.route('**/table-test*', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('block-link') })
  );
  const content = grid.secondTable ? [seed(grid.rows), seed(grid.rows)] : seed(grid.rows);

  await page.goto(new URL('/table-test?seed=' + encodeURIComponent(JSON.stringify(content)), integrationsURL).href);
  await expect(page.getByTestId('snapshot')).toHaveAttribute('data-ready', 'true', { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(info.project.name.endsWith('dark')));
  await check(page, grid.rows);
});

for (const { name, from, to, key, expected } of [
  {
    name: 'Backspace',
    from: [0, 0],
    to: [1, 1],
    key: 'Backspace',
    expected: [['', '', 'Gamma'], ['', '', 'Fox'], initial[2]],
  },
  {
    name: 'Delete',
    from: [0, 0],
    to: [1, 1],
    key: 'Delete',
    expected: [['', '', 'Gamma'], ['', '', 'Fox'], initial[2]],
  },
  {
    name: 'reverse Delete',
    from: [1, 0],
    to: [0, 1],
    key: 'Delete',
    expected: [['', '', 'Gamma'], ['', '', 'Fox'], initial[2]],
  },
  {
    name: 'replace',
    from: [0, 0],
    to: [1, 1],
    key: null,
    expected: [['New', '', 'Gamma'], ['', '', 'Fox'], initial[2]],
  },
  {
    name: 'same row',
    from: [0, 0],
    to: [0, 1],
    key: 'Backspace',
    expected: [['', '', 'Gamma'], initial[1], initial[2]],
  },
  {
    name: 'single column',
    from: [0, 0],
    to: [1, 0],
    key: 'Backspace',
    expected: [['', 'Beta', 'Gamma'], ['', 'Echo', 'Fox'], initial[2]],
  },
]) {
  test('rectangle preserves unselected cells, history and reload for ' + name, async ({ page }) => {
    await drag(page, from, to);
    if (key) await page.keyboard.press(key);
    else await page.keyboard.type('New');

    await check(page, expected);
    await undo(page);
    await check(page, initial);
    await redo(page);
    await check(page, expected);
    await page.reload();
    await check(page, expected);
  });
}

test('selection highlights only the rectangle and clears when the caret moves', async ({ page }) => {
  await drag(page, [0, 0], [1, 1]);
  await expect(table(page).locator('.range-cell')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
  await expect
    .poll(() =>
      cell(page, 0, 2)
        .locator('[data-slate-string]')
        .evaluate((el) => getComputedStyle(el, '::selection').backgroundColor)
    )
    .toBe('rgba(0, 0, 0, 0)');
  await cell(page, 2, 2).locator('.text-content').click();
  await expect(table(page).locator('.range-cell')).toHaveCount(0);
  await expect(table(page).locator('.simple-table-cell-selected')).toHaveText(['Ink']);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(table(page).locator('.simple-table-cell-selected')).toHaveText(['Hat']);
});

test('copy excludes cells outside the rectangle in plain text and HTML', async ({ page }) => {
  await drag(page, [0, 0], [1, 1]);
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Alpha\tBeta\nDelta\tEcho');
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const html = await (await item.getType('text/html')).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');

    return Array.from(doc.querySelectorAll('tr'), (row) => Array.from(row.cells, (td) => td.textContent));
  });

  expect(copied).toEqual([
    ['Alpha', 'Beta'],
    ['Delta', 'Echo'],
  ]);
});

test('bold toggles only the selected rectangle and survives undo and reload', async ({ page }) => {
  await drag(page, [0, 0], [1, 1]);
  await page.keyboard.press('ControlOrMeta+b');
  await expect(table(page).locator('strong')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
  await page.keyboard.press('ControlOrMeta+b');
  await expect(table(page).locator('strong')).toHaveCount(0);
  await undo(page);
  await expect(table(page).locator('strong')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
  await page.reload();
  await expect(table(page).locator('strong')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
});

test.describe('paste into an empty table', () => {
  const empty = initial.map((row) => row.map(() => ''));

  test.use({ grid: { rows: empty } });

  for (const { name, start, text, expected } of [
    {
      name: 'bottom-right paste grows the table in both directions',
      start: 2,
      text: 'A\tB\nC\tD',
      expected: [
        ['', '', '', ''],
        ['', '', '', ''],
        ['', '', 'A', 'B'],
        ['', '', 'C', 'D'],
      ],
    },
    {
      name: 'blank rows retain their position between pasted values',
      start: 0,
      text: 'A\tB\n\nC\tD',
      expected: [
        ['A', 'B', ''],
        ['', '', ''],
        ['C', 'D', ''],
      ],
    },
  ]) {
    test(name, async ({ page }) => {
      await cell(page, start, start).locator('.text-content').click();
      await page.evaluate((value) => navigator.clipboard.writeText(value), text);
      await page.keyboard.press('ControlOrMeta+v');
      await check(page, expected);
      await undo(page);
      await check(page, empty);
      await redo(page);
      await check(page, expected);
      await page.reload();
      await check(page, expected);
    });
  }
});

test('paste grows both axes, preserves empty records and can be undone as one edit', async ({ page }) => {
  await cell(page, 2, 2).locator('.text-content').click();
  await page.keyboard.press('End');
  await page.evaluate(() => navigator.clipboard.writeText('A\tB\r\n\r\nC\tD\t\r\n'));
  await page.keyboard.press('ControlOrMeta+v');
  const expected = [
    ['Alpha', 'Beta', 'Gamma', '', ''],
    ['Delta', 'Echo', 'Fox', '', ''],
    ['Golf', 'Hat', 'InkA', 'B', ''],
    ['', '', '', '', ''],
    ['', '', 'C', 'D', ''],
  ];

  await check(page, expected);
  await undo(page);
  await check(page, initial);
  await redo(page);
  await check(page, expected);
  await page.reload();
  await check(page, expected);
});

for (const action of ['Delete', 'Clear contents', 'Align']) {
  test('immediate keyboard history after ' + action, async ({ page }) => {
    await page.getByTestId('hover-controls').waitFor({ state: 'attached' });
    await cell(page, 1, 1).hover();
    if (action === 'Align') {
      await expect(page.getByTestId('hover-controls')).toHaveCSS('pointer-events', 'auto');
      await page.getByTestId('drag-block').click();
      await page.getByRole('button', { name: 'Align', exact: true }).click();
      await page.getByRole('menuitemradio', { name: 'Center' }).click();
    } else {
      await page
        .locator(
          action === 'Delete'
            ? '.simple-table-col-trigger-container .simple-table-action-btn'
            : '.simple-table-row-trigger-container .simple-table-action-btn'
        )
        .click();
      await page.getByRole('button', { name: action, exact: true }).click();
    }

    const verify = async () => {
      if (action === 'Align')
        await expect(table(page).locator('td[data-table-cell-horizontal-align=center]')).toHaveCount(9);
      else
        await check(
          page,
          action === 'Delete' ? initial.map((row) => [row[0], row[2]]) : [initial[0], ['', '', ''], initial[2]]
        );
    };

    await verify();
    await undo(page);
    await check(page, initial);
    await expect(table(page).locator('td[data-table-cell-horizontal-align=center]')).toHaveCount(0);
    await redo(page);
    await verify();
    await page.reload();
    await verify();
  });
}

test('cut and paste a single column using the clipboard without touching adjacent values', async ({ page }) => {
  await drag(page, [1, 0], [0, 0]);
  await page.keyboard.press('ControlOrMeta+x');
  await check(page, [['', 'Beta', 'Gamma'], ['', 'Echo', 'Fox'], initial[2]]);
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Alpha\nDelta');
  await cell(page, 0, 0).locator('.text-content').click();
  await page.keyboard.press('ControlOrMeta+v');
  await check(page, initial);
  await page.reload();
  await check(page, initial);
});

test('ordinary text editing in one cell still respects the selected characters', async ({ page }) => {
  await cell(page, 0, 0).locator('.text-content').dblclick();
  await page.keyboard.type('Changed');
  await check(page, [['Changed', 'Beta', 'Gamma'], initial[1], initial[2]]);
});

test('copy and paste preserve spaces at cell boundaries', async ({ page }) => {
  await drag(page, [0, 0], [0, 1]);
  await page.evaluate(() => navigator.clipboard.writeText('  A\tB  '));
  await page.keyboard.press('ControlOrMeta+v');
  const values = ['  A', 'B  '];

  await check(page, [[...values, 'Gamma'], initial[1], initial[2]]);
  await drag(page, [0, 0], [0, 1]);
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('  A\tB  ');
  await drag(page, [1, 0], [1, 1]);
  await page.keyboard.press('ControlOrMeta+v');
  await check(page, [[...values, 'Gamma'], [...values, 'Fox'], initial[2]]);
});

test.describe('multiple tables', () => {
  test.use({ grid: { rows: initial, secondTable: true } });

  test('moving to another table releases the previous selection and handles Tab once', async ({ page }) => {
    await drag(page, [0, 0], [1, 1]);
    const second = page.locator('.simple-table').nth(1);

    await second.locator('td .text-content').first().click();
    await expect(table(page).locator('.simple-table-cell-selected')).toHaveCount(0);
    await expect(second.locator('.simple-table-cell-selected')).toHaveText(['Alpha']);
    await page.keyboard.press('Tab');
    await expect(second.locator('.simple-table-cell-selected')).toHaveText(['Beta']);
    await check(page, initial);
  });
});
