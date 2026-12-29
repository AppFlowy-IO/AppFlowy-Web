import { useRef } from 'react';

import type { TableSpan } from './SimpleTable.merge';
import type { SimpleTableCellContextValue, SimpleTableCellPosition } from './SimpleTableContext';

function sameMap<T>(
  a: ReadonlyMap<string, T> | undefined,
  b: ReadonlyMap<string, T> | undefined,
  same: (a: T, b: T) => boolean
) {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const [id, value] of b) {
    const old = a.get(id);

    if (old === undefined || !same(old, value)) return false;
  }

  return true;
}

const sameIds = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((id, i) => id === b[i]);

const samePosition = (a: SimpleTableCellPosition, b: SimpleTableCellPosition) => a.row === b.row && a.col === b.col;

const sameSpan = (a: TableSpan, b: TableSpan) =>
  a.anchor === b.anchor &&
  a.anchorRow === b.anchorRow &&
  a.anchorCol === b.anchorCol &&
  a.rows === b.rows &&
  a.columns === b.columns &&
  sameIds(a.members, b.members) &&
  sameIds(a.visibleMembers, b.visibleMembers);

const sameContext = (a: SimpleTableCellContextValue, b: SimpleTableCellContextValue) =>
  a.tableId === b.tableId &&
  a.data === b.data &&
  a.readOnly === b.readOnly &&
  a.interaction === b.interaction &&
  a.setHoveringCell === b.setHoveringCell &&
  a.memberHosts === b.memberHosts &&
  a.activeBlankMember === b.activeBlankMember &&
  sameMap(a.highlights, b.highlights, Object.is) &&
  sameMap(a.spans, b.spans, sameSpan) &&
  sameMap(a.cellPositionById, b.cellPositionById, samePosition);

/** The object of the render before, as long as nothing in it changed. A new one renders all cells of the table again. */
export function useStableCellContext(value: SimpleTableCellContextValue) {
  const stable = useRef(value);

  if (!sameContext(stable.current, value)) stable.current = value;
  return stable.current;
}
