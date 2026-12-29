import { DASHBOARD_BOARD_COLUMN_TINT_BLOCK_INDEX } from '@/application/database-yjs/dashboard-geometry';
import { SelectOptionColor } from '@/application/database-yjs/fields/select-option/select_option.type';

import { cellTint, rowTint } from '../row-tint';

describe('the tint of a color', () => {
  it('has the hue of the select option, over the page and below the hover', () => {
    const tint = rowTint('Green');
    const index =
      DASHBOARD_BOARD_COLUMN_TINT_BLOCK_INDEX[Object.values(SelectOptionColor).indexOf('Green' as SelectOptionColor)];

    expect(tint?.index).toBe(index);
    expect(tint?.props['data-row-color']).toBe('Green');
    const layers = String(tint?.props.style.background).split(', ');

    expect(layers[0]).toBe('linear-gradient(var(--row-tint-hover');
    expect(layers.slice(4)).toEqual([
      `linear-gradient(var(--block-bg-color-${index})`,
      `var(--block-bg-color-${index}))`,
      'var(--background-primary)',
    ]);
  });

  it('has stronger lines, which the hue would hide', () => {
    expect(rowTint('Green')?.props.style).toMatchObject({ '--border-primary': 'var(--border-primary-hover)' });
  });

  it.each(Object.values(SelectOptionColor))('exists for %s and stays the same object', (color) => {
    expect(rowTint(color)).toBeDefined();
    expect(rowTint(color)).toBe(rowTint(color));
  });

  it.each([null, undefined, '', 'default', 'ColorOfANewerVersion'])('is left out for %s', (color) => {
    expect(rowTint(color)).toBeUndefined();
  });
});

describe('a cell', () => {
  it('is left to the row if the cell has none of its own', () => {
    expect(cellTint(undefined, 'Green')).toBeUndefined();
    expect(cellTint(undefined, null)).toBeUndefined();
  });

  it.each(['Green', null])('has its own color in a row of the color %s', (rowColor) => {
    expect(cellTint('Blue', rowColor)).toEqual({ 'data-cell-color': 'Blue', style: rowTint('Blue')?.props.style });
  });

  it('hides the color of the row if the cell is to have none', () => {
    expect(cellTint(null, 'Green')).toEqual({
      'data-cell-color': 'default',
      style: { background: 'var(--background-primary)' },
    });
    expect(cellTint(null, null)).toBeUndefined();
  });

  it('gets the same object each time, so that its component does not render again', () => {
    expect(cellTint('Blue', 'Green')).toBe(cellTint('Blue', null));
    expect(cellTint(null, 'Green')).toBe(cellTint(null, 'Blue'));
  });
});
