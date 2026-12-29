/** Writes plain values into a shared map, wherever in it they belong. */
import * as Y from 'yjs';

import { plainToYCondition } from '@/application/database-yjs/dashboard-private';
import { isPlainRecord } from '@/application/database-yjs/layout-codec';

export interface ValueWrite {
  /** The keys that lead to the value. */
  path: readonly string[];
  /** Objects and arrays become shared ones, with everything in them. `null` is stored as well. */
  value: unknown;
}

/** The shared map under `key`. A plain object becomes one with the same content, so that it can be written into. */
function mapAt(parent: Y.Map<unknown>, key: string): Y.Map<unknown> | undefined {
  const value = parent.get(key);

  if (value instanceof Y.Map) return value;
  if (value instanceof Y.AbstractType || value instanceof Uint8Array || !isPlainRecord(value)) return undefined;
  const map = plainToYCondition(value) as Y.Map<unknown>;

  parent.set(key, map);
  return map;
}

/** Does the writes one after the other. One whose path leads nowhere is left out. */
export function writeValues(root: Y.Map<unknown>, writes: readonly ValueWrite[]) {
  writes.forEach(({ path, value }) => {
    const key = path[path.length - 1];
    const parent = path.slice(0, -1).reduce<Y.Map<unknown> | undefined>((map, step) => map && mapAt(map, step), root);

    if (parent && key !== undefined) parent.set(key, plainToYCondition(value));
  });
}
