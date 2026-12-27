import Big from 'big.js';

import { parseYDatabaseCellToCell } from '@/application/database-yjs/cell.parse';
import { DateTimeCell, RollupListItem } from '@/application/database-yjs/cell.type';
import { waitForDatabaseHydration } from '@/application/database-yjs/database.hydration';
import { CalculationType, FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import { decodeCellToText } from '@/application/database-yjs/decode';
import { getDateCellStr, getRowTimeString } from '@/application/database-yjs/fields/date/utils';
import { EnhancedBigStats } from '@/application/database-yjs/fields/number/EnhancedBigStats';
import { NumberFormat } from '@/application/database-yjs/fields/number/number.type';
import { parseNumberTypeOptions, stringifyDesktopNumberValue } from '@/application/database-yjs/fields/number/parse';
import { parseRelationTypeOption } from '@/application/database-yjs/fields/relation/parse';
import { readRollupCondition } from '@/application/database-yjs/fields/rollup/condition';
import { parseRollupTypeOption } from '@/application/database-yjs/fields/rollup/parse';
import { parseCheckboxValue } from '@/application/database-yjs/fields/text/utils';
import {
  formulaPredicateFieldType,
  formulaResultToDateCell,
  predicateFieldTypeForResult,
} from '@/application/database-yjs/formula/filter';
import { isDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { readRelationMembership } from '@/application/database-yjs/relation/cache';
import { getRelationRowIdsFromCell } from '@/application/database-yjs/relation/cell';
import { waitForDatabaseRowHydration } from '@/application/database-yjs/row.hydration';
import { getRowKey } from '@/application/database-yjs/row_meta';
import {
  LoadViewOptions,
  RowId,
  YDatabase,
  YDatabaseField,
  YDatabaseFields,
  YDatabaseRow,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';
import { canonicalizeUserUid } from '@/application/user-uid';

import { ComputedDependencyError, ComputedSession, enterComputedCell, evaluateRollupFormula } from './computed';
import { rememberRollupTarget } from './filter';

import type { RollupSourceSync } from './source-sync';

export type RollupFilterCell = {
  data: unknown;
  text: string;
  date?: DateTimeCell;
};

export type RollupCellValue = {
  /** An observed source is still hydrating. Its aggregate is not an empty value. */
  pending?: boolean;
  error?: string;
  value: string;
  rawNumeric?: number;
  rawDate?: DateTimeCell;
  filterCells?: RollupFilterCell[];
  targetField?: YDatabaseField;
  list?: string[];
  listItems?: RollupListItem[];
  targetFieldType?: FieldType;
};

type RelatedViewLoader = (
  viewId: string,
  isSubDocument?: boolean,
  loadAwareness?: boolean,
  options?: LoadViewOptions
) => Promise<YDoc | null>;

type RollupCacheEntry = RollupCellValue & {
  generation: number;
  updatedAt: number;
  lastAccessedAt: number;
};

export type RollupComputeContext = RollupSourceSync & {
  workspaceId?: string;
  /** Scoped source observers own their document cache and must see load failures. */
  loadSourceDocumentsDirectly?: boolean;
  requireLoadedSources?: boolean;
  isRowDenied?: (databaseId: string, rowId: string) => boolean;
  baseDoc: YDoc;
  database: YDatabase;
  rollupField: YDatabaseField;
  row: YDatabaseRow;
  rowId: RowId;
  fieldId: string;
  loadView?: RelatedViewLoader;
  createRow?: (rowKey: string) => Promise<YDoc>;
  getViewIdFromDatabaseId?: (databaseId: string) => Promise<string | null>;
};

const ROLLUP_CACHE_TTL_MS = 5_000;
const ROLLUP_CACHE_PRUNE_INTERVAL_MS = 2_000;
const ROLLUP_CACHE_MAX = 5_000;
const ROLLUP_MAX_CONCURRENCY = 4;
const ROLLUP_RELATED_DOC_CACHE_MAX = 50;

class Semaphore {
  private count = 0;
  private queue: Array<(release: () => void) => void> = [];

  constructor(private readonly max: number) {}

  async acquire(): Promise<() => void> {
    if (this.count < this.max) {
      this.count += 1;
      return () => this.release();
    }

    return new Promise((resolve) => {
      this.queue.push((release) => resolve(release));
    });
  }

  private release() {
    this.count = Math.max(0, this.count - 1);
    const next = this.queue.shift();

    if (!next) return;
    this.count += 1;
    next(() => this.release());
  }
}

const semaphore = new Semaphore(ROLLUP_MAX_CONCURRENCY);
const cache = new Map<string, RollupCacheEntry>();
const inflight = new Map<string, Promise<RollupCellValue>>();
const generations = new Map<string, number>();
const listeners = new Map<string, Set<(value: RollupCellValue) => void>>();
const globalListeners = new Set<() => void>();
const relatedDocCache = new Map<string, Promise<YDoc | null>>();
const loaderIds = new WeakMap<RelatedViewLoader, number>();
let nextLoaderId = 0;
let lastPruneAt = 0;

function getGeneration(cellId: string) {
  return generations.get(cellId) ?? 0;
}

function bumpGeneration(cellId: string) {
  const next = getGeneration(cellId) + 1;

  generations.set(cellId, next);
  // Retain the last result for synchronous filters while a new generation loads.
  // Async reads still require the current generation before returning a value.
  inflight.delete(cellId);
  return next;
}

function clearInflightIfOwned(cellId: string, promise: Promise<RollupCellValue>) {
  if (inflight.get(cellId) === promise) {
    inflight.delete(cellId);
  }
}

function isEntryFresh(entry: RollupCacheEntry, generation: number) {
  if (entry.generation !== generation) return false;
  return Date.now() - entry.updatedAt <= ROLLUP_CACHE_TTL_MS;
}

export function subscribeRollupCell(cellId: string, cb: (value: RollupCellValue) => void) {
  const set = listeners.get(cellId) ?? new Set();

  set.add(cb);
  listeners.set(cellId, set);
  return () => {
    const current = listeners.get(cellId);

    if (!current) return;
    current.delete(cb);
    if (current.size === 0) listeners.delete(cellId);
  };
}

export function subscribeRollupCache(cb: () => void) {
  globalListeners.add(cb);
  return () => {
    globalListeners.delete(cb);
  };
}

/** Retire derived values and outstanding loads before notifying mounted consumers. */
export function invalidateRollupCacheAfterRestore() {
  relatedDocCache.clear();
  const cells = new Set([...cache.keys(), ...inflight.keys(), ...listeners.keys()]);

  cells.forEach(bumpGeneration);
  cache.clear();
  cells.forEach((cellId) => listeners.get(cellId)?.forEach((notify) => notify({ value: '' })));
  globalListeners.forEach((notify) => notify());
}

export function invalidateRollupCell(cellId: string) {
  bumpGeneration(cellId);
}

function emit(cellId: string, value: RollupCellValue) {
  const subs = listeners.get(cellId);

  if (subs) {
    subs.forEach((cb) => cb(value));
  }

  globalListeners.forEach((cb) => cb());
}

function getCachedValue(cellId: string): RollupCacheEntry | undefined {
  const entry = cache.get(cellId);

  if (entry) {
    entry.lastAccessedAt = Date.now();
    cache.delete(cellId);
    cache.set(cellId, entry);
  }

  return entry;
}

function pruneCache(now = Date.now()) {
  if (cache.size <= ROLLUP_CACHE_MAX || now - lastPruneAt < ROLLUP_CACHE_PRUNE_INTERVAL_MS) return;
  lastPruneAt = now;

  // Expiry triggers revalidation, not an empty cell. Keep the last resolved
  // value so filters/sorts stay stable while the replacement is computed.
  // Evict the least recently used inactive entries; active views may exceed
  // the soft limit without losing values on every condition pass.
  for (const [cellId, entry] of cache) {
    if (listeners.has(cellId) || inflight.has(cellId) || now - entry.lastAccessedAt <= ROLLUP_CACHE_TTL_MS) continue;

    cache.delete(cellId);
    if (cache.size <= ROLLUP_CACHE_MAX) return;
  }
}

function touchRelatedDocCache(viewId: string, promise: Promise<YDoc | null>) {
  relatedDocCache.delete(viewId);
  relatedDocCache.set(viewId, promise);

  if (relatedDocCache.size > ROLLUP_RELATED_DOC_CACHE_MAX) {
    const oldestKey = relatedDocCache.keys().next().value;

    if (oldestKey) {
      relatedDocCache.delete(oldestKey);
    }
  }
}

async function loadRelatedDoc(
  viewId: string,
  databaseId: string,
  loadView?: RelatedViewLoader,
  requireLoadedSources = false,
  direct = false
) {
  if (requireLoadedSources) {
    const doc = await loadView?.(viewId, false, false, { databaseId, databaseMetadataOnly: true });

    if (!doc || !(await waitForDatabaseHydration(doc))) {
      throw new Error(`Related database ${databaseId} could not be loaded for formula conversion`);
    }

    return doc;
  }

  if (!loadView) return null;
  if (direct) return loadView(viewId, false, false, { databaseId, databaseMetadataOnly: true });
  let loaderId = loaderIds.get(loadView);

  if (loaderId === undefined) {
    loaderId = ++nextLoaderId;
    loaderIds.set(loadView, loaderId);
  }

  const cacheKey = `${loaderId}:${databaseId}:${viewId}`;
  const cached = relatedDocCache.get(cacheKey);

  if (cached) {
    touchRelatedDocCache(cacheKey, cached);
    return cached.then((doc) => relatedDocCache.get(cacheKey) === cached ? doc : null);
  }

  const promise: Promise<YDoc | null> = loadView(viewId, false, false, { databaseId, databaseMetadataOnly: true }).then(
    (doc) => {
      // A pre-restore request must not return or evict a newer replacement request.
      if (relatedDocCache.get(cacheKey) !== promise) return null;
      if (!doc) relatedDocCache.delete(cacheKey);
      return doc;
    },
    () => {
      if (relatedDocCache.get(cacheKey) === promise) relatedDocCache.delete(cacheKey);
      return null;
    }
  );

  touchRelatedDocCache(cacheKey, promise);
  return promise;
}

function isEmptyValue(value: string) {
  return value.trim() === '';
}

function getPrimaryFieldId(database: YDatabase): string | undefined {
  const fields = database?.get(YjsDatabaseKey.fields);

  return Array.from(fields?.keys() || []).find((fieldId) => fields?.get(fieldId)?.get(YjsDatabaseKey.is_primary));
}

/**
 * A Rollup whose target is itself a Relation yields row ids, not text. Resolving
 * them needs a second hop into the database that Relation points at, mirroring
 * how a Relation cell renders its own value.
 */
type RelationTargetResolver = {
  doc: YDoc;
  viewId: string;
  primaryFieldId: string;
  primaryField: YDatabaseField;
};

async function createRelationTargetResolver(
  targetField: YDatabaseField,
  context: RollupComputeContext
): Promise<RelationTargetResolver | null> {
  const targetRelationOption = parseRelationTypeOption(targetField);

  if (!targetRelationOption?.database_id) return null;

  const viewId = await context.getViewIdFromDatabaseId?.(targetRelationOption.database_id);

  if (!viewId) return null;

  const doc = await loadRelatedDoc(
    viewId,
    targetRelationOption.database_id,
    context.loadView,
    context.requireLoadedSources,
    context.loadSourceDocumentsDirectly
  );

  if (!doc) return null;

  const database = doc.getMap(YjsEditorKey.data_section)?.get(YjsEditorKey.database) as YDatabase | undefined;

  if (!database) return null;

  const primaryFieldId = getPrimaryFieldId(database);

  if (!primaryFieldId) return null;

  const primaryField = (database.get(YjsDatabaseKey.fields) as YDatabaseFields | undefined)?.get(primaryFieldId);

  if (!primaryField) return null;

  return { doc, viewId, primaryFieldId, primaryField };
}

/**
 * Row ids that no longer resolve are dropped rather than shown raw, matching how
 * a Relation cell renders. An observed shell is pending until hydration.
 */
async function resolveRelationTargetItems(
  nestedRowIds: RowId[],
  resolver: RelationTargetResolver,
  context: RollupComputeContext,
  session: ComputedSession
): Promise<RollupListItem[] | undefined> {
  if (!nestedRowIds.length) return [];
  if (!context.createRow) return;

  const items = await Promise.all(
    nestedRowIds.map(async (nestedRowId): Promise<RollupListItem | null | undefined> => {
      const nestedRowDoc = await context.createRow?.(getRowKey(resolver.doc.guid, nestedRowId));

      if (!nestedRowDoc) return null;
      session.observe?.(nestedRowDoc);
      const nestedRow = nestedRowDoc.getMap(YjsEditorKey.data_section)?.get(YjsEditorKey.database_row) as
        | YDatabaseRow
        | undefined;

      if (!nestedRow) return readRelationMembership(resolver.doc)?.has(nestedRowId) === false ? null : undefined;
      const primaryCell = nestedRow.get(YjsDatabaseKey.cells)?.get(resolver.primaryFieldId);

      if (!primaryCell) return null;
      const label = decodeCellToText(primaryCell, resolver.primaryField);

      if (isEmptyValue(label)) return null;
      return { label, rowId: nestedRowId, viewId: resolver.viewId };
    })
  );

  if (items.includes(undefined)) return;
  return items.filter((item): item is RollupListItem => item !== null && item !== undefined);
}

function parseNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = EnhancedBigStats.parse(value);

    if (!parsed) return null;
    const asNumber = Number(parsed);

    return Number.isNaN(asNumber) ? null : asNumber;
  }

  return null;
}

function normalizeTimestamp(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const raw = typeof value === 'number' ? value : Number(value);

  if (Number.isNaN(raw)) return null;
  const abs = Math.abs(raw);

  if (abs >= 1_000_000_000_000) {
    return Math.floor(raw / 1000);
  }

  return raw;
}

function formatDuration(seconds: number): string {
  const days = Math.floor(seconds / 86400);

  if (days >= 365) {
    const years = Math.floor(days / 365);
    const remainingDays = days % 365;

    if (remainingDays > 0) {
      return `${years} year${years > 1 ? 's' : ''}, ${remainingDays} day${remainingDays > 1 ? 's' : ''}`;
    }

    return `${years} year${years > 1 ? 's' : ''}`;
  }

  if (days > 0) {
    return `${days} day${days > 1 ? 's' : ''}`;
  }

  const hours = Math.floor(seconds / 3600);

  if (hours > 0) {
    return `${hours} hour${hours > 1 ? 's' : ''}`;
  }

  const minutes = Math.floor(seconds / 60);

  return `${minutes} minute${minutes !== 1 ? 's' : ''}`;
}

function formatNumericResult(field: YDatabaseField, value: number): string {
  const fieldType = Number(field.get(YjsDatabaseKey.type)) as FieldType;

  if (fieldType === FieldType.Number || fieldType === FieldType.Formula) {
    const format = parseNumberTypeOptions(field).format;

    return EnhancedBigStats.formatValue(value.toFixed(2), format);
  }

  return value.toFixed(2);
}

function formatDateValue(field: YDatabaseField, timestampSeconds: number, cellIncludesTime?: boolean): string {
  const fieldType = Number(field.get(YjsDatabaseKey.type)) as FieldType;

  if (fieldType === FieldType.CreatedTime || fieldType === FieldType.LastEditedTime) {
    return getRowTimeString(field, String(timestampSeconds)) ?? '';
  }

  const typeOptionMap = field.get(YjsDatabaseKey.type_option);
  const typeOption = typeOptionMap?.get(String(FieldType.DateTime));
  const includeTimeRaw = typeOption?.get(YjsDatabaseKey.include_time);
  const includeTime =
    cellIncludesTime ?? (typeof includeTimeRaw === 'boolean' ? includeTimeRaw : Boolean(includeTimeRaw));
  const dateCell: DateTimeCell = {
    createdAt: 0,
    lastModified: 0,
    fieldType: FieldType.DateTime,
    data: String(timestampSeconds),
    includeTime,
    isRange: false,
    endTimestamp: undefined,
    reminderId: undefined,
  };

  return getDateCellStr({ cell: dateCell, field });
}

async function computeRollupInSession(context: RollupComputeContext, parent: ComputedSession): Promise<RollupCellValue> {
  const session = enterComputedCell(context, parent);

  return computeRollupCellValue(
    {
      ...context,
      createRow: context.createRow
        ? async (key) => {
            if (session.signal?.aborted) throw new DOMException('Rollup observation cancelled', 'AbortError');
            const doc = await context.createRow!(key);

            if (session.signal?.aborted) throw new DOMException('Rollup observation cancelled', 'AbortError');
            if (doc) session.observe?.(doc);
            return doc;
          }
        : undefined,
    },
    session
  );
}

/** Child computations bypass the outer semaphore and shared in-flight cache. */
export async function evaluateRollupCell(
  context: RollupComputeContext,
  session?: ComputedSession
): Promise<RollupCellValue> {
  try {
    return await computeRollupInSession(context, session ?? { path: new Set(), now: Date.now() });
  } catch (error) {
    if (error instanceof ComputedDependencyError && !context.requireLoadedSources)
      return { value: '', error: error.message };
    if (context.requireLoadedSources || context.loadSourceDocumentsDirectly) throw error;
    return { value: '', error: error instanceof Error ? error.message : 'Rollup source could not be loaded' };
  }
}

export async function inspectRollupCell(
  context: RollupComputeContext,
  session: ComputedSession
): Promise<RollupCellValue> {
  const release = await semaphore.acquire();

  try {
    return await evaluateRollupCell(context, session);
  } finally {
    release();
  }
}

async function computeRollupCellValue(
  context: RollupComputeContext,
  session: ComputedSession
): Promise<RollupCellValue> {
  const { rollupField, database, row } = context;
  const rollupOption = parseRollupTypeOption(rollupField);

  if (!rollupOption || !rollupOption.relation_field_id) {
    return { value: '' };
  }

  const relationField = (database.get(YjsDatabaseKey.fields) as YDatabaseFields | undefined)?.get(
    rollupOption.relation_field_id
  );

  if (!relationField || Number(relationField.get(YjsDatabaseKey.type)) !== FieldType.Relation) {
    return { value: '' };
  }

  const relationOption = parseRelationTypeOption(relationField);

  if (!relationOption?.database_id) {
    return { value: '' };
  }

  const relationCell = row?.get(YjsDatabaseKey.cells)?.get(rollupOption.relation_field_id);
  const relatedRowIds = getRelationRowIdsFromCell(relationCell).filter(
    (id) => !context.isRowDenied?.(relationOption.database_id, id)
  );

  const showAs = (rollupOption.show_as ?? RollupDisplayMode.Calculated) as RollupDisplayMode;
  const calculationType = (rollupOption.calculation_type ?? CalculationType.Count) as CalculationType;
  const isCountAll = showAs === RollupDisplayMode.Calculated && calculationType === CalculationType.Count;
  const totalRelated = relatedRowIds.length;
  const conditionValue = rollupOption.condition_value ?? '';
  const conditionIds = new Set(readRollupCondition(conditionValue));

  if (!rollupOption.target_field_id) {
    return isCountAll ? { value: String(totalRelated), rawNumeric: totalRelated } : { value: '' };
  }

  const viewId = await context.getViewIdFromDatabaseId?.(relationOption.database_id);

  if (!viewId) return { value: '' };

  const relatedDoc = await loadRelatedDoc(
    viewId,
    relationOption.database_id,
    context.loadView,
    context.requireLoadedSources,
    context.loadSourceDocumentsDirectly
  );

  if (!relatedDoc) return { value: '' };

  session.observe?.(relatedDoc);
  const relatedRoot = relatedDoc.getMap(YjsEditorKey.data_section);
  const relatedDatabase = relatedRoot?.get(YjsEditorKey.database) as YDatabase | undefined;
  const relatedFields = relatedDatabase?.get(YjsDatabaseKey.fields);
  const targetField = relatedFields?.get(rollupOption.target_field_id);

  if (!relatedDatabase || !relatedFields) return { value: '', pending: true };
  if (!targetField) return { value: '' };

  rememberRollupTarget(rollupField, targetField);
  const storedTargetType = Number(targetField.get(YjsDatabaseKey.type)) as FieldType;
  let targetFieldType =
    storedTargetType === FieldType.Formula ? formulaPredicateFieldType(targetField, relatedFields) : storedTargetType;
  const withTargetFieldType = (result: RollupCellValue): RollupCellValue => ({
    ...result,
    targetFieldType,
    targetField,
  });

  // Count All only needs the permitted link IDs. Permanent conversions still
  // validate every source before writing the result.
  if (isCountAll && !context.requireLoadedSources) {
    return withTargetFieldType({ value: String(totalRelated), rawNumeric: totalRelated });
  }

  if (totalRelated === 0) {
    if (showAs === RollupDisplayMode.OriginalList || showAs === RollupDisplayMode.UniqueList) {
      return withTargetFieldType({ value: '', list: [], listItems: [], filterCells: [] });
    }

    switch (calculationType) {
      case CalculationType.Count:
      case CalculationType.CountEmpty:
      case CalculationType.CountNonEmpty:
      case CalculationType.CountUnique:
      case CalculationType.CountChecked:
      case CalculationType.CountUnchecked:
        return withTargetFieldType({ value: '0', rawNumeric: 0 });
      case CalculationType.CountValue:
        return withTargetFieldType(conditionIds.size ? { value: '0', rawNumeric: 0 } : { value: '' });
      default:
        return withTargetFieldType({ value: '' });
    }
  }

  const relationTargetResolver =
    targetFieldType === FieldType.Relation ? await createRelationTargetResolver(targetField, context) : null;

  if (relationTargetResolver) session.observe?.(relationTargetResolver.doc);
  const values: string[] = [];
  const numericValues: number[] = [];
  const timestampValues: number[] = [];
  const datesByTimestamp = new Map<number, DateTimeCell>();
  const checkboxValues: boolean[] = [];
  const selectValues: string[][] = [];
  const nonEmptyFlags: boolean[] = [];
  const collectedListItems: RollupListItem[] = [];
  const filterCells: RollupFilterCell[] = [];

  const nestedDatabaseId =
    targetFieldType === FieldType.Relation ? parseRelationTypeOption(targetField).database_id : undefined;

  for (const relatedRowId of relatedRowIds) {
    if (session.signal?.aborted) throw new DOMException('Rollup observation cancelled', 'AbortError');
    if (!context.createRow) return withTargetFieldType({ value: '', pending: true });
    const rowKey = getRowKey(relatedDoc.guid, relatedRowId);
    const relatedRowDoc = await context.createRow(rowKey);

    session.observe?.(relatedRowDoc);
    const relatedRowRoot = relatedRowDoc.getMap(YjsEditorKey.data_section);
    const relatedRow = relatedRowRoot?.get(YjsEditorKey.database_row) as YDatabaseRow | undefined;

    if (!relatedRow) {
      if (readRelationMembership(relatedDoc)?.has(relatedRowId) === false) continue;
      return withTargetFieldType({ value: '', pending: true });
    }

    const cell = relatedRow.get(YjsDatabaseKey.cells)?.get(rollupOption.target_field_id);
    const parsedCell = cell ? parseYDatabaseCellToCell(cell, targetField) : undefined;
    let parsedData = parsedCell?.data;
    let filterData = parsedData;
    let date: DateTimeCell | undefined;

    if (targetFieldType === FieldType.DateTime && cell) {
      date = parsedCell as DateTimeCell;
    }

    let text = '';

    if (storedTargetType === FieldType.Formula) {
      const result = await evaluateRollupFormula(
        {
          ...context,
          baseDoc: relatedDoc,
          database: relatedDatabase,
          rollupField: targetField,
          fieldId: rollupOption.target_field_id,
          row: relatedRow,
          rowId: relatedRowId,
        },
        session,
        computeRollupInSession
      );

      // A related property can supply the formula's type only after loading
      // its schema. Never publish a partial aggregate while a row is pending.
      if (result.pending) return withTargetFieldType({ value: '', pending: true });
      if (result.resultType !== 'any') targetFieldType = predicateFieldTypeForResult(result.resultType);
      text = result.error ? '' : result.text;
      parsedData = result.rawNumeric ?? result.rawBoolean ?? result.rawDate?.start ?? text;
      filterData = parsedData;
      date = formulaResultToDateCell(result) ?? undefined;
      if (result.rawDate) timestampValues.push(result.rawDate.start);
    } else if (targetFieldType === FieldType.CreatedTime) {
      const ts = normalizeTimestamp(relatedRow.get(YjsDatabaseKey.created_at));

      if (ts !== null) {
        text = formatDateValue(targetField, ts);
        timestampValues.push(ts);
        date = { data: String(ts), fieldType: FieldType.DateTime, createdAt: 0, lastModified: 0 };
      }
    } else if (targetFieldType === FieldType.LastEditedTime) {
      const ts = normalizeTimestamp(relatedRow.get(YjsDatabaseKey.last_modified));

      if (ts !== null) {
        text = formatDateValue(targetField, ts);
        timestampValues.push(ts);
        date = { data: String(ts), fieldType: FieldType.DateTime, createdAt: 0, lastModified: 0 };
      }
    } else if (targetFieldType === FieldType.CreatedBy || targetFieldType === FieldType.LastEditedBy) {
      const uid = canonicalizeUserUid(
        relatedRow.get(
          targetFieldType === FieldType.CreatedBy ? YjsDatabaseKey.created_by : YjsDatabaseKey.last_edited_by
        )
      );

      filterData = JSON.stringify(uid === null ? [] : [uid]);
      text = uid ?? '';
    } else if (targetFieldType === FieldType.Relation) {
      const ids = getRelationRowIdsFromCell(cell).filter(
        (id) => !nestedDatabaseId || !context.isRowDenied?.(nestedDatabaseId, id)
      );
      const relationItems = relationTargetResolver
        ? await resolveRelationTargetItems(ids, relationTargetResolver, context, session)
        : [];

      if (!relationItems) return withTargetFieldType({ value: '', pending: true });
      filterData = ids;
      text = relationItems.map((item) => item.label).join(', ');
      collectedListItems.push(...relationItems);
    } else if (cell) {
      text = decodeCellToText(cell, targetField);
      if (targetFieldType === FieldType.DateTime) {
        const ts = normalizeTimestamp(parsedData);

        if (ts !== null) {
          timestampValues.push(ts);
        }
      }
    }

    if (targetFieldType === FieldType.Number && parsedData !== undefined && parsedData !== '') {
      text = stringifyDesktopNumberValue(String(parsedData), parseNumberTypeOptions(targetField).format);
      // Native number list predicates use displayed percent units, once.
      try {
        filterData = new Big(String(parsedData))
          .times(parseNumberTypeOptions(targetField).format === NumberFormat.Percent ? 100 : 1)
          .toFixed();
      } catch {
        filterData = '';
      }
    }

    if (date) {
      const timestamp = normalizeTimestamp(date.data);

      if (timestamp !== null) datesByTimestamp.set(timestamp, date);
    }

    filterCells.push({ data: filterData, text, date });
    values.push(text);
    nonEmptyFlags.push(!isEmptyValue(text));

    if (targetFieldType !== FieldType.Relation && !isEmptyValue(text)) {
      collectedListItems.push({ label: text, rowId: relatedRowId, viewId });
    }

    if (targetFieldType === FieldType.Number) {
      const numeric = parseNumber(parsedData ?? text);

      if (numeric !== null) {
        numericValues.push(numeric);
      }
    }

    if (targetFieldType === FieldType.Checkbox) {
      const checkboxInput =
        typeof parsedData === 'string' || typeof parsedData === 'number' || typeof parsedData === 'boolean'
          ? parsedData
          : text;

      checkboxValues.push(parseCheckboxValue(checkboxInput));
    }

    if (targetFieldType === FieldType.SingleSelect || targetFieldType === FieldType.MultiSelect) {
      const ids =
        typeof parsedData === 'string'
          ? parsedData
              .split(',')
              .map((id) => id.trim())
              .filter(Boolean)
          : [];

      selectValues.push(ids);
    }
  }

  if (showAs === RollupDisplayMode.OriginalList || showAs === RollupDisplayMode.UniqueList) {
    const listItems: RollupListItem[] = [];
    const seen = new Set<string>();

    collectedListItems.forEach((item) => {
      if (showAs === RollupDisplayMode.UniqueList) {
        if (seen.has(item.label)) return;
        seen.add(item.label);
      }

      listItems.push(item);
    });
    const list = listItems.map((item) => item.label);

    return withTargetFieldType({ value: list.join(', '), list, listItems, filterCells });
  }

  const emptyCount = nonEmptyFlags.filter((isNonEmpty) => !isNonEmpty).length;
  const nonEmptyCount = nonEmptyFlags.filter(Boolean).length;

  const calculatedValue = (() => {
    switch (calculationType) {
      case CalculationType.Count:
        return { value: String(totalRelated), rawNumeric: totalRelated };
      case CalculationType.CountEmpty:
        return { value: String(emptyCount), rawNumeric: emptyCount };
      case CalculationType.CountNonEmpty:
        return { value: String(nonEmptyCount), rawNumeric: nonEmptyCount };
      case CalculationType.Sum: {
        if (numericValues.length === 0) return { value: '' };
        const sum = numericValues.reduce((acc, v) => acc + v, 0);

        return { value: formatNumericResult(targetField, sum), rawNumeric: sum };
      }

      case CalculationType.Average: {
        if (numericValues.length === 0) return { value: '' };
        const avg = numericValues.reduce((acc, v) => acc + v, 0) / numericValues.length;

        return { value: formatNumericResult(targetField, avg), rawNumeric: avg };
      }

      case CalculationType.Min: {
        if (numericValues.length === 0) return { value: '' };
        const min = Math.min(...numericValues);

        return { value: formatNumericResult(targetField, min), rawNumeric: min };
      }

      case CalculationType.Max: {
        if (numericValues.length === 0) return { value: '' };
        const max = Math.max(...numericValues);

        return { value: formatNumericResult(targetField, max), rawNumeric: max };
      }

      case CalculationType.Median: {
        if (numericValues.length === 0) return { value: '' };
        const sorted = [...numericValues].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];

        return { value: formatNumericResult(targetField, median), rawNumeric: median };
      }

      case CalculationType.NumberRange: {
        if (numericValues.length < 2) return { value: '' };
        const min = Math.min(...numericValues);
        const max = Math.max(...numericValues);
        const range = max - min;

        return { value: formatNumericResult(targetField, range), rawNumeric: range };
      }

      case CalculationType.NumberMode: {
        if (numericValues.length === 0) return { value: '' };
        const frequency = new Map<number, number>();

        numericValues.forEach((value) => {
          const key = Math.round(value * 100) / 100;

          frequency.set(key, (frequency.get(key) ?? 0) + 1);
        });
        let mode = numericValues[0];
        let maxCount = 0;

        frequency.forEach((count, key) => {
          if (count > maxCount) {
            maxCount = count;
            mode = key;
          }
        });
        return { value: formatNumericResult(targetField, mode), rawNumeric: mode };
      }

      case CalculationType.DateEarliest: {
        if (timestampValues.length === 0) return { value: '' };
        const earliest = Math.min(...timestampValues);

        return {
          value: formatDateValue(targetField, earliest, datesByTimestamp.get(earliest)?.includeTime),
          rawDate: {
            data: String(earliest),
            fieldType: FieldType.DateTime,
            createdAt: 0,
            lastModified: 0,
            includeTime: datesByTimestamp.get(earliest)?.includeTime,
          } as DateTimeCell,
        };
      }

      case CalculationType.DateLatest: {
        if (timestampValues.length === 0) return { value: '' };
        const latest = Math.max(...timestampValues);

        return {
          value: formatDateValue(targetField, latest, datesByTimestamp.get(latest)?.includeTime),
          rawDate: {
            data: String(latest),
            fieldType: FieldType.DateTime,
            createdAt: 0,
            lastModified: 0,
            includeTime: datesByTimestamp.get(latest)?.includeTime,
          } as DateTimeCell,
        };
      }

      case CalculationType.DateRange: {
        if (timestampValues.length < 2) return { value: '' };
        const min = Math.min(...timestampValues);
        const max = Math.max(...timestampValues);

        return {
          value: formatDuration(max - min),
          rawDate: {
            data: String(min),
            endTimestamp: String(max),
            isRange: true,
            includeTime: Boolean(datesByTimestamp.get(min)?.includeTime || datesByTimestamp.get(max)?.includeTime),
            fieldType: FieldType.DateTime,
            createdAt: 0,
            lastModified: 0,
          } as DateTimeCell,
        };
      }

      case CalculationType.CountChecked: {
        if (targetFieldType !== FieldType.Checkbox) return { value: '' };
        const count = checkboxValues.filter(Boolean).length;

        return { value: String(count), rawNumeric: count };
      }

      case CalculationType.CountUnchecked: {
        if (targetFieldType !== FieldType.Checkbox) return { value: '' };
        const count = checkboxValues.filter((checked) => !checked).length;

        return { value: String(count), rawNumeric: count };
      }

      case CalculationType.PercentChecked: {
        if (targetFieldType !== FieldType.Checkbox || totalRelated === 0) return { value: '' };
        const count = checkboxValues.filter(Boolean).length;
        const percent = (count / totalRelated) * 100;

        return { value: `${percent.toFixed(1)}%`, rawNumeric: percent };
      }

      case CalculationType.PercentUnchecked: {
        if (targetFieldType !== FieldType.Checkbox || totalRelated === 0) return { value: '' };
        const count = checkboxValues.filter((checked) => !checked).length;
        const percent = (count / totalRelated) * 100;

        return { value: `${percent.toFixed(1)}%`, rawNumeric: percent };
      }

      case CalculationType.PercentEmpty: {
        if (totalRelated === 0) return { value: '' };
        const percent = (emptyCount / totalRelated) * 100;

        return { value: `${percent.toFixed(1)}%`, rawNumeric: percent };
      }

      case CalculationType.PercentNotEmpty: {
        if (totalRelated === 0) return { value: '' };
        const percent = (nonEmptyCount / totalRelated) * 100;

        return { value: `${percent.toFixed(1)}%`, rawNumeric: percent };
      }

      case CalculationType.CountUnique: {
        const uniqueValues = new Set<string>();

        if (targetFieldType === FieldType.MultiSelect) {
          selectValues.forEach((ids) => {
            if (ids.length === 0) return;
            uniqueValues.add([...ids].sort().join(','));
          });
        } else {
          values.forEach((value) => {
            if (!isEmptyValue(value)) {
              uniqueValues.add(value);
            }
          });
        }

        const count = uniqueValues.size;

        return { value: String(count), rawNumeric: count };
      }

      case CalculationType.CountValue:
      case CalculationType.PercentValue: {
        if (![FieldType.SingleSelect, FieldType.MultiSelect].includes(targetFieldType) || conditionIds.size === 0) {
          return { value: '' };
        }

        const count = selectValues.filter((ids) => ids.some((id) => conditionIds.has(id))).length;

        if (calculationType === CalculationType.PercentValue) {
          const percent = (count / totalRelated) * 100;

          return { value: `${percent.toFixed(1)}%`, rawNumeric: percent };
        }

        return { value: String(count), rawNumeric: count };
      }

      default:
        return { value: '' };
    }
  })();

  return withTargetFieldType(calculatedValue);
}

