import { toBase64 } from 'lib0/buffer';
import { isEqual } from 'lodash-es';
import * as Y from 'yjs';

import { decodeBase64Bytes } from '@/application/database-yjs/creation/encoded-collab';

export interface AggregateSnapshot {
  sources: Record<string, string>;
  settings: {
    sort?: { field: string; descending: boolean };
    group?: string;
    columns?: string[];
    selected?: string[];
  };
  widths: Record<string, number>;
  filters: Record<string, string>;
}

export type AggregatePatch = {
  [K in keyof AggregateSnapshot]?: { [P in keyof AggregateSnapshot[K]]?: AggregateSnapshot[K][P] | null };
};

export type AggregateUpdate = AggregatePatch | ((current: AggregateSnapshot) => AggregatePatch);

// Match collab::aggregate_database. Only the five root maps are shared Yjs types.
// Sort and column order are each one atomic value. Rows and search never enter this document.
export const meetingKind = 'meeting_notes';
const maxStateBytes = 256 * 1024;
const sections = ['sources', 'settings', 'widths', 'filters'] as const;
const id = (value: unknown) =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value) &&
  value !== '00000000-0000-0000-0000-000000000000';

function snapshot(doc: Y.Doc): AggregateSnapshot {
  const meta = doc.getMap('aggregate');

  if (
    doc.store.pendingStructs ||
    doc.store.pendingDs ||
    doc.share.size !== sections.length + 1 ||
    meta.size !== 1 ||
    meta.get('kind') !== meetingKind
  )
    throw new Error('Invalid meeting aggregate');

  const sources = Object.fromEntries(doc.getMap<string>('sources').entries());
  const settings: AggregateSnapshot['settings'] = Object.fromEntries(doc.getMap('settings').entries());
  const widths = Object.fromEntries(doc.getMap<number>('widths').entries());
  const filters = Object.fromEntries(doc.getMap<string>('filters').entries());
  const { group, sort, columns, selected } = settings;

  if (
    Object.entries(sources).some(([key, view]) => !id(key) || !id(view)) ||
    Object.entries(widths).some(([key, value]) => !key || !Number.isFinite(value) || value <= 0) ||
    Object.entries(filters).some(([key, value]) => !key || typeof value !== 'string') ||
    Object.keys(settings).some((key) => !['sort', 'group', 'columns', 'selected'].includes(key)) ||
    (group !== undefined && typeof group !== 'string') ||
    (sort !== undefined &&
      (!sort ||
        typeof sort.field !== 'string' ||
        typeof sort.descending !== 'boolean' ||
        Object.keys(sort).length !== 2)) ||
    [columns, selected].some(
      (list) => list !== undefined && (!Array.isArray(list) || list.some((item) => typeof item !== 'string'))
    )
  )
    throw new Error('Invalid meeting aggregate settings');

  return { sources, settings, widths, filters };
}

function open(state?: string) {
  const doc = new Y.Doc();

  for (const section of sections) doc.getMap(section);
  const meta = doc.getMap('aggregate');

  if (state === undefined) meta.set('kind', meetingKind);
  else Y.applyUpdate(doc, decodeBase64Bytes(state, maxStateBytes));
  return doc;
}

function encode(doc: Y.Doc) {
  snapshot(doc);
  const bytes = Y.encodeStateAsUpdate(doc);

  if (bytes.length > maxStateBytes) throw new Error('Meeting aggregate exceeds size limit');
  return toBase64(bytes);
}

export function readAggregate(state: string, previous?: AggregateSnapshot) {
  const next = snapshot(open(state));

  // Yjs decodes fresh objects even for a width-only edit. Keep unchanged
  // query inputs and source links stable for their React consumers.
  if (previous) {
    if (isEqual(next.settings, previous.settings)) next.settings = previous.settings;
    if (isEqual(next.filters, previous.filters)) next.filters = previous.filters;
    if (isEqual(next.sources, previous.sources)) next.sources = previous.sources;
  }

  return next;
}

export interface AggregateEditor {
  latest?: { state: string; doc: Y.Doc };
}

export function editAggregate(state: string | undefined, update: AggregateUpdate, editor?: AggregateEditor) {
  // Consecutive edits from this replica share a Yjs client. A different
  // persisted state (another tab, remote merge or rollback) always wins.
  const previous = editor?.latest;
  const doc = previous && previous.state === state ? previous.doc : open(state);

  // An invalid edit or failed encode must never contaminate the next edit.
  if (editor) editor.latest = undefined;
  // Resolve relative edits against the replica read inside the write transaction.
  const patch = typeof update === 'function' ? update(snapshot(doc)) : update;
  let changed = false;

  doc.transact(() => {
    for (const section of sections) {
      const map = doc.getMap(section);

      for (const [key, value] of Object.entries(patch[section] ?? {})) {
        if (value === undefined || (value === null ? !map.has(key) : isEqual(map.get(key), value))) continue;
        if (value === null) map.delete(key);
        else map.set(key, value);
        changed = true;
      }
    }
  });
  const next = changed ? encode(doc) : state;

  if (editor && next) editor.latest = { state: next, doc };
  return next;
}

export function mergeAggregate(current: string | undefined, incoming: string) {
  // Validate a complete server replica before the local state could supply a
  // missing dependency or conceal a different kind.
  const doc = open(incoming);

  snapshot(doc);
  if (current) Y.applyUpdate(doc, decodeBase64Bytes(current, maxStateBytes));
  return encode(doc);
}
