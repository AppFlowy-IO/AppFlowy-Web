import { YDatabase, YDatabaseRowOrders, YDatabaseRowPlacements, YDatabaseView, YjsDatabaseKey } from '@/application/types';

export interface RowOrderVisibilityEntry {
  id: string;
  is_deleted?: boolean;
}

/**
 * Resolve the inline view that owns Desktop's canonical soft-delete state.
 * The metadata ID is authoritative; the flag fallback supports older imports.
 */
export function getInlineViewRowOrders(database?: YDatabase): YDatabaseRowOrders | undefined {
  if (!database) return undefined;

  const views = database.get(YjsDatabaseKey.views);

  if (!views) return undefined;

  const inlineViewId = database.get(YjsDatabaseKey.metas)?.get(YjsDatabaseKey.iid);
  const metadataRowOrders = inlineViewId ? views.get(inlineViewId)?.get(YjsDatabaseKey.row_orders) : undefined;

  if (metadataRowOrders) return metadataRowOrders;

  let flaggedRowOrders: YDatabaseRowOrders | undefined;

  views.forEach((view) => {
    if (!flaggedRowOrders && view.get(YjsDatabaseKey.is_inline)) {
      flaggedRowOrders = view.get(YjsDatabaseKey.row_orders);
    }
  });

  return flaggedRowOrders;
}

/**
 * Match Desktop row visibility without changing the selected view's membership.
 *
 * The selected view supplies row membership and order. When the inline view has
 * the same row ID, its tombstone overrides the selected view's raw tombstone.
 * Linked-only rows therefore remain visible, which avoids hiding recoverable
 * data. Duplicate visible IDs are collapsed to one rendered row, matching the
 * Desktop row cache: the first visible position is retained and the last value
 * wins.
 */
export function materializeVisibleRowOrders<T extends RowOrderVisibilityEntry>(
  rawRowOrders?: T[],
  canonicalRowOrders?: RowOrderVisibilityEntry[]
): T[] | undefined {
  if (!rawRowOrders) return undefined;

  const canonicalDeletedById = new Map<string, boolean>();

  canonicalRowOrders?.forEach((rowOrder) => {
    canonicalDeletedById.set(rowOrder.id, Boolean(rowOrder.is_deleted));
  });

  const visibleRows: T[] = [];
  const visibleIndexById = new Map<string, number>();

  rawRowOrders.forEach((rowOrder) => {
    const hasCanonicalVisibility = canonicalDeletedById.has(rowOrder.id);
    const isDeleted = hasCanonicalVisibility
      ? canonicalDeletedById.get(rowOrder.id) === true
      : Boolean(rowOrder.is_deleted);

    if (isDeleted) return;

    const visibleRow =
      hasCanonicalVisibility && Boolean(rowOrder.is_deleted) !== isDeleted
        ? ({ ...rowOrder, is_deleted: isDeleted } as T)
        : rowOrder;
    const existingIndex = visibleIndexById.get(rowOrder.id);

    if (existingIndex === undefined) {
      visibleIndexById.set(rowOrder.id, visibleRows.length);
      visibleRows.push(visibleRow);
    } else {
      visibleRows[existingIndex] = visibleRow;
    }
  });

  return visibleRows;
}

// A view's placement map is a sibling of its row_orders array. Read both
// from the same view even when a background loader outlives the active tab.
export function getRowPlacements(orders?: YDatabaseRowOrders) {
  const view = orders?.parent as YDatabaseView | null | undefined;

  return view?.get(YjsDatabaseKey.row_placements);
}

function compareKeys(left: Uint8Array, right: Uint8Array) {
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }

  return left.length - right.length;
}

// Match collab's anchored_order. An anchor owns the slot after its original
// position, even when the anchor itself has moved or is soft-deleted.
function placeRows<T extends RowOrderVisibilityEntry>(rows: T[], placements: YDatabaseRowPlacements): T[] {
  if (!placements.size) return rows;
  const canonical = new Map(rows.map((row) => [row.id, row]));
  const moved = new Set<string>();
  const slots = new Map<string, { row: T; key: Uint8Array }[]>();

  placements.forEach((placement, id) => {
    const row = canonical.get(id);
    const anchor = placement?.a;
    const key = placement?.p;

    if (!row || (anchor !== '' && !canonical.has(anchor))) return;
    if (!(key instanceof Uint8Array) || key[key.length - 1] !== 1) return;
    const slot = slots.get(anchor) ?? [];

    slot.push({ row, key });
    slots.set(anchor, slot);
    moved.add(id);
  });

  const result: T[] = [];
  const appendSlot = (anchor: string) => {
    const slot = slots.get(anchor);

    if (!slot) return;
    slot.sort((a, b) => compareKeys(a.key, b.key) || (a.row.id < b.row.id ? -1 : 1));
    for (const { row } of slot) result.push(row);
  };

  appendSlot('');
  for (const row of canonical.values()) {
    if (!moved.has(row.id)) result.push(row);
    appendSlot(row.id);
  }

  return result;
}

/** Only a placement map opts a view into canonical membership, including an empty map. */
export function readVisibleRowOrders(
  orders?: YDatabaseRowOrders,
  inline?: YDatabaseRowOrders,
  fallback?: { id: string; height: number; is_deleted?: boolean }[]
) {
  const placements = getRowPlacements(orders);
  const canonical = inline?.toJSON() as typeof fallback;

  if (placements && canonical) return materializeVisibleRowOrders(placeRows(canonical, placements));

  const selected = orders === inline ? canonical : (orders?.toJSON() as typeof fallback);

  return materializeVisibleRowOrders(selected ?? fallback, canonical);
}
