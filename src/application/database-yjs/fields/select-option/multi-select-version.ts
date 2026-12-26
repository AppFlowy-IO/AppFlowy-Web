import * as Y from 'yjs';

import { YDatabaseCell, YDatabaseRow, YjsDatabaseKey } from '@/application/types';

// The row survives when a concurrent legacy writer wins creation of a cell.
// Keep the original and resulting scalar versions here for both Web and Rust.
export function versionKey(fieldId: string) {
  return 'ms2:' + fieldId;
}

type Write = [previous: string | null, before: string, current: string, written: string];

function version(id: Y.ID | null | undefined) {
  return id ? id.client + ':' + id.clock : null;
}

// The map item and its causal predecessor distinguish simultaneous writes
// from replacements, even if two writes have the same string value.
function scalar(cell?: YDatabaseCell) {
  const item = cell?._map.get(YjsDatabaseKey.data);

  return item?.deleted ? undefined : item;
}

export function scalarVersion(cell?: YDatabaseCell) {
  return version(scalar(cell)?.id);
}

export function recordWrite(
  row: YDatabaseRow,
  fieldId: string,
  cell: YDatabaseCell,
  previous: string | null,
  before: string,
  written: string
) {
  const current = scalarVersion(cell);

  if (current) row.set(versionKey(fieldId), JSON.stringify([previous, before, current, written] satisfies Write));
}

function parseWrite(value: unknown): Write | undefined {
  if (typeof value !== 'string') return;

  try {
    const tuple = JSON.parse(value) as unknown;

    if (!Array.isArray(tuple) || tuple.length !== 4) return;
    const [previous, before, current, written] = tuple;
    const validId = (s: unknown) => typeof s === 'string' && /^\d+:\d+$/.test(s);

    if (previous !== null && !validId(previous)) return;
    if (!validId(current) || typeof before !== 'string' || typeof written !== 'string') return;
    return [previous, before, current, written];
  } catch {
    return;
  }
}

type Provenance = 'native' | { concurrent: string } | { following: string };

export function scalarSource(
  row: Y.Map<unknown>,
  fieldId: string,
  cell: YDatabaseCell,
  mirror: string
): Provenance | undefined {
  const item = scalar(cell);

  if (!item) return;
  const { client, clock } = item.id;
  const paired = cell._map.get(mirror);
  const raw = cell.get(YjsDatabaseKey.data);
  const mirrored = cell.get(mirror);
  const sameValue = mirrored === raw;
  const sameWriter = paired && !paired.deleted && paired.id.client === client;

  // Normal writes put the mirror immediately after the scalar. Read these
  // without parsing metadata for every visible tag cell.
  if (sameValue && sameWriter && paired.id.clock === clock + 1) return 'native';

  // History replay reinserts the pair at fresh clocks but can restore an
  // older version tuple or none at all. A direct legacy successor still
  // names the paired scalar as its causal predecessor.
  const origin = item.origin;

  const followsPair =
    origin && paired && !paired.deleted && paired.id.client === origin.client && paired.id.clock === origin.clock + 1;

  if (followsPair && raw !== '' && typeof mirrored === 'string') return { following: mirrored };

  const write = parseWrite(row.get(versionKey(fieldId)));

  if (!write) return sameValue ? 'native' : undefined;
  const [previous, before, current, written] = write;

  if (sameValue) {
    if (version(item.id) === current) return 'native';

    // Undo and Redo can reinsert both values at new, non-adjacent clocks.
    const [writer, tick] = current.split(':');

    if (sameWriter && (writer !== String(client) || Math.min(clock, paired.id.clock) > Number(tick) + 1)) {
      return 'native';
    }
  }

  const parent = version(item.origin);

  if (parent === current) return raw === '' ? undefined : { following: written };
  // Missing scalar origins also match after the cell or its cells map
  // was replaced. Only first assignments can be concurrent creations.
  if (previous === null && (cell._item?.origin !== null || cell.parent?._item?.origin !== null)) return;
  if (parent === previous) return { concurrent: before };

  // A second scalar edit can descend from the concurrent branch, without
  // ever having seen our paired CSV. Check that exact predecessor, never
  // its position among competing items or the value of a deleted entry.
  if (origin && raw !== '' && cell.doc) {
    const prior = Y.getItem(cell.doc.store, origin);

    if (!(prior instanceof Y.Item) || prior.parent !== cell || prior.parentSub !== YjsDatabaseKey.data) return;
    // Yjs can merge adjacent deleted items only when their origins
    // point to the immediately preceding clock.
    const ancestor =
      prior.id.clock < origin.clock ? origin.client + ':' + (origin.clock - 1) : version(prior.origin);

    if (ancestor === previous) return { concurrent: before };
  }
}
