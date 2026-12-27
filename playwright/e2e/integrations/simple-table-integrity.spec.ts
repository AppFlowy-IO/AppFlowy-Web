import { readFileSync } from 'node:fs';

import { expect, Locator, Page } from '@playwright/test';

import { fixtureHTML, test as base } from '../../support/integrations-server';

import type * as Y from 'yjs';

const initial = [
  ['Alpha', 'Beta', 'Gamma'],
  ['Delta', 'Echo', 'Fox'],
  ['Golf', 'Hat', 'Ink'],
];

type Grid = {
  rows: string[][];
  secondTable?: boolean;
  styled?: boolean;
  linkedEcho?: boolean;
  explicitPlain?: boolean;
  rowAligns?: Record<number, string>;
  widths?: Record<number, number>;
};
const test = base.extend<{ grid: Grid; isolatedDraft: boolean }>({ grid: { rows: initial }, isolatedDraft: false });
const styledCells: Record<string, object> = {
  Delta: { row_align_override: 'center/right' },
  Echo: { bgColor: 'appflowy_them_color_tint1', align: 'Center', font_color: 'appflowy_them_color_tint2' },
  Fox: { align: 'Right' },
};
const seed = ({ rows, rowAligns, widths, styled, linkedEcho, explicitPlain }: Grid) => ({
  type: 'simple_table',
  data: {
    row_aligns: rowAligns, column_widths: widths, enable_header_row: styled, enable_header_column: styled,
    ...(styled && { column_aligns: { 0: 'Right', 1: 'left', 2: 'Center' } }),
  },
  children: rows.map((row) => ({
    type: 'simple_table_row',
    data: {},
    children: row.map((text) => ({
      type: 'simple_table_cell',
      data: styled ? styledCells[text] ?? {} : {},
      children: [
        {
          type: 'paragraph',
          data: {},
          children: [{ type: 'text', children: [(styled || linkedEcho) && text === 'Echo' ? { text, italic: true, bold: true, href: 'https://example.org/echo' } : { text, ...(explicitPlain && { bold: false }) }] }],
        },
      ],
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

async function drag(page: Page, from: number[], to: number[], fromRight = false) {
  const origin = cell(page, from[0], from[1]);

  await page.getByTestId('hover-controls').waitFor({ state: 'attached' });
  await origin.hover();
  const start = await origin.boundingBox();
  const end = await cell(page, to[0], to[1]).boundingBox();

  if (!start || !end) throw new Error('Missing table endpoints');
  await page.mouse.move(start.x + (fromRight ? start.width - 26 : 14), start.y + 17);
  await page.mouse.down();
  // Wait for the browser to anchor the selection before dragging across cells.
  await expect.poll(() => origin.evaluate((td) => td.contains(window.getSelection()?.anchorNode ?? null))).toBe(true);
  await page.mouse.move(end.x + 45, end.y + 17, { steps: 20 });
  await page.mouse.up();
  await expect(table(page).locator('.range-cell')).toHaveCount(
    (Math.abs(from[0] - to[0]) + 1) * (Math.abs(from[1] - to[1]) + 1)
  );
}

test.beforeEach(async ({ page, integrationsURL, grid, isolatedDraft }, info) => {
  await page.route('**/table-test*', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('block-link') })
  );
  const content = grid.secondTable ? [seed(grid), seed(grid)] : seed(grid);

  const url = new URL('/table-test', integrationsURL);

  url.searchParams.set('seed', JSON.stringify(content));
  if (isolatedDraft) url.searchParams.set('isolatedDraft', '1');
  await page.goto(url.href);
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

    return {
      hasFullTable: !!doc.querySelector('[data-appflowy-fragment]'),
      rows: Array.from(doc.querySelectorAll('tr'), (row) => Array.from(row.cells, (td) => td.textContent)),
    };
  });

  expect(copied.hasFullTable).toBe(false);
  expect(copied.rows).toEqual([
    ['Alpha', 'Beta'],
    ['Delta', 'Echo'],
  ]);
});

test.describe('full table clipboard', () => {
  test.use({ grid: { rows: initial, widths: { 0: 240, 1: 180 }, rowAligns: { 1: 'Center' }, styled: true } });

  test('paste as plain text keeps the copied grid as literal text inside one cell', async ({ page }) => {
    await drag(page, [2, 2], [0, 0]);
    await page.keyboard.press('ControlOrMeta+c');
    const text = initial.map(row => row.join('\t')).join('\n');

    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text);
    await cell(page, 0, 0).locator('[data-slate-string]').click();
    const offset = await cell(page, 0, 0).evaluate((td) => {
      const selection = window.getSelection();

      if (!selection?.isCollapsed || !td.contains(selection.anchorNode)) throw new Error('Expected a caret inside Alpha');

      return selection.anchorOffset;
    });

    expect(offset).toBeGreaterThan(0);
    expect(offset).toBeLessThan(initial[0][0].length);
    const pasted = 'Alpha'.slice(0, offset) + text + 'Alpha'.slice(offset);

    await page.keyboard.press('ControlOrMeta+Shift+v');
    const verify = async () => {
      await check(page, [[pasted, 'Beta', 'Gamma'], initial[1], initial[2]]);
      await expect(cell(page, 0, 0).locator('strong, em, [role=link], a, table')).toHaveCount(0);
      await expect(cell(page, 1, 1).getByRole('link')).toHaveText('Echo');
      await expect(cell(page, 0, 0)).toHaveCSS('width', '240px');
    };

    await verify();
    await undo(page);
    await check(page, initial);
    await redo(page);
    await verify();
    await page.reload();
    await verify();
  });

  test('copy all cells preserves table settings and creates independent blocks', async ({ page }) => {
    const sourceId = await cell(page, 0, 0).getAttribute('data-block-cell');
    const sourceWidth = await cell(page, 0, 0).evaluate((td) => td.clientWidth);
    const tint = await cell(page, 1, 1).evaluate((td) => td.style.backgroundColor);

    expect(tint).toBeTruthy();
    await drag(page, [2, 2], [0, 0]);
    await page.keyboard.press('ControlOrMeta+c');
    await page.getByRole('button', { name: 'Second page' }).click();
    await page.getByText('Notes', { exact: true }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+v');

    const verify = async () => {
      await check(page, initial);
      await expect(table(page)).toHaveClass(/enable-header-row/);
      await expect(table(page)).toHaveClass(/enable-header-column/);
      await expect(cell(page, 0, 0)).not.toHaveAttribute('data-block-cell', sourceId!);
      await expect.poll(() => cell(page, 0, 0).evaluate((td) => td.clientWidth)).toBe(sourceWidth);
      await expect(cell(page, 1, 1)).toHaveAttribute('data-table-cell-horizontal-align', 'center');
      await expect(cell(page, 1, 1).locator('em')).toHaveText('Echo');
      expect(await cell(page, 1, 1).evaluate((td) => td.style.backgroundColor)).toBe(tint);
    };

    await verify();
    await undo(page);
    await expect(table(page)).toHaveCount(0);
    await redo(page);
    await verify();
    await page.reload();
    await page.getByRole('button', { name: 'Second page' }).click();
    await verify();
  });
});

const desktopRows = [initial[1], initial[0], initial[2]];

// Flutter moved row 1 to 0 and reopened the Web table through protobuf. The native
// clipboard service puts its UTF-8 document in a separate HTML marker.
async function copyDesktopTable(page: Page, withInlineColor = false) {
  const desktop = JSON.parse(readFileSync(new URL('../../fixtures/editor/desktop-simple-table.json', import.meta.url), 'utf8'));

  if (withInlineColor) {
    // Desktop exports inline color in the fragment only. HTML still carries the link and emphasis.
    const echo = desktop.document.children[0].children[0].children[1].children[0];

    echo.data.delta[0].attributes.font_color = '0xffbd2162';
  }

  await writeDesktopClipboard(page, desktop);
}

async function writeDesktopClipboard(page: Page, desktop: { document: unknown; html: string }) {
  const payload = Buffer.from(JSON.stringify({ document: desktop.document })).toString('base64');
  const html = `<span data-appflowy-fragment="${payload}" style="display:none"></span>${desktop.html}`;

  await page.evaluate((value) => navigator.clipboard.write([
    new ClipboardItem({ 'text/html': new Blob([value], { type: 'text/html' }) }),
  ]), html);
}

test('Web merge returns from Desktop after protobuf reload with a formatted link', async ({ page }) => {
  const fixture = new URL('../../fixtures/editor/desktop-merged-table.json', import.meta.url);

  await writeDesktopClipboard(page, JSON.parse(readFileSync(fixture, 'utf8')));
  await page.getByRole('button', { name: 'Second page' }).click();
  await page.getByText('Notes', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+v');
  const verify = async () => {
    const anchor = cell(page, 1, 1);

    await expect(anchor).toHaveAttribute('rowspan', '2');
    await expect(anchor).toHaveAttribute('colspan', '2');
    await expect(anchor.locator('[data-slate-string]')).toHaveText(['Ana Lee', 'Plan', 'Bo', 'Sent']);
    await expect(anchor.locator('strong')).toHaveText('Ana Lee');
    await expect(anchor.getByRole('link')).toHaveText('Plan');
    await expect(page.getByTestId('snapshot')).toContainText('https://example.org/plan');
    await expect(cell(page, 2, 2)).toBeHidden();
    await expect(cell(page, 2, 3)).toHaveText('$735');
  };

  await verify();
  await page.reload();
  await page.getByRole('button', { name: 'Second page' }).click();
  await verify();
});

test('Desktop paste into existing cells keeps destination layout and rich runs', async ({ page }) => {
  const width = await cell(page, 0, 0).evaluate(td => td.clientWidth);

  await drag(page, [0, 0], [2, 2]);
  await page.keyboard.press('Backspace');
  await check(page, initial.map(row => row.map(() => '')));

  await copyDesktopTable(page);
  await drag(page, [0, 0], [2, 2]);
  await page.keyboard.press('ControlOrMeta+v');
  const verify = async () => {
    await check(page, desktopRows);
    await expect(cell(page, 0, 1).locator('strong')).toHaveText('Echo');
    await expect(cell(page, 0, 1).locator('em')).toHaveText('Echo');
    await expect(table(page)).not.toHaveClass(/enable-header/);
    await expect.poll(() => cell(page, 0, 0).evaluate(td => td.clientWidth)).toBe(width);
    expect(await cell(page, 0, 1).evaluate(td => td.style.backgroundColor)).toBe('');
    await expect(cell(page, 0, 2)).not.toHaveAttribute('data-table-cell-horizontal-align', 'right');
  };

  await verify();
  await undo(page);
  await check(page, initial.map(row => row.map(() => '')));
  await redo(page);
  await verify();
  await page.reload();
  await verify();
});

test('Desktop rich paste keeps inline color and every destination cell ID across history and reload', async ({ page }) => {
  const layout = () => table(page).locator('td').evaluateAll(cells => cells.map(td => ({
    id: td.getAttribute('data-block-cell'),
    width: td.clientWidth,
    color: td.style.backgroundColor,
    alignment: td.getAttribute('data-table-cell-horizontal-align'),
  })));
  const original = await layout();

  expect(new Set(original.map(({ id }) => id)).size).toBe(9);
  await copyDesktopTable(page, true);
  await drag(page, [2, 2], [0, 0]);
  await page.keyboard.press('ControlOrMeta+v');
  await page.mouse.move(1, 1);

  const verify = async () => {
    await check(page, desktopRows);
    await expect(cell(page, 0, 1).locator('[data-slate-string]')).toHaveCSS('color', 'rgb(189, 33, 98)');
    await expect(cell(page, 0, 1).getByRole('link')).toHaveText('Echo');
    expect(await layout()).toEqual(original);
  };

  await verify();
  await undo(page);
  await check(page, initial);
  await redo(page);
  await verify();
  await page.reload();
  await verify();
});

test('Desktop full table paste preserves layout, alignment conflicts and rich text', async ({ page }) => {
  await copyDesktopTable(page);
  await page.getByRole('button', { name: 'Second page' }).click();
  await page.getByText('Notes', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+v');
  const verify = async () => {
    await check(page, desktopRows);
    await expect(table(page)).toHaveClass(/enable-header-row/);
    await expect(table(page)).toHaveClass(/enable-header-column/);
    await expect(cell(page, 0, 0)).toHaveCSS('width', '240px');
    await expect(cell(page, 0, 1)).toHaveCSS('width', '180px');
    await expect(cell(page, 1, 0)).toHaveAttribute('data-table-cell-horizontal-align', 'right');
    await expect(cell(page, 0, 0)).toHaveAttribute('data-table-cell-horizontal-align', 'center');
    await expect(cell(page, 0, 2)).toHaveAttribute('data-table-cell-horizontal-align', 'right');
    await expect(cell(page, 2, 1)).toHaveCSS('font-weight', '700');
    expect(await cell(page, 2, 1).evaluate(td => td.style.backgroundColor)).toBeTruthy();
    expect(await cell(page, 2, 2).evaluate(td => td.style.color)).toBeTruthy();
    await expect(cell(page, 0, 1).getByRole('link')).toHaveText('Echo');
    await expect(page.getByTestId('snapshot')).toContainText('https://example.org/echo');
    expect(await cell(page, 0, 1).evaluate(td => td.style.color)).toBeTruthy();
    await expect(cell(page, 0, 1)).toHaveAttribute('data-table-cell-horizontal-align', 'center');
    await expect(cell(page, 0, 1).locator('em')).toHaveText('Echo');
    expect(await cell(page, 0, 1).evaluate(td => td.style.backgroundColor)).toBeTruthy();
  };

  await verify();
  await undo(page);
  await expect(table(page)).toHaveCount(0);
  await redo(page);
  await verify();
  await page.reload();
  await page.getByRole('button', { name: 'Second page' }).click();
  await verify();
});

test('oversized spans reject the entire paste including TSV fallback', async ({ page }) => {
  await cell(page, 0, 0).locator('[data-slate-string]').click();
  await expect(cell(page, 0, 0)).toHaveClass(/simple-table-cell-selected/);
  await page.keyboard.press('Home');
  const row = '<tr><td colspan="100">A</td><td>Z</td></tr>';
  const paste = async (html: string) => {
    await page.evaluate((html) => {
      return navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob(['A\tZ'], { type: 'text/plain' }),
      })]);
    }, html);
    await page.keyboard.press('ControlOrMeta+v');
  };

  await paste('<table>' + row.repeat(101) + '</table>');
  await check(page, initial);
  // Each table fits individually, but the combined rectangle exceeds 10,000 cells.
  await paste('<table>' + row + '</table><table>' + '<tr><td>B</td></tr>'.repeat(100) + '</table>');
  await check(page, initial);
  // A supported span at the same caret must land in column 101.
  await paste('<table>' + row + '</table>');
  await expect(cell(page, 0, 100)).toHaveText('Z');
  await expect(cell(page, 0, 0)).toHaveText('AAlpha');
  await undo(page);
  await check(page, initial);
  await page.reload();
  await check(page, initial);
});

test('rich table paste preserves links and nested marks at the caret and in adjacent cells', async ({ page }) => {
  await cell(page, 0, 0).locator('[data-slate-string]').click();
  // Keep the new link's hover popover from covering the selection during history checks.
  await page.mouse.move(20, 20);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.evaluate(() => {
    const html =
      '<div><div><table><tbody><tr><td><a href="https://example.org/a"><b>One</b></a></td><td><i>Two</i></td></tr></tbody>' +
      '<tbody><tr><td></td><td><a href="https://example.org/b"><u>Four</u></a></td></tr></tbody>' +
      '<tfoot><tr><td>Final<br><strong>Total</strong></td></tr></tfoot></table></div></div>';

    return navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }) })]);
  });
  await page.keyboard.press('ControlOrMeta+v');
  const verify = async () => {
    await check(page, [['AOnelpha', 'Two', 'Gamma'], ['', 'Four', 'Fox'], ['Final\nTotal', 'Hat', 'Ink']]);
    await expect(cell(page, 2, 0).locator('strong')).toHaveText('Total');
    await expect(cell(page, 0, 0).getByRole('link')).toHaveText('One');
    await expect(cell(page, 1, 1).getByRole('link')).toHaveText('Four');
    await expect(cell(page, 0, 0).locator('strong')).toHaveText('One');
    await expect(cell(page, 0, 1).locator('em')).toHaveText('Two');
    await expect(cell(page, 1, 1).locator('u')).toHaveText('Four');
    await expect(page.getByTestId('snapshot')).toContainText('https://example.org/a');
    await expect(page.getByTestId('snapshot')).toContainText('https://example.org/b');
  };

  await verify();
  await undo(page);
  await check(page, initial);
  await redo(page);
  await verify();
  await page.reload();
  await verify();

  // Copy just one row of rich cells into a different selected range.
  await drag(page, [0, 1], [0, 0]);
  await page.mouse.move(20, 20);
  await page.keyboard.press('ControlOrMeta+c');
  await drag(page, [2, 0], [2, 1]);
  await page.keyboard.press('ControlOrMeta+v');
  await expect(cell(page, 2, 0).getByRole('link')).toHaveText('One');
  await expect(cell(page, 2, 0).locator('strong')).toHaveText('One');
  await expect(cell(page, 2, 1).locator('em')).toHaveText('Two');
  await expect(cell(page, 2, 2)).toHaveText('Ink');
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