function readStoredRollupValue(context: RollupComputeContext): RollupCellValue {
  const raw = context.row.get(YjsDatabaseKey.cells)?.get(context.fieldId)?.get(YjsDatabaseKey.data);

  return {
    value: typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '',
    rawNumeric: typeof raw === 'number' ? raw : undefined,
  };
}

/** A fresh, fully hydrated value for materialization, independent of display caches. */
export async function resolveRollupCell(context: RollupComputeContext): Promise<RollupCellValue> {
  if (isDatabaseHistoryDocumentImmutable(context.baseDoc)) return readStoredRollupValue(context);

  const release = await semaphore.acquire();

  try {
    return await evaluateRollupCell({
      ...context,
      requireLoadedSources: true,
      getViewIdFromDatabaseId: async (databaseId) => {
        const viewId = await context.getViewIdFromDatabaseId?.(databaseId);

        if (!viewId) throw new Error(`Related database ${databaseId} could not be resolved for formula conversion`);
        return viewId;
      },
      createRow: async (rowKey) => {
        const doc = await context.createRow?.(rowKey);

        if (!doc || !(await waitForDatabaseRowHydration(doc))) {
          throw new Error(`Related row ${rowKey} could not be loaded for formula conversion`);
        }

        return doc;
      },
    });
  } finally {
    release();
  }
}

