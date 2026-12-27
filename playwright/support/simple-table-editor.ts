import { expect, type Page } from '@playwright/test';

import { fixtureHTML } from './integrations-server';

export const initial = [
  ['Alpha', 'Beta', 'Gamma'],
  ['Delta', 'Echo', 'Fox'],
  ['Golf', 'Hat', 'Ink'],
];

export type Grid = {
  rows: string[][];
  surrounding?: [string, ...string[]];
  secondTable?: boolean;
  styled?: boolean;
  linkedEcho?: boolean;
  explicitPlain?: boolean;
  rowAligns?: Record<number, string>;
  widths?: Record<number, number>;
  /** A cell with this text holds a list item with nested items instead of a paragraph. */
  nested?: Record<string, string[]>;
};
const styledCells: Record<string, object> = {
  Delta: { row_align_override: 'center/right' },
  Echo: { bgColor: 'appflowy_them_color_tint1', align: 'Center', font_color: 'appflowy_them_color_tint2' },
  Fox: { align: 'Right' },
};
const listItem = (text: string, nested: string[] = []): object => ({
  type: 'bulleted_list', data: {},
  children: [{ type: 'text', children: [{ text }] }, ...nested.map(line => listItem(line))],
});
const seed = ({ rows, rowAligns, widths, styled, linkedEcho, explicitPlain, nested }: Grid) => ({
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
        nested?.[text] ? listItem(nested[text][0], nested[text].slice(1)) : {
          type: 'paragraph',
          data: {},
          children: [{ type: 'text', children: [(styled || linkedEcho) && text === 'Echo' ? { text, italic: true, bold: true, href: 'https://example.org/echo' } : { text, ...(explicitPlain && { bold: false }) }] }],
        },
      ],
    })),
  })),
});

export const table = (page: Page) => page.locator('.simple-table').first();
export const cell = (page: Page, r: number, c: number) => table(page).locator('tr').nth(r).locator('td').nth(c);
export const undo = (page: Page) => page.keyboard.press('ControlOrMeta+z');
export const redo = (page: Page) => page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y');

export async function check(page: Page, expected: string[][]) {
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

export async function drag(page: Page, from: number[], to: number[], fromRight = false) {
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

export const button = (page: Page, name: string) =>
  page.locator('.simple-table-context-menu').getByRole('button', { name, exact: true });

export async function open(page: Page, kind: string, r = 1, c = 1) {
  await cell(page, r, c).hover();
  await table(page)
    .getByRole('button', { name: kind + ' actions', exact: true })
    .click();
  await expect(page.locator('.simple-table-context-menu')).toBeVisible();
}

export async function openTableEditor(page: Page, integrationsURL: string, grid: Grid, isolatedDraft = false) {
  await page.route('**/table-test*', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('block-link') })
  );
  const paragraph = (text: string) => ({
    type: 'paragraph', data: {}, children: [{ type: 'text', children: [{ text }] }],
  });
  const content = grid.surrounding
    ? [paragraph(grid.surrounding[0]), seed(grid), ...grid.surrounding.slice(1).map(paragraph)]
    : grid.secondTable ? [seed(grid), seed(grid)] : seed(grid);

  const url = new URL('/table-test', integrationsURL);

  url.searchParams.set('seed', JSON.stringify(content));
  if (isolatedDraft) url.searchParams.set('isolatedDraft', '1');
  await page.goto(url.href);
  await expect(page.getByTestId('snapshot')).toHaveAttribute('data-ready', 'true', { timeout: 90000 });
  await check(page, grid.rows);
}
