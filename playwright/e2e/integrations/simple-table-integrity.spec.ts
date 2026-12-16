import { expect, Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

const initial = [
  ['Alpha', 'Beta', 'Gamma'],
  ['Delta', 'Echo', 'Fox'],
  ['Golf', 'Hat', 'Ink'],
];
const seed = {
  type: 'simple_table',
  data: {},
  children: initial.map((row) => ({
    type: 'simple_table_row',
    data: {},
    children: row.map((text) => ({
      type: 'simple_table_cell',
      data: {},
      children: [{ type: 'paragraph', data: {}, children: [{ type: 'text', children: [{ text }] }] }],
    })),
  })),
};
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
  const start = await cell(page, from[0], from[1]).boundingBox();
  const end = await cell(page, to[0], to[1]).boundingBox();

  if (!start || !end) throw new Error('Missing table endpoints');
  await page.mouse.move(start.x + 14, start.y + 17);
  await page.mouse.down();
  await page.mouse.move(end.x + 45, end.y + 17, { steps: 20 });
  await page.mouse.up();
  await expect(table(page).locator('.range-cell')).toHaveCount(
    (Math.abs(from[0] - to[0]) + 1) * (Math.abs(from[1] - to[1]) + 1)
  );
}

test.beforeEach(async ({ page, integrationsURL }, info) => {
  await page.route('**/table-test*', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('block-link') })
  );
  await page.goto(new URL('/table-test?seed=' + encodeURIComponent(JSON.stringify(seed)), integrationsURL).href);
  await expect(page.getByTestId('snapshot')).toHaveAttribute('data-ready', 'true', { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(info.project.name.endsWith('dark')));
  await check(page, initial);
});

for (const action of ['Backspace', 'Delete', 'replace', 'same row', 'single column']) {
  test('rectangle preserves unselected cells, history and reload for ' + action, async ({ page }) => {
    const from = action === 'Delete' ? [1, 0] : [0, 0];
    const to =
      action === 'same row' ? [0, 1] : action === 'single column' ? [1, 0] : action === 'Delete' ? [0, 1] : [1, 1];
    const expected = initial.map((row) => [...row]);

    for (let r = 0; r <= (action === 'same row' ? 0 : 1); r++) {
      for (let c = 0; c <= (action === 'single column' ? 0 : 1); c++) expected[r][c] = '';
    }

    await drag(page, from, to);
    if (action === 'replace') {
      await page.keyboard.type('New');
      expected[0][0] = 'New';
    } else await page.keyboard.press(action === 'Delete' ? 'Delete' : 'Backspace');

    await check(page, expected);
    await undo(page);
    await check(page, initial);
    await redo(page);
    await check(page, expected);
    await page.reload();
    await check(page, expected);
  });
}

test('copy, formatting and selection agree on the same four cells', async ({ page }) => {
  await drag(page, [0, 0], [1, 1]);
  await expect(table(page).locator('.range-cell')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
  await expect
    .poll(() =>
      cell(page, 0, 2)
        .locator('[data-slate-string]')
        .evaluate((el) => getComputedStyle(el, '::selection').backgroundColor)
    )
    .toBe('rgba(0, 0, 0, 0)');
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Alpha\tBeta\nDelta\tEcho');
  await page.keyboard.press('ControlOrMeta+b');
  await expect(table(page).locator('strong')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
  await page.keyboard.press('ControlOrMeta+b');
  await expect(table(page).locator('strong')).toHaveCount(0);
  await undo(page);
  await expect(table(page).locator('strong')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
  await page.reload();
  await expect(table(page).locator('strong')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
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
