import { boardColumnTint } from '@/application/database-yjs/board-column-color';

import type { CSSProperties } from 'react';

/** How the element of a colored row, or of one of its cells, paints. */
export interface RowTint {
  /** The number of the hue. A tinted board column with the same one looks the same. */
  index: number;
  /** For the element that paints the row. The inline background wins over the ones of its classes. */
  props: { 'data-row-color': string; style: CSSProperties };
  /** For a cell that has another color than its row. */
  cellProps: CellTint;
}

export interface CellTint {
  'data-cell-color': string;
  style: CSSProperties;
}

/**
 * The hue lies on the page background, because it is translucent in dark mode,
 * and what is behind a card or an event should not show through. An element
 * that reacts to the pointer sets `--row-tint-hover`, which lies over both.
 */
function tintBackground(hue: string): string {
  const layer = (color: string) => `linear-gradient(${color}, ${color})`;

  return `${layer('var(--row-tint-hover, transparent)')}, ${layer(hue)}, var(--background-primary)`;
}

const tints = new Map<string, RowTint>();

/** The tint for a color, by the name that select options store it under. Undefined for none. */
export function rowTint(color: string | null | undefined): RowTint | undefined {
  if (!color) return undefined;
  const known = tints.get(color);

  if (known) return known;
  const hue = boardColumnTint(color);

  // A color that only a newer version knows.
  if (!hue) return undefined;
  const style = {
    background: tintBackground(hue.background),
    // In dark mode, the usual color of lines hardly shows on some of the hues. An empty checkbox has it too.
    '--border-primary': 'var(--border-primary-hover)',
  } as CSSProperties;
  const tint: RowTint = {
    index: hue.index,
    props: { 'data-row-color': color, style },
    cellProps: { 'data-cell-color': color, style },
  };

  tints.set(color, tint);
  return tint;
}

const PLAIN_CELL: CellTint = { 'data-cell-color': 'default', style: { background: 'var(--background-primary)' } };

/**
 * How a cell paints that has another color than its row. Undefined for a cell
 * that shows the one of the row.
 */
export function cellTint(cellColor: string | null | undefined, rowColor: string | null | undefined) {
  if (cellColor === undefined) return undefined;
  return rowTint(cellColor)?.cellProps ?? (rowTint(rowColor) ? PLAIN_CELL : undefined);
}