test.describe('table interactions', () => {
  const button = (page: Page, name: string) =>
    page.locator('.simple-table-context-menu').getByRole('button', { name, exact: true });

  async function open(page: Page, kind: string, r = 1, c = 1) {
    await cell(page, r, c).hover();
    await table(page)
      .getByRole('button', { name: kind + ' actions', exact: true })
      .click();
    await expect(page.locator('.simple-table-context-menu')).toBeVisible();
  }

  test.describe('partial merged clipboard', () => {
    const rows = Array.from({ length: 5 }, (_, r) =>
      Array.from({ length: 5 }, (_, c) => String.fromCharCode(65 + c) + (r + 1)));

    // Restoring explicit false marks triggers Yjs formatting cleanup on Undo.
    test.use({ grid: { rows, explicitPlain: true } });

    test('Desktop spans reserve covered slots in a populated grid and on a new page', async ({ page }) => {
      const html = '<table><tr><td>North</td><td rowspan="2" colspan="2">Ana<br>Plan</td>' +
        '<td>420</td></tr><tr><td>East</td><td>735</td></tr></table>';

      await page.evaluate(value => navigator.clipboard.write([
        new ClipboardItem({ 'text/html': new Blob([value], { type: 'text/html' }) }),
      ]), html);
      const ids = () => table(page).locator('td').evaluateAll(cells => cells.map(td => td.dataset.blockCell));
      const before = await ids();

      await cell(page, 1, 1).click({ position: { x: 14, y: 15 } });
      await page.keyboard.press('ControlOrMeta+v');
      await expect(cell(page, 1, 4)).toHaveText('420');
      await expect(cell(page, 2, 4)).toHaveText('735');
      await expect(cell(page, 1, 2)).toHaveAttribute('colspan', '1');
      await expect(cell(page, 3, 4)).toHaveText('E4');
      for (let cycle = 0; cycle < 2; cycle++) {
        await undo(page);
        await check(page, rows);
        await redo(page);
        await expect(cell(page, 1, 4)).toHaveText('420');
        await expect(cell(page, 2, 4)).toHaveText('735');
        await expect(cell(page, 1, 2)).toContainText('Plan');
      }

      expect(await ids()).toEqual(before);

      await page.getByRole('button', { name: 'Second page' }).click();
      await page.getByText('Notes', { exact: true }).click();
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await page.keyboard.press('ControlOrMeta+v');
      await expect(cell(page, 0, 1)).toHaveAttribute('rowspan', '2');
      await expect(cell(page, 0, 1)).toHaveAttribute('colspan', '2');
      await expect(cell(page, 1, 2)).toBeHidden();
      await expect(cell(page, 1, 3)).toHaveText('735');
    });
  });

  test.describe('copying across a merged link', () => {
    const rows = [['Region', 'Lead', 'Status', 'Budget'], ['North', 'Ana', 'Echo', '420'],
      ['East', 'Bo', 'Sent', '735'], ['South', 'Cam', 'Final', '980']];

    test.use({ grid: { rows, linkedEcho: true } });

    test('keeps line breaks and excludes the link when only covered cells are selected', async ({ page }) => {
      await drag(page, [1, 1], [2, 2]);
      await open(page, 'Cell', 2, 2);
      await button(page, 'Merge cells').click();
      await expect(cell(page, 1, 1)).toHaveAttribute('rowspan', '2');
      const copy = async (from: number[], to: number[], expected: string) => {
        await cell(page, 0, 3).click({ position: { x: 18, y: 15 } });
        await drag(page, from, to);
        // Dragging across the anchor briefly selects a 2×2 area, also four cells.
        await expect(cell(page, to[0], to[1])).toHaveClass(/range-cell/);
        await page.keyboard.press('ControlOrMeta+c');
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
        return page.evaluate(async () => (await (await navigator.clipboard.read())[0].getType('text/html')).text());
      };

      const included = await copy([1, 0], [2, 3], 'North\tAna\nEcho\nBo\nSent\t\t420\nEast\t\t\t735');

      expect(included).toContain('data-appflowy-table-range');
      expect(included).toContain('https://example.org/echo');
      expect(included.match(/<br>/g)).toHaveLength(3);
      expect(included).not.toContain('data-appflowy-fragment');
      const excluded = await copy([0, 2], [3, 2], 'Status\n\n\nFinal');

      expect(excluded).toContain('Final');
      expect(excluded).not.toContain('https://example.org/echo');
      expect(excluded).not.toContain('data-appflowy-fragment');
    });
  });

  test('Clear contents uses the highlighted rectangle as one undo step', async ({ page }) => {
    await drag(page, [1, 1], [0, 0]);
    await open(page, 'Cell', 0, 0);
    await expect(table(page).locator('.range-cell')).toHaveCount(4);
    await button(page, 'Clear contents').click();
    const cleared = [['', '', 'Gamma'], ['', '', 'Fox'], initial[2]];

    await check(page, cleared);
    await undo(page);
    await check(page, initial);
    await redo(page);
    await check(page, cleared);
    await page.reload();
    await check(page, cleared);
  });

  test.describe('merged cell boundaries', () => {
    const rows = [...initial.map((row, i) => [...row, 'Right' + i]), ['South', 'Cam', 'Final', 'End']];

    test.use({ grid: { rows, widths: { 1: 205, 2: 165 } } });
    test.beforeEach(async ({ page }) => {
      await drag(page, [1, 1], [2, 2]);
      await open(page, 'Cell', 2, 2);
      await button(page, 'Merge cells').click();
      await expect(cell(page, 1, 1)).toHaveAttribute('rowspan', '2');
    });

    test('Clear contents keeps the mixed rectangle when merge is unavailable', async ({ page }) => {
      await drag(page, [1, 0], [2, 3]);
      await open(page, 'Cell', 2, 3);
      await expect(table(page).locator('.range-cell')).toHaveCount(8);
      await expect.poll(() => cell(page, 1, 1).evaluate(td => getComputedStyle(td, '::after').borderBottomWidth))
        .toBe('2px');
      await expect(button(page, 'Merge cells')).toHaveCount(0);
      await button(page, 'Clear contents').click();
      await check(page, [rows[0], ['', '', '', ''], ['', '', '', ''], rows[3]]);
      await expect(cell(page, 1, 1)).toHaveAttribute('rowspan', '2');
    });

    for (const edit of ['Delete', 'typing', 'paste']) {
      test('a clipped rectangle focuses its first visible cell after ' + edit, async ({ page }) => {
        await drag(page, [1, 3], [3, 2]);
        await expect(cell(page, 3, 2)).toHaveClass(/range-cell/);
        if (edit === 'paste') {
          // The first value lands in a covered slot and must stay blank.
          await page.evaluate(() => navigator.clipboard.writeText('\tA'));
          await page.keyboard.press('ControlOrMeta+v');
        } else if (edit === 'typing') {
          await page.keyboard.type('A');
        } else {
          await page.keyboard.press('Delete');
        }

        await expect(cell(page, 1, 3)).toHaveClass(/simple-table-cell-selected/);
        await expect.poll(() => cell(page, 1, 3).evaluate(td => td.contains(window.getSelection()?.anchorNode ?? null)))
          .toBe(true);
        await page.keyboard.type('Z');
        await expect(cell(page, 1, 3)).toHaveText(edit === 'Delete' ? 'Z' : 'AZ');
        await expect(cell(page, 1, 1)).toHaveAttribute('colspan', '2');
        await expect(cell(page, 1, 1).locator('[data-slate-string]')).toHaveText(['Echo', 'Fox', 'Hat', 'Ink']);
      });
    }

    test('a merged cell paints the right edge of a selection spanning its columns', async ({ page }) => {
      await drag(page, [0, 0], [3, 2]);
      await expect.poll(() => cell(page, 1, 1).evaluate(td => getComputedStyle(td, '::after').borderRightWidth))
        .toBe('2px');
    });

    test('editing the last paragraph survives reload and unmerges into its original cell', async ({ page }) => {
      const anchor = cell(page, 1, 1);
      const lines = anchor.locator('[data-slate-string]');
      const edited = ['Echo', 'Fox', 'Hat', 'Ink!'];

      await lines.last().click();
      await page.keyboard.press('End');
      await page.keyboard.type('!');
      await expect(lines).toHaveText(edited);
      await expect(anchor).toHaveClass(/simple-table-cell-selected/);
      await page.reload();
      await expect(lines).toHaveText(edited);
      await open(page, 'Cell', 1, 1);
      await button(page, 'Unmerge cells').click();
      await check(page, rows.map((row, r) => row.map((text, c) => r === 2 && c === 2 ? 'Ink!' : text)));
      await undo(page);
      await expect(lines).toHaveText(edited);
    });

    test('arrows enter all merge edges and Tab continues along the entry row', async ({ page }) => {
      const caretIn = (r: number, c: number) =>
        expect.poll(() => cell(page, r, c).evaluate(td => td.contains(window.getSelection()?.anchorNode ?? null))).toBe(true);

      for (const [r, c, key] of [[3, 2, 'ArrowUp'], [0, 2, 'ArrowDown'], [2, 3, 'ArrowLeft'], [2, 0, 'ArrowRight']] as const) {
        const source = cell(page, r, c);

        await source.click({ position: { x: 14, y: 16 } });
        await expect(source).toHaveClass(/simple-table-cell-selected/);
        await caretIn(r, c);
        await page.keyboard.press(key === 'ArrowRight' ? 'End' : 'Home');
        await page.keyboard.press(key);
        await caretIn(1, 1);
      }

      await page.keyboard.press('ArrowRight');
      await expect.poll(() => page.evaluate(() => window.getSelection()?.anchorOffset)).toBe(1);
      await page.keyboard.press('Tab');
      await caretIn(2, 3);
      await page.keyboard.press('Shift+Tab');
      await caretIn(1, 1);
      await page.keyboard.press('Shift+Tab');
      await caretIn(2, 0);
      await page.keyboard.press('Tab');
      await caretIn(1, 1);
      await cell(page, 1, 1).locator('[data-slate-string]').last().click();
      await caretIn(1, 1);
      await page.keyboard.press('Tab');
      await caretIn(2, 3);
      await page.keyboard.press('Tab');
      await caretIn(3, 0);

      await cell(page, 1, 3).click();
      await page.keyboard.press('Shift+Tab');
      await caretIn(1, 1);
      await page.keyboard.press('ArrowDown');
      await caretIn(3, 1);
    });

    for (const axis of ['Row', 'Column']) {
      test('shared ' + axis + ' actions protect populated members and clear covered cells in place', async ({ page }) => {
        const row = axis === 'Row';
        const ids = () => table(page).locator('td').evaluateAll(tds => tds.map(td => td.dataset.blockCell));
        const before = await ids();

        await open(page, axis, 1, 1);
        await expect(button(page, 'Delete')).toBeDisabled();
        await expect(page.getByText('Unmerge cells and move any text you want to keep before deleting.')).toBeVisible();
        await page.keyboard.press('Escape');
        await open(page, axis, row ? 2 : 0, row ? 0 : 2);
        await expect(button(page, 'Delete')).toBeDisabled();
        await button(page, 'Clear contents').click();
        await expect(cell(page, row ? 2 : 0, row ? 0 : 2).locator('[data-slate-string]')).toHaveCount(0);
        await expect(cell(page, 1, 1)).toHaveAttribute('rowspan', '2');
        await expect(cell(page, 1, 1)).toHaveAttribute('colspan', '2');
        expect(await ids()).toEqual(before);
        await undo(page);
        await expect(cell(page, row ? 2 : 0, row ? 0 : 2)).toHaveText(row ? 'Golf' : 'Gamma');
      });
    }

    test.describe('isolated draft', () => {
      test.use({ isolatedDraft: true });
      test('column outline matches the single column deleted from a merged cell', async ({ page }) => {
        const bounds = await cell(page, 0, 1).boundingBox();

        await open(page, 'Column', 1, 1);
        const outline = table(page).locator('.simple-table-menu-selection.column');

        await expect.poll(async () => (await outline.boundingBox())?.width).toBe(bounds?.width);
        await expect.poll(async () => (await outline.boundingBox())?.x).toBeCloseTo(bounds!.x, 0);
        await button(page, 'Delete').click();
        await expect(table(page).locator('tr').first().locator('td')).toHaveText(['Alpha', 'Gamma', 'Right0']);
        await undo(page);
        await expect(cell(page, 1, 1)).toHaveAttribute('colspan', '2');
      });
    });
  });

  for (const empty of [false, true]) {
    test.describe('Cell actions merge ' + (empty ? 'empty' : 'populated'), () => {
      const rows = empty ? initial.map(row => row.map(() => '')) : initial;

      test.use({ grid: { rows } });
      test('offers merge only in Cell actions and outlines the whole result', async ({ page }) => {
        await drag(page, [0, 0], [1, 1]);
        const toolbar = page.getByTestId('selection-toolbar');

        await expect(toolbar).toHaveCSS('opacity', '1');
        await expect(toolbar.getByTestId('toolbar-bold-button')).toBeVisible();
        await expect(toolbar.getByRole('button', { name: 'Merge cells', exact: true })).toHaveCount(0);
        await open(page, 'Cell', 1, 1);
        await button(page, 'Merge cells').click();
        const anchor = cell(page, 0, 0);

        await expect(anchor).toHaveAttribute('rowspan', '2');
        await expect(anchor).toHaveAttribute('colspan', '2');
        await expect(cell(page, 1, 1)).toBeHidden();
        if (!empty) await expect(anchor.locator('[data-slate-string]')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
        await undo(page);
        await check(page, rows);
        await redo(page);
        await expect(cell(page, 1, 1)).toBeHidden();
        await open(page, 'Cell', 0, 0);
        const outline = table(page).locator('.simple-table-menu-selection.cell');

        await expect.poll(async () => (await outline.boundingBox())?.height).toBe((await anchor.boundingBox())?.height);
        await button(page, 'Unmerge cells').click();
        await expect(cell(page, 1, 1)).toBeVisible();
      });
    });
  }

  for (const operation of ['Delete', 'Duplicate', 'Insert']) {
    test.describe('structural merge', () => {
      test.use({ grid: { rows: initial, styled: true }, isolatedDraft: operation === 'Delete' });

      for (const axis of ['Row', 'Column']) {
        const row = axis === 'Row';
        const action = operation === 'Insert' ? (row ? 'Insert below' : 'Insert right') : operation;

        test(axis + ' ' + action + ' preserves merged content through history and reload', async ({ page }) => {
          const anchor = cell(page, 0, 0);
          const size = action === 'Delete' ? 1 : 3;
          const survivor = await cell(page, row ? 1 : 0, row ? 0 : 1).getAttribute('data-block-cell');

          // The first column is right aligned, with its Cell actions button on the left.
          await drag(page, [0, 0], [1, 1], true);
          await open(page, 'Cell', 0, 0);
          await button(page, 'Merge cells').click();
          await expect(anchor).toHaveAttribute('rowspan', '2');
          await open(page, axis, row ? 0 : 2, row ? 2 : 0);
          await button(page, action).click();

          const verify = async (extent: number) => {
            await expect(anchor).toHaveAttribute('rowspan', String(row ? extent : 2));
            await expect(anchor).toHaveAttribute('colspan', String(row ? 2 : extent));
            await expect(anchor.locator('[data-slate-string]')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
            await expect(table(page).getByRole('link')).toHaveText('Echo');
            await expect(anchor.locator('em')).toHaveText('Echo');
            await expect(page.getByTestId('snapshot')).toContainText('https://example.org/echo');
            await expect(cell(page, row ? extent : 2, row ? 2 : extent)).toHaveText('Ink');
            if (extent === 1) await expect(anchor).toHaveAttribute('data-block-cell', survivor!);
          };

          await verify(size);
          await undo(page);
          await verify(2);
          await redo(page);
          await verify(size);
          await page.reload();
          await verify(size);
        });
      }
    });
  }

  for (const [r, c] of [[0, 1], [1, 0]]) {
    test('merge cells along one axis ending at ' + r + ',' + c, async ({ page }) => {
      await drag(page, [0, 0], [r, c]);
      await open(page, 'Cell', r, c);
      await page.getByRole('button', { name: 'Merge cells', exact: true }).click();
      const first = cell(page, 0, 0);

      await expect(first).toHaveAttribute('rowspan', String(r + 1));
      await expect(first).toHaveAttribute('colspan', String(c + 1));
      await expect(cell(page, r, c)).toBeHidden();
      await first.locator('[data-slate-string]').first().click();
      await page.keyboard.press('Tab');
      await page.keyboard.type('!');
      await expect(cell(page, 0, c + 1)).toHaveText('!' + initial[0][c + 1]);
    });
  }

  test('copying a merged table preserves the span on a new page', async ({ page }) => {
    await drag(page, [0, 0], [1, 1]);
    await open(page, 'Cell', 1, 1);
    await page.getByRole('button', { name: 'Merge cells', exact: true }).click();
    await expect(cell(page, 1, 1)).toBeHidden();
    await drag(page, [2, 2], [0, 0]);
    await page.keyboard.press('ControlOrMeta+c');
    const html = await page.evaluate(async () => (await (await navigator.clipboard.read())[0].getType('text/html')).text());

    expect(html).toContain('rowspan="2"');
    expect(html).toContain('colspan="2"');
    await page.getByRole('button', { name: 'Second page' }).click();
    await page.getByText('Notes', { exact: true }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(cell(page, 0, 0)).toHaveAttribute('rowspan', '2');
    await expect(cell(page, 0, 0)).toHaveAttribute('colspan', '2');
    await expect(cell(page, 1, 1)).toBeHidden();
    await expect(cell(page, 0, 0).locator('[data-slate-string]')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
  });

  test('Cell actions keeps the full merge selection until dismissal or merge', async ({ page }) => {
    const selected = table(page).locator('.range-cell');
    const outline = table(page).locator('.simple-table-menu-selection.cell');
    const selectionStyle = () => selected.evaluateAll(cells => cells.map(td => {
      const style = getComputedStyle(td, '::after');

      return [td.getAttribute('data-block-cell'), style.backgroundColor, style.borderWidth];
    }));

    await drag(page, [1, 1], [0, 0]);
    const before = await selectionStyle();

    await open(page, 'Cell', 1, 0);
    await expect(button(page, 'Merge cells')).toBeVisible();
    await expect.poll(selectionStyle).toEqual(before);
    await expect(outline).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(selected).toHaveCount(0);

    await drag(page, [0, 0], [1, 1]);
    await open(page, 'Cell', 2, 2);
    await expect(button(page, 'Merge cells')).toHaveCount(0);
    await expect(outline).toBeVisible();
    await expect(selected).toHaveCount(0);
    await page.keyboard.press('Escape');

    await drag(page, [0, 0], [1, 1]);
    await open(page, 'Cell', 1, 1);
    await expect.poll(selectionStyle).toEqual(before);
    await button(page, 'Merge cells').click();
    await expect(selected).toHaveCount(0);
    await expect(cell(page, 0, 0).locator('[data-slate-string]')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
  });

  test('reverse merge and unmerge preserve cell identities, content and history', async ({ page }) => {
    const ids = () => table(page).locator('td').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-block-cell')));
    const original = await ids();
    const anchor = cell(page, 0, 0);
    const verify = async () => {
      await expect(anchor).toHaveAttribute('rowspan', '2');
      await expect(anchor).toHaveAttribute('colspan', '2');
      await expect(anchor.locator('[data-slate-string]')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
      await expect(cell(page, 1, 1)).toBeHidden();
      await expect(cell(page, 0, 2)).toHaveText('Gamma');
      expect(await ids()).toEqual(original);
    };

    await drag(page, [1, 1], [0, 0]);
    await open(page, 'Cell', 0, 0);
    await page.getByRole('button', { name: 'Merge cells', exact: true }).click();
    await verify();
    await undo(page);
    await check(page, initial);
    await redo(page);
    await verify();
    await page.reload();
    await verify();
    await open(page, 'Cell', 0, 0);
    await page.getByRole('button', { name: 'Unmerge cells', exact: true }).click();
    await expect(anchor).toHaveAttribute('rowspan', '1');
    await expect(cell(page, 1, 1)).toBeVisible();
    await check(page, initial);
    expect(await ids()).toEqual(original);
    await undo(page);
    await verify();
  });

  async function pull(page: Page, selector: string, dx: number, dy: number, cancel = false) {
    const handle = table(page).locator(selector);

    await handle.hover();
    const rect = await handle.boundingBox();

    if (!rect) throw Error('Missing handle');
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 20 });
    await expect(table(page).locator('.simple-table-drag-preview')).toBeVisible();
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(table(page).locator('.simple-table-drag-preview')).toHaveCount(0);
    await expect(page.locator('.simple-table-context-menu')).toHaveCount(0);
  }

  for (const kind of ['Row', 'Column']) {
    test('an incoming move cancels Delete in an open ' + kind + ' menu', async ({ page }) => {
      await open(page, kind, 0, 0);
      // Replay the child-array event from an older build after the menu captured its target.
      await page.evaluate((axis) => {
        const doc = (window as unknown as { __TEST_DOC__: Y.Doc }).__TEST_DOC__;
        const document = doc.getMap('data').get('document') as Y.Map<unknown>;
        const blocks = document.get('blocks') as Y.Map<Y.Map<string>>;
        const meta = document.get('meta') as Y.Map<Y.Map<Y.Array<string>>>;
        const children = meta.get('children_map')!;
        const type = axis === 'Row' ? 'simple_table' : 'simple_table_row';

        doc.transact(() => {
          for (const block of blocks.values()) {
            if (block.get('ty') !== type) continue;
            const childKey = block.get('children');

            if (!childKey) throw new Error('Missing table child key');
            const order = children.get(childKey)!;
            const last = order.get(2);

            order.delete(2);
            order.insert(0, [last]);
          }
        }, 'remote');
      }, kind);
      const moved = kind === 'Row' ? [initial[2], initial[0], initial[1]] : initial.map(([a, b, c]) => [c, a, b]);

      await check(page, moved);
      await button(page, 'Delete').click();
      await expect(page.locator('.simple-table-context-menu')).toHaveCount(0);
      await page.reload();
      await check(page, moved);
      await open(page, kind, 0, 0);
      await button(page, 'Delete').click();
      await check(page, kind === 'Row' ? moved.slice(1) : moved.map((row) => row.slice(1)));
    });

    test('shared ' + kind + ' grip opens the menu without permitting a move', async ({ page }) => {
      await cell(page, 0, 0).hover();
      const grip = table(page).getByRole('button', { name: kind + ' actions', exact: true });

      await expect(grip).toHaveCSS('cursor', 'pointer');
      await grip.hover();
      await page.mouse.down();
      await cell(page, 2, 2).hover();
      await expect(table(page).locator('.simple-table-drag-preview')).toHaveCount(0);
      await page.mouse.up();
      await check(page, initial);
      await open(page, kind, 0, 0);
      await expect(button(page, 'Delete')).toBeEnabled();
    });
  }

  test.describe('isolated draft', () => {
    test.use({ isolatedDraft: true });
    for (const row of [true, false]) {
      test('reorder ' + (row ? 'row' : 'column') + ' keeps IDs and supports immediate history', async ({ page }) => {
        const source = cell(page, 0, 0);
        const id = await source.getAttribute('data-block-cell');

        await source.hover();
        await pull(
          page,
          row ? '.simple-table-row-trigger-container button' : '.simple-table-col-trigger-container button',
          row ? 0 : 340,
          row ? 84 : 0
        );
        const expected = row ? [initial[1], initial[2], initial[0]] : initial.map(([a, b, c]) => [b, c, a]);

        await check(page, expected);
        await expect(cell(page, row ? 2 : 0, row ? 0 : 2)).toHaveAttribute('data-block-cell', id!);
        await undo(page);
        await check(page, initial);
        await redo(page);
        await check(page, expected);
        await page.reload();
        await check(page, expected);
      });
    }
  });

  test('corner button explains both gestures and adds one row and column on click', async ({ page }) => {
    await cell(page, 2, 2).hover();
    const corner = table(page).getByRole('button', { name: 'Click to add a new row and column' });

    await corner.hover();
    await expect(corner).toHaveCSS('cursor', 'nwse-resize');
    await expect(corner.locator('svg')).toBeVisible();
    await expect(page.getByRole('tooltip')).toHaveText(
      'Drag to add or remove rows and columns together. Click to add one of each.'
    );
    await corner.click();
    await expect(page.getByRole('tooltip')).toBeHidden();
    await check(page, [...initial.map((row) => [...row, '']), ['', '', '', '']]);
    await undo(page);
    await check(page, initial);
  });

  test('Escape before moving cancels the corner click and allows the next click', async ({ page }) => {
    await cell(page, 2, 2).hover();
    const corner = table(page).locator('.simple-table-add-corner-btn');

    await corner.hover();
    await page.mouse.down();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await check(page, initial);
    await corner.click();
    await check(page, [...initial.map((row) => [...row, '']), ['', '', '', '']]);
  });

  test('corner expands and shrinks only empty edges in one history step', async ({ page }) => {
    const handle = '.simple-table-add-corner-btn';
    const expanded = [...initial.map((row) => [...row, '', '']), Array(5).fill(''), Array(5).fill('')];

    await cell(page, 2, 2).hover();
    await pull(page, handle, 320, 73);
    await check(page, expanded);
    await undo(page);
    await check(page, initial);
    await redo(page);
    await check(page, expanded);
    await pull(page, handle, -480, -110);
    await check(page, initial);
    await undo(page);
    await check(page, expanded);
    await redo(page);
    await page.reload();
    await check(page, initial);
  });

  test('add bars resize independently and Escape cancels a drag', async ({ page }) => {
    await cell(page, 1, 1).hover();
    await pull(page, '.simple-table-add-row-btn', 0, 75, true);
    await check(page, initial);
    await pull(page, '.simple-table-add-row-btn', 0, 75);
    const taller = [...initial, ['', '', ''], ['', '', '']];

    await check(page, taller);
    await pull(page, '.simple-table-add-col-btn', 160, 0);
    await check(
      page,
      taller.map((row) => [...row, ''])
    );
    await pull(page, '.simple-table-add-row-btn', 0, -74);
    await check(
      page,
      initial.map((row) => [...row, ''])
    );
    await pull(page, '.simple-table-add-col-btn', -160, 0);
    await check(page, initial);
  });

  for (const kind of ['Row', 'Column']) {
    test('Cell switches directly to ' + kind + ' without stacking menus', async ({ page }) => {
      await open(page, 'Cell');
      await expect(button(page, 'Cell background color')).toBeVisible();
      if (kind === 'Row') {
        await button(page, 'Align').hover();
        await expect(page.getByRole('menuitemradio', { name: 'Left' })).toBeVisible();
      }

      await table(page).getByRole('button', { name: kind + ' actions' }).click();
      await expect(button(page, kind === 'Row' ? 'Insert above' : 'Insert left')).toBeVisible();
      await expect(page.locator('.simple-table-context-menu')).toHaveCount(1);
      await expect(page.getByRole('menuitemradio')).toHaveCount(0);
      await expect(button(page, 'Cell background color')).toHaveCount(0);
      await expect(table(page).locator('.simple-table-menu-selection.cell')).toHaveCount(0);
      await expect(table(page).locator('.simple-table-menu-selection.' + kind.toLowerCase())).toBeVisible();
      await button(page, 'Clear contents').click();
      await check(page, initial.map((row, r) => row.map((text, c) => ((kind === 'Row' ? r : c) === 1 ? '' : text))));
    });
  }

  for (const kind of ['Cell', 'Row', 'Column']) {
    test(kind + ' actions release a previous cell selection', async ({ page }) => {
      const selected = table(page).locator('.simple-table-cell-selected');
      const outline = table(page).locator('.simple-table-menu-selection:visible');

      await cell(page, 2, 0).locator('[data-slate-string]').click();
      await expect(selected).toHaveText(['Golf']);
      await open(page, kind, 0, 1);
      await expect(selected).toHaveCount(0, { timeout: 3000 });
      await expect(outline).toHaveCount(1);
      await expect(outline).toHaveClass(new RegExp(kind.toLowerCase()));
      await page.keyboard.press('Escape');
      await expect(outline).toHaveCount(0);
      await expect(selected).toHaveCount(0);
      await cell(page, 1, 2).locator('[data-slate-string]').click();
      await expect(selected).toHaveText(['Fox']);
    });
  }

  test('column actions release a dragged range without changing the cells', async ({ page }) => {
    await drag(page, [1, 0], [2, 1]);
    await open(page, 'Column', 0, 2);
    await expect(table(page).locator('.range-cell')).toHaveCount(0, { timeout: 3000 });
    await expect(table(page).locator('.simple-table-menu-selection.column')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(table(page).locator('.simple-table-cell-selected')).toHaveCount(0);
    await check(page, initial);
  });

  for (const multiple of [false, true]) {
    test('floating Text Color releases its highlight in ' + (multiple ? 'a range' : 'one cell'), async ({ page }) => {
      const target = cell(page, 1, 0);
      const toolbar = page.getByTestId('selection-toolbar');

      await open(page, 'Cell', 1, 0);
      await button(page, 'Cell background color').click();
      await page.getByRole('menuitemradio', { name: 'Purple' }).click();
      const background = await target.evaluate((td) => td.style.backgroundColor);

      expect(background).toBeTruthy();
      if (multiple) await drag(page, [1, 0], [1, 1]);
      else await target.locator('[data-slate-string]').dblclick();

      await expect(toolbar).toHaveCSS('opacity', '1');
      await toolbar.getByRole('button', { name: 'Text Color', exact: true }).click();
      const olive = page.getByRole('button', { name: 'Olive', exact: true });

      const ink = await olive.locator('span').evaluate((swatch) => getComputedStyle(swatch).color);

      await olive.click();
      await expect(olive).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('Escape');
      await cell(page, 2, 0).click();

      const verify = async () => {
        await expect(table(page).locator('.range-cell')).toHaveCount(0);
        await expect(table(page).locator('.text-color')).toHaveCount(multiple ? 2 : 1);
        for (const col of multiple ? [0, 1] : [0]) {
          const leaf = cell(page, 1, col).locator('.text-color');

          await expect(leaf).toHaveCSS('color', ink);
          await expect(leaf).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        }

        expect(await target.evaluate((td) => td.style.backgroundColor)).toBe(background);
      };

      await verify();
      await page.reload();
      await verify();
    });
  }

  test('floating Align stays visible and disabled in cells and works in a paragraph', async ({ page }) => {
    const toolbar = page.getByTestId('selection-toolbar');
    const align = toolbar.getByRole('button', { name: 'Align', exact: true });

    await cell(page, 1, 1).locator('[data-slate-string]').dblclick();
    await expect(toolbar).toHaveCSS('opacity', '1');
    await expect(align).toBeVisible();
    await expect(align).toBeDisabled();
    await expect(toolbar.getByRole('button', { name: 'Bold', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Second page' }).click();
    await page.locator('[data-slate-string]').filter({ hasText: 'Notes' }).first().dblclick();
    await expect(toolbar).toHaveCSS('opacity', '1');
    await expect(align).toBeEnabled();
    await align.click();
    await page.getByRole('button', { name: 'Center', exact: true }).click();
    await expect(page.locator('[data-slate-string]').first()).toHaveCSS('text-align', 'center');
  });

  test('Merge and Unmerge have distinct icons matching the Cell actions stroke and size', async ({ page }) => {
    const metrics = (icon: Locator) => icon.evaluate((svg: SVGSVGElement) => {
      const style = getComputedStyle(svg);
      const stroke = getComputedStyle(svg.querySelector('path')!).strokeWidth;

      return {
        width: style.width,
        height: style.height,
        stroke: Number.parseFloat(stroke) * Number.parseFloat(style.width) / svg.viewBox.baseVal.width,
        color: style.color,
      };
    });
    const checkIcon = async (label: string) => {
      const icon = button(page, label).locator('svg');

      await expect(icon).toBeVisible();
      expect(await metrics(icon)).toEqual(await metrics(button(page, 'Text color').locator('svg').first()));
      return icon.locator('path').evaluateAll(paths => paths.map(path => path.getAttribute('d')));
    };

    await drag(page, [1, 0], [1, 1]);
    await open(page, 'Cell', 1, 1);
    const merge = await checkIcon('Merge cells');

    await button(page, 'Merge cells').click();
    await expect(cell(page, 1, 1)).toBeHidden();
    await open(page, 'Cell', 1, 0);
    expect(await checkIcon('Unmerge cells')).not.toEqual(merge);
  });

  test('cell actions reuse the toolbar color icons and keep the eraser compact', async ({ page }) => {
    await cell(page, 1, 1).locator('[data-slate-string]').dblclick();
    const toolbar = page.getByTestId('selection-toolbar');
    const paths = (icon: Locator) =>
      icon.locator('path').evaluateAll((nodes) => nodes.map((path) => path.getAttribute('d')));

    await expect(toolbar).toHaveCSS('opacity', '1');
    const text = await paths(toolbar.getByTestId('text-color-button'));
    const background = await paths(toolbar.getByTestId('bg-color-button'));

    expect(text.length).toBeGreaterThan(0);
    expect(background.length).toBeGreaterThan(0);
    expect(text).not.toEqual(background);
    await open(page, 'Cell');
    const eraser = button(page, 'Clear contents').locator('.simple-table-menu-icon');

    await expect(eraser).toHaveCSS('width', '20px');
    await expect(eraser).toHaveCSS('mask-size', '16px');
    for (const [label, expected] of [['Text color', text], ['Cell background color', background]] as const) {
      const icon = button(page, label).locator('svg').first();

      await expect(icon).toBeVisible();
      await expect(icon).toHaveCSS('width', '20px');
      await expect(icon).toHaveCSS('height', '20px');
      expect(await paths(icon)).toEqual(expected);
    }
  });

  test('cell actions outline only the target until dismissal', async ({ page }) => {
    const target = cell(page, 1, 1);
    const outline = table(page).locator('.simple-table-menu-selection.cell');

    await open(page, 'Cell');
    await expect(outline).toBeVisible();
    await expect(outline).toHaveCSS('border-width', '2px');
    await expect(outline).toHaveCSS('pointer-events', 'none');
    await expect.poll(() => outline.boundingBox()).toEqual(await target.boundingBox());
    await button(page, 'Align').hover();
    await expect(page.getByRole('menuitemradio', { name: 'Left' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitemradio')).toHaveCount(0);
    await expect(button(page, 'Align')).toBeFocused();
    await expect(outline).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(outline).toHaveCount(0);
    await open(page, 'Cell', 0, 2);
    await expect.poll(() => outline.boundingBox()).toEqual(await cell(page, 0, 2).boundingBox());
    await page.getByRole('heading', { name: 'Design Backlog' }).click();
    await expect(outline).toHaveCount(0);
  });

  test('Align checks and focuses the rendered direction and leaves mixed axes unchecked', async ({ page }) => {
    const inspect = async (kind: string, direction?: string) => {
      await open(page, kind);
      await button(page, 'Align').focus();
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('menuitemradio', { name: direction ?? 'Left' })).toBeFocused();
      const checked = page.getByRole('menuitemradio', { checked: true });

      if (direction) {
        await expect(checked).toHaveText(direction);
        await expect(cell(page, 1, 1).locator('[data-slate-string]')).toHaveCSS('text-align', direction.toLowerCase());
      } else await expect(checked).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menuitemradio')).toHaveCount(0);
      await expect(button(page, 'Align')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.locator('.simple-table-context-menu')).toHaveCount(0);
    };

    await open(page, 'Column');
    await button(page, 'Align').click();
    await page.getByRole('menuitemradio', { name: 'Center' }).click();
    await inspect('Column', 'Center');
    await inspect('Cell', 'Center');
    await inspect('Row');
    await open(page, 'Row');
    await button(page, 'Align').click();
    await page.getByRole('menuitemradio', { name: 'Right' }).click();
    await inspect('Row', 'Right');
    await inspect('Cell', 'Right');
    await inspect('Column');
  });

  test.describe('empty cell caret', () => {
    test.use({
      grid: {
        rows: initial.map(([first]) => [first, '', '']),
        rowAligns: { 0: 'left', 1: 'center', 2: 'right' },
        widths: { 2: 36 },
      },
    });

    test('the narrow cell button leaves adjacent rows clickable', async ({ page }) => {
      for (const row of [2, 1, 0, 1]) {
        const target = cell(page, row, 2);

        await target.click({ timeout: 3000 });
        await expect(target).toHaveClass(/simple-table-cell-selected/);
        await expect(table(page).getByRole('button', { name: 'Cell actions' })).toBeVisible();
      }
    });

    for (const column of [1, 2]) {
      test('editing stays visible beside Cell actions in column ' + column, async ({ page }) => {
        for (const row of [2, 1, 0]) {
          const target = cell(page, row, column);
          const action = table(page).getByRole('button', { name: 'Cell actions' });

          await target.hover();
          await expect(action).toBeVisible();
          await target.click({ timeout: 3000 });
          const caretIsClear = () =>
            target.evaluate((td) => {
              const selection = window.getSelection();

              if (!selection?.isCollapsed || !td.contains(selection.anchorNode)) return false;
              const caret = selection.getRangeAt(0).getBoundingClientRect();
              const hit = document.elementFromPoint(caret.x, caret.y + caret.height / 2);

              return caret.height > 0 && td.contains(hit);
            });

          await expect.poll(caretIsClear, { timeout: 2000 }).toBe(true);
          await page.keyboard.type('x');
          await expect(target).toHaveText('x');
          await expect.poll(caretIsClear, { timeout: 2000 }).toBe(true);
          await page.keyboard.press('Backspace');
          await expect.poll(caretIsClear, { timeout: 2000 }).toBe(true);
          await action.click();
          await expect(button(page, 'Align')).toBeVisible();
          await page.keyboard.press('Escape');
        }
      });
    }
  });

  test.describe('Flutter row alignment', () => {
    test.use({ grid: { rows: initial, rowAligns: { 0: 'left', 1: 'center', 2: 'right' } } });

    test('row menu shows the saved direction for each row, including after a cell override', async ({ page }) => {
      const inspect = async (r: number, direction: string) => {
        await open(page, 'Row', r, 0);
        await button(page, 'Align').hover();
        const selected = page.getByRole('menuitemradio', { checked: true });

        await expect(selected).toHaveText(direction);
        await expect(selected.locator('[data-slot="dropdown-menu-tick"]')).toBeVisible();
        await expect(cell(page, r, 0).locator('[data-slate-string]')).toHaveCSS('text-align', direction.toLowerCase());
        await page.keyboard.press('Escape');
        await expect(selected).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(page.locator('.simple-table-context-menu')).toHaveCount(0);
      };

      await inspect(0, 'Left');
      await inspect(1, 'Center');
      await inspect(2, 'Right');
      await open(page, 'Cell');
      await button(page, 'Align').click();
      await page.getByRole('menuitemradio', { name: 'Right' }).click();
      await page.reload();
      await inspect(1, 'Center');
      await open(page, 'Cell');
      await button(page, 'Align').hover();
      await expect(page.getByRole('menuitemradio', { name: 'Right' })).toBeChecked();
      await expect(cell(page, 1, 1).locator('[data-slate-string]')).toHaveCSS('text-align', 'right');
    });
  });

  test('latest axis alignment wins, individual alignment stays local', async ({ page }) => {
    const align = async (kind: string, name: string) => {
      await open(page, kind);
      await button(page, 'Align').hover();
      await page.getByRole('menuitemradio', { name, exact: true }).click();
    };

    const aligned = (r: number, c: number, value: string) =>
      expect(cell(page, r, c)).toHaveAttribute('data-table-cell-horizontal-align', value);

    await align('Column', 'Center');
    await aligned(1, 1, 'center');
    await align('Row', 'Right');
    await aligned(1, 1, 'right');
    await aligned(0, 1, 'center');
    await align('Column', 'Left');
    await aligned(1, 1, 'left');
    await aligned(1, 0, 'right');
    await align('Cell', 'Right');
    await aligned(1, 1, 'right');
    await align('Row', 'Center');
    await page.reload();
    await aligned(1, 1, 'right');
    await aligned(1, 0, 'center');
    const reset = page.getByRole('menuitem', { name: 'Reset alignment' });

    await open(page, 'Cell');
    await button(page, 'Align').hover();
    await expect(reset).toBeEnabled();
    await reset.click();
    await aligned(1, 1, 'center');
    await open(page, 'Cell');
    await button(page, 'Align').hover();
    await expect(page.getByRole('menuitemradio', { name: 'Center' })).toBeChecked();
    await expect(reset).toBeVisible();
    await expect(reset).toBeDisabled();
  });

  test('cell colors and Clear contents leave neighbors intact', async ({ page }) => {
    const target = cell(page, 1, 1);
    const style = () => target.evaluate((el) => [el.style.color, el.style.backgroundColor]);

    for (const name of ['Text color', 'Cell background color']) {
      await open(page, 'Cell');
      await button(page, name).click();
      await page.getByRole('menuitemradio', { name: 'Purple' }).click();
    }

    const colors = await style();

    expect(colors.every(Boolean)).toBe(true);
    const ink = (r: number, c: number) =>
      cell(page, r, c)
        .locator('[data-slate-string]')
        .evaluate((el) => getComputedStyle(el).color);

    expect(await ink(1, 1)).not.toBe(await ink(1, 0));
    await open(page, 'Cell');
    await button(page, 'Clear contents').click();
    await check(page, [initial[0], ['Delta', '', 'Fox'], initial[2]]);
    await undo(page);
    await check(page, initial);
    await page.reload();
    await check(page, initial);
    expect(await style()).toEqual(colors);
    await page.getByRole('checkbox', { name: 'Read only' }).check();
    await target.hover();
    await expect(
      table(page).locator('.simple-table-action-btn,.simple-table-cell-actions,.simple-table-add-row-btn')
    ).toHaveCount(0);
  });

  for (const kind of ['Row', 'Column']) {
    test(kind + ' keeps its circular grip and compact menu icons', async ({ page }) => {
      await cell(page, 0, 0).hover();
      const grip = table(page).getByRole('button', { name: kind + ' actions' });

      await expect(grip).toHaveCSS('width', '20px');
      await expect(grip).toHaveCSS('height', '20px');
      await expect(grip).toHaveCSS('border-radius', '50%');
      await expect(grip.locator('svg')).toHaveCSS('width', '14px');
      await expect(grip.locator('path')).toHaveAttribute('d', kind === 'Row' ? 'M4 5.5h6M4 8.5h6' : 'M5.5 4v6M8.5 4v6');
      await grip.click();
      await expect(grip).toHaveCSS('border-radius', '50%');
      await expect(button(page, 'Delete')).toHaveCSS('border-radius', '6px');
      await expect(button(page, 'Delete')).toHaveCSS('height', '30px');
      if (kind === 'Column') {
        const distribute = button(page, 'Distribute columns evenly');

        await distribute.hover();
        await expect(distribute.locator('.simple-table-image-icon')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(distribute.locator('img')).toHaveJSProperty('naturalWidth', 16);
      }

      await expect(button(page, 'Delete').locator('.simple-table-menu-icon')).toHaveCSS('width', '16px');
      await expect(button(page, 'Color').locator('.simple-table-menu-color-icon')).toHaveCSS('border-radius', '50%');
      await expect(button(page, 'Align').locator('.submenu-arrow')).toHaveCSS('width', '12px');
      await button(page, 'Align').hover();
      await expect(page.getByRole('menuitemradio', { name: 'Center' }).locator('svg').first()).toHaveCSS(
        'width',
        '16px'
      );
    });
  }

  for (const kind of ['Row', 'Column', 'Cell']) {
    test(kind + ' background has a blank default swatch and resets after reload', async ({ page }) => {
      const palette = async () => {
        await open(page, kind);
        await button(page, kind === 'Cell' ? 'Cell background color' : 'Color').click();
      };

      const blank = page.locator('.simple-table-color-swatch').first();
      const purple = page.getByRole('menuitemradio', { name: 'Purple' });
      const target = kind === 'Row' ? table(page).locator('tr').nth(1) : cell(page, 1, 1);
      const background = () => target.evaluate((el) => getComputedStyle(el).backgroundColor);
      const initialColor = await background();

      await palette();
      await expect(blank).toHaveAccessibleName('Default');
      await expect(blank).toHaveText('');
      await expect(blank).toBeChecked();
      await expect(blank).toHaveCSS('border-width', '2px');
      await expect(blank).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await purple.click();
      await expect.poll(background).not.toBe(initialColor);
      await palette();
      await expect(purple).toBeChecked();
      await expect(blank).not.toBeChecked();
      await blank.click();
      await expect.poll(background).toBe(initialColor);
      await page.reload();
      await expect.poll(background).toBe(initialColor);
      await palette();
      await expect(blank).toBeChecked();
    });
  }

  for (const kind of ['Cell', 'Row', 'Column']) {
    test(kind + ' alignment hover keeps the checkmark and only keyboard navigation shows an outline', async ({ page }) => {
      await open(page, kind);
      await button(page, 'Align').focus();
      await page.keyboard.press('ArrowRight');
      const left = page.getByRole('menuitemradio', { name: 'Left' });
      const center = page.getByRole('menuitemradio', { name: 'Center' });

      await expect(left).toBeFocused();
      await expect(left).toHaveCSS('outline-width', '2px');
      await center.hover();
      await expect(center).toBeFocused();
      await expect(center).toHaveCSS('outline-width', '0px');
      if (kind !== 'Cell') {
        await expect(center).toHaveCSS('border-radius', '6px');
        await expect(center).toHaveCSS('height', '30px');
      }

      await expect(left).toBeChecked();
      await expect(center).not.toBeChecked();
      await expect(left).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(left.locator('[data-slot="dropdown-menu-tick"]')).toBeVisible();
      const hoverFill = await center.evaluate(async (item) => {
        await Promise.all(item.getAnimations().map((animation) => animation.finished));
        return getComputedStyle(item).backgroundColor;
      });

      expect(hoverFill).not.toBe('rgba(0, 0, 0, 0)');
      await left.hover();
      await expect(left).toHaveCSS('background-color', hoverFill);
      await expect(left).toBeChecked();
      await center.hover();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('menuitemradio', { name: 'Right' })).toHaveCSS('outline-width', '2px');
    });
  }

  test('first row menu uses shared controls and keyboard navigation', async ({ page }) => {
    await open(page, 'Row', 0, 0);
    const toggle = page.getByRole('switch', { name: 'Header row' });

    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(table(page)).toHaveClass(/enable-header-row/);
    await button(page, 'Align').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('menuitemradio', { name: 'Left' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitemradio')).toHaveCount(0);
    await expect(button(page, 'Align')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.simple-table-context-menu')).toHaveCount(0);
  });

  test.describe('wide grid', () => {
    test.use({ grid: { rows: initial.map((row) => [...row, ...row, ...row]) } });
    test('fit uses all available width, preserves content and supports history', async ({ page, grid }) => {
      const overflow = () =>
        table(page)
          .locator('.simple-table-scroll-container')
          .evaluate((el) => el.scrollWidth - el.clientWidth);

      expect(await overflow()).toBeGreaterThan(0);
      await open(page, 'Column');
      await button(page, 'Set to page width').click();
      await expect.poll(overflow).toBe(0);
      await undo(page);
      await expect.poll(overflow).toBeGreaterThan(0);
      await redo(page);
      await page.reload();
      await check(page, grid.rows);
      await expect.poll(overflow).toBe(0);
    });
  });
});
