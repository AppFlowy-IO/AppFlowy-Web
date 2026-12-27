/**
 * The settings of a view that this version does not know.
 *
 * Newer apps store more in the map of a view than this version can read. Whoever copies a view, or writes
 * it out, passes these entries on under their own keys.
 */
import { toPlainValue } from '@/application/database-yjs/layout-codec';
import { YDatabaseView, YjsDatabaseKey } from '@/application/types';

import type * as Y from 'yjs';

const KNOWN_KEYS: ReadonlySet<string> = new Set([
  YjsDatabaseKey.id,
  YjsDatabaseKey.name,
  YjsDatabaseKey.database_id,
  YjsDatabaseKey.layout,
  YjsDatabaseKey.layout_settings,
  YjsDatabaseKey.filters,
  YjsDatabaseKey.groups,
  YjsDatabaseKey.sorts,
  YjsDatabaseKey.field_settings,
  YjsDatabaseKey.form_field_settings,
  YjsDatabaseKey.row_orders,
  YjsDatabaseKey.row_placements,
  YjsDatabaseKey.field_orders,
  YjsDatabaseKey.created_at,
  YjsDatabaseKey.modified_at,
  YjsDatabaseKey.is_inline,
  YjsDatabaseKey.embedded,
  YjsDatabaseKey.calculations,
  YjsDatabaseKey.open_pages_in,
  YjsDatabaseKey.dashboard_owner,
  // The groups of a view in the archive of a row template.
  'group_settings',
]);

export function isUnknownViewKey(key: string): boolean {
  return !KNOWN_KEYS.has(key);
}

/** All of them as plain values. */
export function unknownViewSettings(view: YDatabaseView): Record<string, unknown> {
  const entries = view as unknown as Y.Map<unknown>;

  return Object.fromEntries(
    [...entries.keys()].filter(isUnknownViewKey).map((key) => [key, toPlainValue(entries.get(key))])
  );
}

/** What a copy of a view gets, from the entries of the view: those that have a value. */
export function settingsToPassOn<T>(view: Iterable<[string, T]>): [string, T][] {
  return [...view].filter(([key, value]) => isUnknownViewKey(key) && value !== null && value !== undefined);
}

/** Replaces ids in all texts of a plain value, wherever an id stands on its own. */
export function replaceIds<T>(value: T, ids: ReadonlyMap<string, string>): T;
export function replaceIds(value: unknown, ids: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') return value.replace(/[\w-]+/g, (word) => ids.get(word) ?? word);
  if (Array.isArray(value)) return value.map((item) => replaceIds(item, ids));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceIds(item, ids)]));
}