export async function readRollupCell(context: RollupComputeContext): Promise<RollupCellValue> {
  if (isDatabaseHistoryDocumentImmutable(context.baseDoc)) return readStoredRollupValue(context);

  const cellId = `${context.rowId}:${context.fieldId}`;
  const generation = getGeneration(cellId);
  const cached = getCachedValue(cellId);

  pruneCache();

  if (cached && isEntryFresh(cached, generation)) {
    return {
      value: cached.value,
      pending: cached.pending,
      error: cached.error,
      rawNumeric: cached.rawNumeric,
      list: cached.list,
      listItems: cached.listItems,
      targetFieldType: cached.targetFieldType,
      targetField: cached.targetField,
      filterCells: cached.filterCells,
      rawDate: cached.rawDate,
    };
  }

  let promise = inflight.get(cellId);

  if (!promise) {
    const ownedPromise = (async () => {
      const release = await semaphore.acquire();

      try {
        const value = await evaluateRollupCell(context);
        const currentGen = getGeneration(cellId);

        if (currentGen === generation) {
          cache.set(cellId, {
            value: value.value,
            pending: value.pending,
            error: value.error,
            rawNumeric: value.rawNumeric,
            list: value.list,
            listItems: value.listItems,
            targetFieldType: value.targetFieldType,
            targetField: value.targetField,
            filterCells: value.filterCells,
            rawDate: value.rawDate,
            generation: currentGen,
            updatedAt: Date.now(),
            lastAccessedAt: Date.now(),
          });
          emit(cellId, value);
        }

        return value;
      } finally {
        release();
      }
    })();

    promise = ownedPromise;
    inflight.set(cellId, ownedPromise);
    void ownedPromise.then(
      () => clearInflightIfOwned(cellId, ownedPromise),
      () => clearInflightIfOwned(cellId, ownedPromise)
    );
  }

  const value = await promise;
  const currentGen = getGeneration(cellId);
  const currentCached = getCachedValue(cellId);

  if (currentCached && isEntryFresh(currentCached, currentGen)) {
    return {
      value: currentCached.value,
      pending: currentCached.pending,
      error: currentCached.error,
      rawNumeric: currentCached.rawNumeric,
      list: currentCached.list,
      listItems: currentCached.listItems,
      targetFieldType: currentCached.targetFieldType,
      targetField: currentCached.targetField,
      filterCells: currentCached.filterCells,
      rawDate: currentCached.rawDate,
    };
  }

  if (currentGen !== generation) {
    return { value: '' };
  }

  return value;
}

