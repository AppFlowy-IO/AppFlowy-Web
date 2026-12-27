import { FieldType } from '@/application/database-yjs/database.type';
import { decodeCellToText } from '@/application/database-yjs/decode';
import { parseRelationTypeOption } from '@/application/database-yjs/fields/relation/parse';
import { isDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import {
  addReader,
  computeWithRelatedDatabases,
  forgetRelatedDatabases,
  isViewClosed,
  openRelatedDatabase,
  peekRelatedDatabase,
  RelatedDatabase,
  RelatedLoaders,
  stillCounts,
  waitForRelatedDatabase,
  watchReaders,
} from '@/application/database-yjs/related-databases';
import { getRelationRowIdsFromCell } from '@/application/database-yjs/relation/cell';
import { getLiveDatabaseRowIds } from '@/application/database-yjs/relation/row-orders';
import { getRowKey } from '@/application/database-yjs/row_meta';
import { Semaphore } from '@/application/database-yjs/semaphore';
import { Reminders } from '@/application/database-yjs/try-again';
import {
  RowId,
  YDatabase,
  YDatabaseField,
  YDatabaseRow,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';
import { Log } from '@/utils/log';

import type { YEvent } from 'yjs';

interface RelationCacheEntry {
  value: string;
  /** The related database, if it was missing. */
  missing: readonly string[];
  generation: number;
  updatedAt: number;
}

type RelationTextEntry = RelationCacheEntry & { lastAccessedAt: number };

/** What a lookup found out about a title. */
type RelationTitle = {
  value: string;
  /** The lookup failed, so the blank says nothing about the page. */
  isFailed?: boolean;
  /** Its database or its page has no content yet, or cannot be reached at the moment. */
  isEmpty?: boolean;
};

type RelationTitleEntry = RelationCacheEntry & {
  isFailed?: boolean;
  /** Since when nothing is known about it because its database or its page has no content, or cannot be reached. */
  emptySince?: number;
};

export type RelationComputeContext = RelatedLoaders & {
  baseDoc: YDoc;
  database: YDatabase;
  relationField: YDatabaseField;
  row: YDatabaseRow;
  rowId: RowId;
  fieldId: string;
};

/** Identifies a group label. This is all a render-time read needs. */
export type RelationGroupLabelKey = {
  relationField: YDatabaseField;
  relatedRowId: RowId;
};

/** Adds the loaders only a resolution needs, so reads cannot trigger one. */
export type RelationGroupLabelContext = RelationGroupLabelKey & RelatedLoaders;

/** Somebody who shows or evaluates titles. */
interface TitleReader {
  titles: Map<string, RelationGroupLabelKey>;
  loaders?: RelatedLoaders;
  /** Ends waiting for a related database. */
  waits: Map<string, () => void>;
}

type DatabaseReader = (databaseId: string) => RelatedDatabase;

const RELATION_CACHE_TTL_MS = 5_000;
/** How long a failed lookup counts. Whoever still needs the title can look it up again after that. */
const RELATION_FAILED_TTL_MS = 1_000;
const RELATION_CACHE_PRUNE_INTERVAL_MS = 2_000;
const RELATION_CACHE_MAX = 5_000;
const RELATION_MAX_CONCURRENCY = 8;
const RELATION_GROUP_LABEL_CACHE_MAX = 500;

const FAILED_LOOKUP: RelationTitle = { value: '', isFailed: true, isEmpty: true };

const semaphore = new Semaphore(RELATION_MAX_CONCURRENCY);
const cache = new Map<string, RelationTextEntry>();
const inflight = new Map<string, Promise<void>>();
const groupLabelCache = new Map<string, RelationTitleEntry>();
const groupLabelInflight = new Map<string, Promise<void>>();
const groupLabelGenerations = new Map<string, number>();
const retainedGroupLabels = new Map<string, Set<TitleReader>>();
/** Titles whose page could not be read. */
const failedGroupLabels = new Reminders((labelIds) => labelIds.forEach(lookUpForReader));
const observedGroupLabelDocs = new WeakMap<YDoc, Set<string>>();
const groupLabelMembership = new Map<string, boolean>();
const observedGroupLabelDatabases = new WeakMap<
  YDoc,
  { labels: Map<string, string>; liveRows: Set<string> | null }
>();
const generations = new Map<string, number>();
const listeners = new Set<() => void>();
// Group labels get their own channel. Cell text resolves once per relation cell
// during sorting and filtering, so folding both into one counter would make
// every one of those resolutions invalidate every grouped view's memo.
const groupLabelListeners = new Set<() => void>();
const groupLabelKeyListeners = new Map<string, Set<() => void>>();
let lastPruneAt = 0;
let groupLabelRevision = 0;

function getGeneration(cellId: string) {
  return generations.get(cellId) ?? 0;
}

function bumpGeneration(cellId: string) {
  const next = getGeneration(cellId) + 1;

  generations.set(cellId, next);
  // As for rollups, the last text stays for filters and sorts until the next one is there.
  inflight.delete(cellId);
  return next;
}

function emit() {
  listeners.forEach((cb) => cb());
}

function emitGroupLabels(labelIds: Iterable<string>) {
  groupLabelRevision += 1;
  for (const labelId of labelIds) {
    groupLabelKeyListeners.get(labelId)?.forEach((cb) => cb());
  }

  groupLabelListeners.forEach((cb) => cb());
}

function getGroupLabelGeneration(labelId: string) {
  return groupLabelGenerations.get(labelId) ?? 0;
}

function bumpGroupLabelGeneration(labelId: string) {
  groupLabelGenerations.set(labelId, getGroupLabelGeneration(labelId) + 1);
  groupLabelCache.delete(labelId);
  // The work cannot be cancelled, but removing its identity lets the next
  // lookup start fresh. Its captured generation prevents a stale completion
  // from overwriting the newer value.
  groupLabelInflight.delete(labelId);
}

function pruneGroupLabelCacheToLimit() {
  if (groupLabelCache.size <= RELATION_GROUP_LABEL_CACHE_MAX) return;

  for (const labelId of groupLabelCache.keys()) {
    if (retainedGroupLabels.has(labelId)) continue;

    // Only the title is dropped. groupLabelGenerations must survive eviction:
    // resetting a label's generation would let work that is still in flight
    // match again and write its stale title back.
    groupLabelCache.delete(labelId);
    if (groupLabelCache.size <= RELATION_GROUP_LABEL_CACHE_MAX) return;
  }
}

function touchGroupLabelCache(labelId: string, entry: RelationTitleEntry) {
  groupLabelCache.delete(labelId);
  groupLabelCache.set(labelId, entry);
  pruneGroupLabelCacheToLimit();
}

function eventTouchesGroupLabel(event: YEvent, primaryFieldId: string) {
  const [rowKey, cellsKey, fieldId] = event.path;

  // A cold row document has no nested row/cells maps yet. Treat creation of
  // either map as label hydration so an initially empty lookup is retried.
  if (rowKey === undefined) return event.changes.keys.has(YjsEditorKey.database_row);
  if (rowKey !== YjsEditorKey.database_row) return false;
  if (cellsKey === undefined) return event.changes.keys.has(YjsDatabaseKey.cells);
  if (cellsKey !== YjsDatabaseKey.cells) return false;
  if (fieldId === undefined) return event.changes.keys.has(primaryFieldId);

  return fieldId === primaryFieldId;
}

function observeGroupLabelRow(rowDoc: YDoc, primaryFieldId: string, labelId: string) {
  const observedLabels = observedGroupLabelDocs.get(rowDoc);

  if (observedLabels) {
    observedLabels.add(labelId);
    return;
  }

  const labelIds = new Set([labelId]);

  observedGroupLabelDocs.set(rowDoc, labelIds);
  // Observe the always-available root before reading its nested maps. This
  // catches WebSocket hydration of a row that was absent from IndexedDB while
  // still ignoring edits outside the primary cell once the row exists.
  rowDoc.getMap(YjsEditorKey.data_section).observeDeep((events: YEvent[]) => {
    if (!events.some((event) => eventTouchesGroupLabel(event, primaryFieldId))) return;
    labelIds.forEach((id) => {
      bumpGroupLabelGeneration(id);
    });
    emitGroupLabels(labelIds);
  });
}

/** Share one membership snapshot/observer across display and conversion reads. */
function getDatabaseMembership(doc: YDoc) {
  let observed = observedGroupLabelDatabases.get(doc);

  if (!observed) {
    const readMembership = () => {
      const database = getDatabaseFromDoc(doc);
      const views = database?.get(YjsDatabaseKey.views);
      const inlineId = database?.get(YjsDatabaseKey.metas)?.get(YjsDatabaseKey.iid);

      // A linked view can hydrate first. Its empty orders cannot prove that
      // rows in the still-loading canonical inline view have been deleted.
      if (inlineId && !views?.get(inlineId)?.get(YjsDatabaseKey.row_orders)) return null;
      if (
        !inlineId &&
        Array.from(views?.values() ?? []).some(
          (view) => view.get(YjsDatabaseKey.is_inline) && !view.get(YjsDatabaseKey.row_orders)
        )
      ) {
        return null;
      }

      const ids = database ? getLiveDatabaseRowIds(database) : null;

      return ids === null ? null : new Set(ids);
    };

    const state = { labels: new Map<string, string>(), liveRows: readMembership() };

    observed = state;
    observedGroupLabelDatabases.set(doc, state);
    doc.getMap(YjsEditorKey.data_section).observeDeep((events: YEvent[]) => {
      const membershipChanged = events.some((event) => {
        const [databaseKey, branch, viewId, property] = event.path;

        if (databaseKey === undefined) return event.changes.keys.has(YjsEditorKey.database);
        if (databaseKey !== YjsEditorKey.database) return false;
        if (branch === undefined) {
          return event.changes.keys.has(YjsDatabaseKey.views) || event.changes.keys.has(YjsDatabaseKey.metas);
        }

        if (branch === YjsDatabaseKey.metas) return event.changes.keys.has(YjsDatabaseKey.iid);
        if (branch !== YjsDatabaseKey.views) return false;
        if (viewId === undefined) return true;
        if (property === undefined) {
          return event.changes.keys.has(YjsDatabaseKey.row_orders) || event.changes.keys.has(YjsDatabaseKey.is_inline);
        }

        return property === YjsDatabaseKey.row_orders;
      });

      if (!membershipChanged) return;
      state.liveRows = readMembership();
      const changed: string[] = [];

      state.labels.forEach((relatedRowId, id) => {
        const live = state.liveRows?.has(relatedRowId);

        if (groupLabelMembership.get(id) === live) return;
        if (live === undefined) groupLabelMembership.delete(id);
        else groupLabelMembership.set(id, live);
        bumpGroupLabelGeneration(id);
        changed.push(id);
      });
      if (changed.length > 0) emitGroupLabels(changed);
    });
  }

  return observed;
}

/** null means authoritative membership is still loading, not an empty database. */
export function readRelationMembership(doc: YDoc): ReadonlySet<string> | null {
  return getDatabaseMembership(doc).liveRows;
}

function observeGroupLabelDatabase(doc: YDoc, labelId: string, rowId: string): boolean | undefined {
  const observed = getDatabaseMembership(doc);

  observed.labels.set(labelId, rowId);
  const live = observed.liveRows?.has(rowId);

  if (live === undefined) groupLabelMembership.delete(labelId);
  else groupLabelMembership.set(labelId, live);
  return live;
}

function pruneCache(now = Date.now()) {
  if (cache.size <= RELATION_CACHE_MAX || now - lastPruneAt < RELATION_CACHE_PRUNE_INTERVAL_MS) return;
  lastPruneAt = now;

  // A text that is due for revalidation is still shown until the next one is
  // there. Only those that nobody has read for a while are dropped.
  for (const [cellId, entry] of cache) {
    if (inflight.has(cellId) || now - entry.lastAccessedAt <= RELATION_CACHE_TTL_MS) continue;

    cache.delete(cellId);
    if (cache.size <= RELATION_CACHE_MAX) return;
  }

  // Group labels are deliberately not evicted on TTL. A header that dropped
  // back to its "Untitled relation" placeholder while revalidating would read
  // as real data, so the stale title is served until a newer one resolves.
  // Live edits already invalidate through bumpGroupLabelGeneration, and size
  // is bounded by touchGroupLabelCache.
}

function getPrimaryFieldId(database: YDatabase): string | undefined {
  const fields = database?.get(YjsDatabaseKey.fields);

  return Array.from(fields?.keys() || []).find((fieldId) => fields?.get(fieldId)?.get(YjsDatabaseKey.is_primary));
}

function getDatabaseFromDoc(doc: YDoc): YDatabase | undefined {
  return doc.getMap(YjsEditorKey.data_section)?.get(YjsEditorKey.database) as YDatabase | undefined;
}

async function computeRelationCellValue(
  { relationField, row, fieldId, createRow }: RelationComputeContext,
  relatedDatabase: DatabaseReader
): Promise<string> {
  if (Number(relationField.get(YjsDatabaseKey.type)) !== FieldType.Relation) return '';
  const databaseId = parseRelationTypeOption(relationField)?.database_id;

  if (!databaseId) return '';
  const relatedRowIds = getRelationRowIdsFromCell(row.get(YjsDatabaseKey.cells)?.get(fieldId));

  if (relatedRowIds.length === 0) return '';
  const { doc: relatedDoc } = relatedDatabase(databaseId);
  const database = relatedDoc ? getDatabaseFromDoc(relatedDoc) : undefined;
  const primaryFieldId = database && getPrimaryFieldId(database);
  const primaryField = primaryFieldId && database.get(YjsDatabaseKey.fields)?.get(primaryFieldId);

  if (!relatedDoc || !primaryField || !createRow) return '';
  const values: string[] = [];

  for (const relatedRowId of relatedRowIds) {
    const relatedRowDoc = await createRow(getRowKey(relatedDoc.guid, relatedRowId));
    const relatedRow = relatedRowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as
      | YDatabaseRow
      | undefined;
    const cell = relatedRow?.get(YjsDatabaseKey.cells)?.get(primaryFieldId);
    const text = cell ? decodeCellToText(cell, primaryField) : '';

    if (text.trim() !== '') values.push(text);
  }

  return values.join(', ');
}

async function computeRelationGroupLabel(
  context: RelationGroupLabelContext,
  labelId: string,
  relatedDatabase: DatabaseReader,
  isCurrent: () => boolean
): Promise<RelationTitle> {
  if (Number(context.relationField.get(YjsDatabaseKey.type)) !== FieldType.Relation) return { value: '' };
  const relationOption = parseRelationTypeOption(context.relationField);

  if (!relationOption.database_id || !context.relatedRowId || !context.createRow) return { value: '' };
  const related = relatedDatabase(relationOption.database_id);

  if (!related.doc) return { ...FAILED_LOOKUP, isEmpty: related.reason === 'connection' };
  const { doc: relatedDoc } = related;

  if (observeGroupLabelDatabase(relatedDoc, labelId, context.relatedRowId) === false) return { value: '' };
  const database = getDatabaseFromDoc(relatedDoc);

  if (!database) return { value: '', isEmpty: true };
  const primaryFieldId = getPrimaryFieldId(database);
  const primaryField = primaryFieldId ? database.get(YjsDatabaseKey.fields)?.get(primaryFieldId) : undefined;

  if (!primaryFieldId || !primaryField) return { value: '' };
  const relatedRowDoc = await context.createRow(getRowKey(relatedDoc.guid, context.relatedRowId));

  if (!isCurrent()) return { value: '' };
  // createRow can resolve with a sync-bound but still empty document. Install
  // the observer before the first read so later hydration invalidates the
  // empty result and schedules a fresh lookup through subscribers.
  observeGroupLabelRow(relatedRowDoc, primaryFieldId, labelId);
  const relatedRow = relatedRowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as
    | YDatabaseRow
    | undefined;

  if (!relatedRow) return { value: '', isEmpty: true };
  const primaryCell = relatedRow.get(YjsDatabaseKey.cells)?.get(primaryFieldId);

  return { value: primaryCell ? decodeCellToText(primaryCell, primaryField).trim() : '' };
}

/** Looks a title up for one of those who need it, with the loaders of its view. */
function lookUpForReader(labelId: string) {
  const readers = [...(retainedGroupLabels.get(labelId) ?? [])];
  const reader = readers.find(({ loaders }) => loaders && !isViewClosed(loaders));
  const key = reader?.titles.get(labelId);

  if (key) ensureRelationGroupLabel({ ...key, ...reader?.loaders });
}

/** Has the titles that somebody lacks looked up again as soon as their database can be opened. */
function waitForTitles({ titles, loaders, waits }: TitleReader, databaseId: string) {
  if (!loaders || waits.has(databaseId)) return;
  const onOpen = () => {
    waits.delete(databaseId);
    titles.forEach((key, labelId) => {
      if (groupLabelCache.get(labelId)?.missing.includes(databaseId)) ensureRelationGroupLabel({ ...key, ...loaders });
    });
  };

  waits.set(databaseId, waitForRelatedDatabase(databaseId, loaders, onOpen));
}

async function lookUpGroupLabel(context: RelationGroupLabelContext, labelId: string, generation: number) {
  const { loadView, createRow, getViewIdFromDatabaseId } = context;
  const loaders = { loadView, createRow, getViewIdFromDatabaseId };
  const wasLive = groupLabelMembership.get(labelId);
  const wasRetained = retainedGroupLabels.has(labelId);
  const isCurrent = () => getGroupLabelGeneration(labelId) === generation;
  const haveReadersLeft = watchReaders(loaders);
  const lookup = await computeWithRelatedDatabases(
    (relatedDatabase) => computeRelationGroupLabel(context, labelId, relatedDatabase, isCurrent),
    {
      peek: (databaseId) => peekRelatedDatabase(databaseId, loaders),
      open: (databaseId) => openRelatedDatabase(databaseId, loaders),
      slots: semaphore,
      isNeeded: () => isCurrent() && !haveReadersLeft() && (!wasRetained || retainedGroupLabels.has(labelId)),
    }
  ).catch((error: unknown) => {
    if (isViewClosed(loaders)) return undefined;
    Log.error('Failed to compute relation group label', error);
    return { result: FAILED_LOOKUP, missing: [] };
  });

  if (!isCurrent()) return;
  groupLabelInflight.delete(labelId);
  if (!lookup) {
    // Its view was closed. Others may still need the title.
    lookUpForReader(labelId);
    if (!groupLabelInflight.has(labelId)) emitGroupLabels([labelId]);
    return;
  }

  const now = Date.now();
  const { result, missing } = lookup;
  const { isFailed, isEmpty } = result;
  const before = groupLabelCache.get(labelId);
  // A failed lookup says nothing about a title that is known.
  const value = isFailed ? before?.value ?? '' : result.value;
  const next: RelationTitleEntry = {
    value,
    isFailed,
    emptySince: isEmpty && !value ? before?.emptySince ?? now : undefined,
    missing,
    generation,
    updatedAt: now,
  };
  const readers = retainedGroupLabels.get(labelId);

  touchGroupLabelCache(labelId, next);
  readers?.forEach((reader) => {
    reader.loaders ??= loaders;
    missing.forEach((databaseId) => waitForTitles(reader, databaseId));
  });
  if (isFailed && missing.length === 0 && readers) failedGroupLabels.add(labelId);
  else failedGroupLabels.delete(labelId);
  // A TTL revalidation that confirms the same title must not wake
  // subscribers; re-rendering every grouped view on an unchanged
  // value is exactly the churn this cache exists to avoid.
  if (
    before?.value !== next.value ||
    before.isFailed !== next.isFailed ||
    before.emptySince !== next.emptySince ||
    wasLive !== groupLabelMembership.get(labelId)
  ) {
    emitGroupLabels([labelId]);
  }
}

/** Tells when a text differs from the one before. `loaders` are those of the view that needs the texts. */
export function subscribeRelationCache(cb: () => void, loaders: RelatedLoaders = {}) {
  const removeReader = addReader(loaders);

  listeners.add(cb);
  return () => {
    removeReader();
    listeners.delete(cb);
  };
}

/**
 * Group labels resolve independently of relation cell text, so they publish on
 * their own channel. Subscribers here are not woken by the per-cell lookups
 * that sorting and filtering trigger.
 */
export function subscribeRelationGroupLabels(cb: () => void) {
  groupLabelListeners.add(cb);
  return () => {
    groupLabelListeners.delete(cb);
  };
}

export function getRelationGroupLabelRevision() {
  return groupLabelRevision;
}

/** Subscribe only to the title this consumer reads, including invalidation. */
export function subscribeRelationGroupLabel(context: RelationGroupLabelKey, cb: () => void) {
  const labelId = getGroupLabelId(context);

  if (!labelId) return () => undefined;
  const subscribers = groupLabelKeyListeners.get(labelId) ?? new Set<() => void>();

  subscribers.add(cb);
  groupLabelKeyListeners.set(labelId, subscribers);
  return () => {
    subscribers.delete(cb);
    if (subscribers.size === 0) groupLabelKeyListeners.delete(labelId);
  };
}

/** Related roots, titles and membership all belong to the discarded generation. */
export function invalidateRelationCacheAfterRestore() {
  forgetRelatedDatabases();
  new Set([...cache.keys(), ...inflight.keys()]).forEach(bumpGeneration);
  cache.clear();
  const labels = new Set([
    ...groupLabelCache.keys(), ...groupLabelInflight.keys(), ...retainedGroupLabels.keys(),
    ...groupLabelKeyListeners.keys(),
  ]);

  labels.forEach(bumpGroupLabelGeneration);
  retainedGroupLabels.forEach((readers) => readers.forEach(stopWaiting));
  failedGroupLabels.clear();
  groupLabelMembership.clear();
  emit();
  emitGroupLabels(labels);
}

function stopWaiting({ waits }: TitleReader) {
  waits.forEach((stop) => stop());
  waits.clear();
}

export function invalidateRelationCell(cellId: string) {
  bumpGeneration(cellId);
}

function getGroupLabelId(context: RelationGroupLabelKey): string | undefined {
  const databaseId = parseRelationTypeOption(context.relationField).database_id;

  if (!databaseId || !context.relatedRowId) return undefined;

  return `${databaseId}:${context.relatedRowId}`;
}

/**
 * Pins labels used by a mounted grouping so the bounded LRU only evicts
 * inactive entries. The cache may exceed its soft limit when a single active
 * grouping contains more labels; it returns to the limit after release.
 *
 * With the loaders of its view, titles that are missing are looked up again
 * when they can be had, also if somebody else had asked for them first.
 */
export function retainRelationGroupLabels(
  contexts: readonly RelationGroupLabelKey[],
  loaders?: RelatedLoaders
): () => void {
  const reader: TitleReader = { titles: new Map(), loaders, waits: new Map() };
  const removeReader = addReader(loaders ?? {});

  contexts.forEach((context) => {
    const labelId = getGroupLabelId(context);

    if (labelId) reader.titles.set(labelId, context);
  });
  reader.titles.forEach((_key, labelId) => {
    const readers = retainedGroupLabels.get(labelId) ?? new Set();
    const cached = groupLabelCache.get(labelId);

    readers.add(reader);
    retainedGroupLabels.set(labelId, readers);
    cached?.missing.forEach((databaseId) => waitForTitles(reader, databaseId));
    if (cached?.isFailed && cached.missing.length === 0) failedGroupLabels.add(labelId);
  });

  let released = false;

  return () => {
    if (released) return;
    released = true;
    removeReader();
    stopWaiting(reader);
    reader.titles.forEach((_key, labelId) => {
      const readers = retainedGroupLabels.get(labelId);

      if (!readers?.delete(reader) || readers.size > 0) return;
      retainedGroupLabels.delete(labelId);
      failedGroupLabels.delete(labelId);
    });
    pruneGroupLabelCacheToLimit();
  };
}

/**
 * Pure read of the last resolved primary-field title, or '' when nothing has
 * resolved yet. Safe to call while rendering: it never starts work and never
 * mutates module state. Pair it with ensureRelationGroupLabel in an effect.
 */
export function readRelationGroupLabel(context: RelationGroupLabelKey): string {
  if (context.relationField.doc && isDatabaseHistoryDocumentImmutable(context.relationField.doc as YDoc)) {
    return context.relatedRowId;
  }

  const labelId = getGroupLabelId(context);

  if (!labelId || groupLabelMembership.get(labelId) === false) return '';

  return groupLabelCache.get(labelId)?.value ?? '';
}

/**
 * Unlike a blank title, a known deleted row is absent from a formula's list.
 * Undefined until a lookup of the title has ended.
 */
export function readFormulaRelationTitle(context: RelationGroupLabelKey): string | null | undefined {
  if (context.relationField.doc && isDatabaseHistoryDocumentImmutable(context.relationField.doc as YDoc)) {
    return context.relatedRowId;
  }

  const labelId = getGroupLabelId(context);

  if (!labelId) return '';
  if (groupLabelMembership.get(labelId) === false) return null;
  return groupLabelCache.get(labelId)?.value;
}

/** Since when a title is not known although it was looked up, and may still come. Undefined otherwise. */
export function relationTitleEmptySince(context: RelationGroupLabelKey): number | undefined {
  const labelId = getGroupLabelId(context);

  return labelId ? groupLabelCache.get(labelId)?.emptySince : undefined;
}

/**
 * Starts one bounded lookup when the cached title is missing or past its TTL.
 * This mutates module state and schedules async work, so call it from an
 * effect rather than during render.
 */
export function ensureRelationGroupLabel(context: RelationGroupLabelContext): void {
  if (context.relationField.doc && isDatabaseHistoryDocumentImmutable(context.relationField.doc as YDoc)) return;

  const labelId = getGroupLabelId(context);

  if (!labelId || groupLabelInflight.has(labelId)) return;
  const generation = getGroupLabelGeneration(labelId);
  const cached = groupLabelCache.get(labelId);
  const maxAgeMs = cached?.isFailed ? RELATION_FAILED_TTL_MS : RELATION_CACHE_TTL_MS;

  if (cached?.generation === generation && stillCounts(cached, maxAgeMs, context)) return;
  groupLabelInflight.set(labelId, lookUpGroupLabel(context, labelId, generation));
}

async function readText(context: RelationComputeContext, cellId: string, generation: number) {
  const isCurrent = () => getGeneration(cellId) === generation;
  const haveReadersLeft = watchReaders(context);
  const computed = await computeWithRelatedDatabases(
    (relatedDatabase) => computeRelationCellValue(context, relatedDatabase),
    {
      peek: (databaseId) => peekRelatedDatabase(databaseId, context),
      open: (databaseId) => openRelatedDatabase(databaseId, context),
      slots: semaphore,
      isNeeded: () => isCurrent() && !haveReadersLeft(),
    }
  ).catch((error: unknown) => {
    if (isViewClosed(context)) return undefined;
    Log.error('Failed to compute relation cell', error);
    return { result: '', missing: [] };
  });

  if (!isCurrent()) return;
  inflight.delete(cellId);
  // If its view was closed, others have to read the text for themselves.
  if (computed && !storeText(cellId, generation, computed.result, computed.missing)) return;
  emit();
}

/** Whether the text differs from the one before. */
function storeText(cellId: string, generation: number, value: string, missing: readonly string[]): boolean {
  const now = Date.now();
  const before = cache.get(cellId)?.value;

  cache.set(cellId, { value, missing, generation, updatedAt: now, lastAccessedAt: now });
  return before !== value;
}

/**
 * The text of a cell as far as it is known. Another one is read in the background. `onMissing` is told if
 * the text lacks its related database.
 */
export function readRelationCellText(context: RelationComputeContext, onMissing?: (databaseId: string) => void): string {
  if (isDatabaseHistoryDocumentImmutable(context.baseDoc)) {
    return getRelationRowIdsFromCell(context.row.get(YjsDatabaseKey.cells)?.get(context.fieldId)).join(', ');
  }

  pruneCache();
  if (!context.row || !context.relationField || !context.database) return '';
  const cellId = `${context.rowId}:${context.fieldId}`;
  const generation = getGeneration(cellId);
  const cached = cache.get(cellId);

  if (cached) cached.lastAccessedAt = Date.now();
  if (
    !(cached?.generation === generation && stillCounts(cached, RELATION_CACHE_TTL_MS, context)) &&
    !inflight.has(cellId)
  ) {
    inflight.set(cellId, readText(context, cellId, generation));
  }

  cached?.missing.forEach((databaseId) => onMissing?.(databaseId));
  return cached?.value ?? '';
}