export function readRollupCellSync(context: RollupComputeContext): RollupCellValue {
  if (isDatabaseHistoryDocumentImmutable(context.baseDoc)) return readStoredRollupValue(context);

  const cellId = `${context.rowId}:${context.fieldId}`;
  const generation = getGeneration(cellId);
  const cached = getCachedValue(cellId);

  pruneCache();

  if (cached && isEntryFresh(cached, generation)) {
    return {
      value: cached.value,
      pending: cached.pending,
      error: cached.error,
      rawNumeric: cached.rawNumeric,
      list: cached.list,
      listItems: cached.listItems,
      targetFieldType: cached.targetFieldType,
      targetField: cached.targetField,
      filterCells: cached.filterCells,
      rawDate: cached.rawDate,
    };
  }

  if (!inflight.has(cellId)) {
    const promise = (async () => {
      const release = await semaphore.acquire();

      try {
        const value = await evaluateRollupCell(context);
        const currentGen = getGeneration(cellId);

        if (currentGen === generation) {
          cache.set(cellId, {
            value: value.value,
            pending: value.pending,
            error: value.error,
            rawNumeric: value.rawNumeric,
            list: value.list,
            listItems: value.listItems,
            targetFieldType: value.targetFieldType,
            targetField: value.targetField,
            filterCells: value.filterCells,
            rawDate: value.rawDate,
            generation: currentGen,
            updatedAt: Date.now(),
            lastAccessedAt: Date.now(),
          });
          emit(cellId, value);
        }

        return value;
      } finally {
        release();
      }
    })();

    inflight.set(cellId, promise);
    void promise.then(
      () => clearInflightIfOwned(cellId, promise),
      () => clearInflightIfOwned(cellId, promise)
    );
  }

  return cached
    ? {
        value: cached.value,
        pending: cached.pending,
        error: cached.error,
        rawNumeric: cached.rawNumeric,
        list: cached.list,
        listItems: cached.listItems,
        targetFieldType: cached.targetFieldType,
        targetField: cached.targetField,
        filterCells: cached.filterCells,
        rawDate: cached.rawDate,
      }
    : { value: '' };
}
