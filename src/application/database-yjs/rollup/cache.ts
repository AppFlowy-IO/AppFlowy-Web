import Big from 'big.js';
import { AbstractType } from 'yjs';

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
import { readRelationMembership } from '@/application/database-yjs/relation/cache';
import { getRelationRowIdsFromCell } from '@/application/database-yjs/relation/cell';
import { waitForDatabaseRowHydration } from '@/application/database-yjs/row.hydration';
import { getRowKey } from '@/application/database-yjs/row_meta';
import { Semaphore } from '@/application/database-yjs/semaphore';
import { Reminders } from '@/application/database-yjs/try-again';
import {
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

import {
  ComputedDependencyError,
  ComputedSession,
  ConnectionError,
  enterComputedCell,
  evaluateRollupFormula,
  RunningSession,
} from './computed';
import { rememberRollupTarget } from './filter';

import type { RollupSourceSync } from './source-sync';

export type RollupFilterCell = {
  data: unknown;
  text: string;
  date?: DateTimeCell;
  /** The related page that the value comes from. */
  rowId?: RowId;
  row?: YDatabaseRow;
};

export type RollupCellValue = {
  /** Something that the value needs is still on its way. There is no value yet, because a part of it would be wrong. */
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
  /**
   * Why there is no value although nothing is being computed any more: the
   * rollup has no relation or property to collect, or its related database
   * cannot be opened, or cannot be reached at the moment.
   */
  unavailable?: 'settings' | 'source' | 'connection';
};

const NO_SETTINGS: RollupCellValue = { value: '', unavailable: 'settings' };

/** Whether the value is what the rollup shows, and not a blank until it is computed. */
export function isRollupValueReady(value: RollupCellValue | undefined): boolean {
  if (!value || value.pending || value.unavailable === 'connection') return false;
  return Boolean(value.error || value.unavailable || value.targetField) || value.rawNumeric !== undefined;
}

/** What the cache keeps about a cell. */
interface RollupCacheEntry {
  /** The same object as long as the value is the same. */
  value: RollupCellValue;
  /** The related databases that the value lacks. */
  missing: readonly string[];
  generation: number;
  updatedAt: number;
  lastAccessedAt: number;
}

/** A cell that somebody shows. */
interface ShownCell {
  /** Who is told its value, with what it takes to read it. */
  readers: Map<(value: RollupCellValue) => void, RollupComputeContext | undefined>;
  /** What it took to read it the last time. */
  lastContext?: RollupComputeContext;
  /** Ends waiting for a related database. */
  waits: Map<string, () => void>;
}

export type RollupComputeContext = RollupSourceSync &
  RelatedLoaders & {
    workspaceId?: string;
    requireLoadedSources?: boolean;
    /** Tells whether somebody lost access to a related page. */
    isRowDenied?: (databaseId: string, rowId: string) => boolean;
    baseDoc: YDoc;
    database: YDatabase;
    rollupField: YDatabaseField;
    row: YDatabaseRow;
    rowId: RowId;
    fieldId: string;
  };

const ROLLUP_CACHE_TTL_MS = 5_000;
const ROLLUP_CACHE_PRUNE_INTERVAL_MS = 2_000;
const ROLLUP_CACHE_MAX = 5_000;
const ROLLUP_MAX_CONCURRENCY = 4;
/**
 * How long a value is pending because of a related page whose content does not come. A pending value is
 * read again after 2, 6, 14 and 30 seconds. By the last of them the time has to be over, or the value
 * would be pending for another half a minute.
 */
const RELATED_ROW_WAIT_MS = 25_000;

const semaphore = new Semaphore(ROLLUP_MAX_CONCURRENCY);
const cache = new Map<string, RollupCacheEntry>();
/** Reads under way. One whose view was closed has no value for anybody. */
const inflight = new Map<string, Promise<RollupCellValue | undefined>>();
const generations = new Map<string, number>();
const shownCells = new Map<string, ShownCell>();
const globalListeners = new Set<() => void>();
/** When documents were first found without content. */
const emptySince = new WeakMap<YDoc, number>();
/** Shown cells that wait for pages. Usually an observer tells when they come, but not that they never do. */
const unfinishedCells = new Reminders((cellIds) => cellIds.forEach(readAgain));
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

function isEntryFresh(entry: RollupCacheEntry, generation: number, loaders: RelatedLoaders) {
  return entry.generation === generation && stillCounts(entry, ROLLUP_CACHE_TTL_MS, loaders);
}

/** What a cell shows from now on. With `context` it is read again when a value that it lacks can be had. */
export function subscribeRollupCell(
  cellId: string,
  cb: (value: RollupCellValue) => void,
  context?: RollupComputeContext
) {
  const cell: ShownCell = shownCells.get(cellId) ?? { readers: new Map(), waits: new Map() };
  const removeReader = addReader(context ?? {});

  cell.readers.set(cb, context);
  shownCells.set(cellId, cell);
  return () => {
    removeReader();
    if (!cell.readers.delete(cb) || cell.readers.size > 0) return;
    stopWaiting(cellId, cell);
    if (shownCells.get(cellId) === cell) shownCells.delete(cellId);
  };
}

/** Tells when a value differs from the one before. `loaders` are those of the view that needs the values. */
export function subscribeRollupCache(cb: () => void, loaders: RelatedLoaders = {}) {
  const removeReader = addReader(loaders);

  globalListeners.add(cb);
  return () => {
    removeReader();
    globalListeners.delete(cb);
  };
}

function stopWaiting(cellId: string, cell: ShownCell) {
  cell.waits.forEach((stop) => stop());
  cell.waits.clear();
  unfinishedCells.delete(cellId);
}

/** Reads a cell for one of those who show it, if it takes a new read. */
function readForReaders(cellId: string) {
  const cell = shownCells.get(cellId);
  const contexts = cell ? [...cell.readers.values(), cell.lastContext] : [];
  const context = contexts.find((candidate) => candidate && !isViewClosed(candidate));

  if (context) void readRollupCell(context);
}

function readAgain(cellId: string) {
  invalidateRollupCell(cellId);
  readForReaders(cellId);
}

/** Has a shown cell read again as soon as a database that it lacks can be opened, or turns out to be gone. */
function waitForMissing(cellId: string, context: RollupComputeContext, missing: readonly string[]) {
  const cell = shownCells.get(cellId);

  if (!cell) return;
  cell.lastContext = context;
  cell.waits.forEach((stop, databaseId) => {
    if (missing.includes(databaseId)) return;
    stop();
    cell.waits.delete(databaseId);
  });
  missing.forEach((databaseId) => {
    if (cell.waits.has(databaseId)) return;
    const onOpen = () => {
      cell.waits.delete(databaseId);
      readAgain(cellId);
    };

    cell.waits.set(
      databaseId,
      waitForRelatedDatabase(databaseId, context, onOpen, () => readAgain(cellId))
    );
  });
}

/** Retire derived values and outstanding loads before notifying mounted consumers. */
export function invalidateRollupCacheAfterRestore() {
  forgetRelatedDatabases();
  const cells = new Set([...cache.keys(), ...inflight.keys(), ...shownCells.keys()]);

  cells.forEach(bumpGeneration);
  cache.clear();
  shownCells.forEach((cell, cellId) => stopWaiting(cellId, cell));
  shownCells.forEach((cell) => cell.readers.forEach((_context, notify) => notify({ value: '' })));
  globalListeners.forEach((notify) => notify());
}

export function invalidateRollupCell(cellId: string) {
  bumpGeneration(cellId);
}

function getCachedEntry(cellId: string): RollupCacheEntry | undefined {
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
    if (shownCells.has(cellId) || inflight.has(cellId) || now - entry.lastAccessedAt <= ROLLUP_CACHE_TTL_MS) continue;

    cache.delete(cellId);
    if (cache.size <= ROLLUP_CACHE_MAX) return;
  }
}

/** Opens a related database for a conversion, which needs its content and must not go on without it. */
async function openForConversion(databaseId: string, context: RollupComputeContext): Promise<RelatedDatabase> {
  const viewId = await context.getViewIdFromDatabaseId?.(databaseId);

  if (!viewId) throw new Error(`Related database ${databaseId} could not be resolved for formula conversion`);
  const doc = await context.loadView?.(viewId, false, false, { databaseId, databaseMetadataOnly: true });

  if (!doc || !(await waitForDatabaseHydration(doc))) {
    throw new Error(`Related database ${databaseId} could not be loaded for formula conversion`);
  }

  return { doc, viewId };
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

/** What it takes to name linked pages. Null if they have no names, and undefined while those may still come. */
function createRelationTargetResolver(
  targetField: YDatabaseField,
  session: RunningSession
): RelationTargetResolver | null | undefined {
  const targetRelationOption = parseRelationTypeOption(targetField);

  if (!targetRelationOption?.database_id) return null;

  const related = session.relatedDatabase(targetRelationOption.database_id);

  if (!related.doc) return related.reason === 'connection' ? undefined : null;

  const { doc, viewId } = related;

  session.observe?.(doc);
  const database = doc.getMap(YjsEditorKey.data_section)?.get(YjsEditorKey.database) as YDatabase | undefined;

  if (!database) return session.awaits(doc) ? undefined : null;

  const primaryFieldId = getPrimaryFieldId(database);

  if (!primaryFieldId) return null;

  const primaryField = (database.get(YjsDatabaseKey.fields) as YDatabaseFields | undefined)?.get(primaryFieldId);

  if (!primaryField) return null;

  return { doc, viewId, primaryFieldId, primaryField };
}

/** Whether the content of a document may still come, because it was asked for just now. */
function isOnItsWay(doc: YDoc): boolean {
  const since = emptySince.get(doc) ?? Date.now();

  emptySince.set(doc, since);
  return Date.now() - since < RELATED_ROW_WAIT_MS;
}

/** Whether a page without content is still waited for. One that its database does not list was deleted. */
function awaitsPage(page: YDoc, rowId: RowId, databaseDoc: YDoc, session: RunningSession): boolean {
  return readRelationMembership(databaseDoc)?.has(rowId) !== false && session.awaits(page);
}

/**
 * Row ids that no longer resolve are dropped rather than shown raw, matching how
 * a Relation cell renders. Undefined while the content of a page is still on its way.
 */
async function resolveRelationTargetItems(
  nestedRowIds: RowId[],
  resolver: RelationTargetResolver,
  context: RollupComputeContext,
  session: RunningSession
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

      if (!nestedRow) return awaitsPage(nestedRowDoc, nestedRowId, resolver.doc, session) ? undefined : null;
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

async function computeRollupInSession(context: RollupComputeContext, parent: RunningSession): Promise<RollupCellValue> {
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

interface Evaluation {
  value: RollupCellValue;
  /** The related databases that it lacks. */
  missing: string[];
  /** Something else is not there yet, or could not be read. That may be different after a while. */
  isUnfinished: boolean;
  /** What went wrong. The value only has its message. */
  error?: unknown;
}

interface EvaluateOptions {
  session?: ComputedSession;
  slots?: Semaphore;
  isNeeded?: () => boolean;
  open?: (databaseId: string) => Promise<RelatedDatabase>;
  peek?: (databaseId: string) => RelatedDatabase | undefined;
}

/** Has every page opened once, although a computation begins again whenever it needs another database. */
function openPagesOnce<T extends RelatedLoaders>(context: T): T {
  const { createRow } = context;

  if (!createRow) return context;
  const pages = new Map<string, Promise<YDoc>>();

  return {
    ...context,
    createRow: (rowKey) => {
      const page = pages.get(rowKey) ?? createRow(rowKey);

      pages.set(rowKey, page);
      return page;
    },
  };
}

/** Computes a cell. Its databases are opened outside of the slot. Undefined if it is not needed any more. */
async function evaluate(
  context: RollupComputeContext,
  {
    session = { path: new Set(), now: Date.now() },
    open = (databaseId) => openRelatedDatabase(databaseId, context),
    peek = (databaseId) => peekRelatedDatabase(databaseId, context),
    ...options
  }: EvaluateOptions = {}
): Promise<Evaluation | undefined> {
  const cell = openPagesOnce(context);
  const computed = await computeWithRelatedDatabases(
    async (relatedDatabase): Promise<Omit<Evaluation, 'missing'>> => {
      let isUnfinished = false;

      try {
        const value = await computeRollupInSession(cell, {
          ...session,
          relatedDatabase,
          awaits: (doc) => {
            const isAwaited = isOnItsWay(doc);

            isUnfinished ||= isAwaited;
            return isAwaited;
          },
        });

        return { value, isUnfinished };
      } catch (error) {
        if (error instanceof ConnectionError) return { value: { value: '', unavailable: 'connection' }, isUnfinished };
        const isLasting = error instanceof ComputedDependencyError;

        return {
          value: {
            value: '',
            error: error instanceof Error ? error.message : 'Rollup source could not be loaded',
          },
          isUnfinished: !isLasting,
          error: isLasting && !context.requireLoadedSources ? undefined : error,
        };
      }
    },
    { open, peek, ...options }
  );

  if (!computed) return undefined;
  const { result, missing } = computed;

  return { ...result, missing, isUnfinished: result.isUnfinished && !(result.error && missing.length > 0) };
}

/** Opens the databases of a conversion one by one, and takes nothing that is known already. */
function conversionOptions(context: RollupComputeContext): EvaluateOptions {
  return { open: (databaseId) => openForConversion(databaseId, context), peek: () => undefined };
}

/** Child computations bypass the outer semaphore and shared in-flight cache. */
export async function evaluateRollupCell(
  context: RollupComputeContext,
  options?: EvaluateOptions
): Promise<RollupCellValue> {
  const isConversion = context.requireLoadedSources;
  const evaluation = await evaluate(context, { ...(isConversion ? conversionOptions(context) : {}), ...options });

  if (!evaluation) return { value: '' };
  if (isConversion && evaluation.error) throw evaluation.error;
  return evaluation.value;
}

/**
 * Evaluates a cell for somebody who observes what it reads, and tells which related databases are
 * missing. A page that cannot be read is an error.
 */
export async function inspectRollupCell(
  context: RollupComputeContext,
  session: ComputedSession,
  open: (databaseId: string) => Promise<RelatedDatabase>,
  peek: (databaseId: string) => RelatedDatabase | undefined
): Promise<string[]> {
  const { missing = [], error } = (await evaluate(context, { session, slots: semaphore, open, peek })) ?? {};

  if (error && missing.length === 0) throw error;
  return missing;
}

/**
 * Evaluates a cell for a formula that observes what it reads. The formula has loaders of its own, which
 * know what is open already, and it has to be told when one of them fails.
 */
export async function evaluateObservedRollupCell(
  context: RollupComputeContext,
  session: ComputedSession
): Promise<RollupCellValue> {
  const open = async (databaseId: string): Promise<RelatedDatabase> => {
    const viewId = await context.getViewIdFromDatabaseId?.(databaseId);
    const doc =
      viewId && (await context.loadView?.(viewId, false, false, { databaseId, databaseMetadataOnly: true }));

    return doc ? { doc, viewId } : { doc: null, reason: 'source' };
  };

  const evaluation = await evaluate(context, { session, slots: semaphore, open, peek: () => undefined });

  if (evaluation?.error) throw evaluation.error;
  return evaluation?.value ?? { value: '', pending: true };
}

/** What a rollup collects, or its value if that does not depend on related pages. */
function readRollupSettings({ rollupField, database, row, isRowDenied }: RollupComputeContext) {
  const rollupOption = parseRollupTypeOption(rollupField);
  const relationId = rollupOption?.relation_field_id;
  const relationField =
    relationId && (database.get(YjsDatabaseKey.fields) as YDatabaseFields | undefined)?.get(relationId);

  if (!relationField || Number(relationField.get(YjsDatabaseKey.type)) !== FieldType.Relation) return NO_SETTINGS;
  const databaseId = parseRelationTypeOption(relationField)?.database_id;

  if (!databaseId) return NO_SETTINGS;
  const relatedRowIds = getRelationRowIdsFromCell(row?.get(YjsDatabaseKey.cells)?.get(relationId)).filter(
    (id) => !isRowDenied?.(databaseId, id)
  );
  const showAs = (rollupOption.show_as ?? RollupDisplayMode.Calculated) as RollupDisplayMode;
  const calculationType = (rollupOption.calculation_type ?? CalculationType.Count) as CalculationType;
  const isCountAll = showAs === RollupDisplayMode.Calculated && calculationType === CalculationType.Count;

  if (!rollupOption.target_field_id) {
    return isCountAll ? { value: String(relatedRowIds.length), rawNumeric: relatedRowIds.length } : NO_SETTINGS;
  }

  return { rollupOption, databaseId, relatedRowIds, showAs, calculationType, isCountAll };
}

async function computeRollupCellValue(context: RollupComputeContext, session: RunningSession): Promise<RollupCellValue> {
  const settings = readRollupSettings(context);

  if (!('databaseId' in settings)) return settings;
  const { rollupOption, databaseId, relatedRowIds, showAs, calculationType, isCountAll } = settings;
  const { rollupField } = context;
  const totalRelated = relatedRowIds.length;
  const conditionIds = new Set(readRollupCondition(rollupOption.condition_value ?? ''));
  const related = session.relatedDatabase(databaseId);

  if (!related.doc) return { value: '', unavailable: related.reason };
  const { doc: relatedDoc, viewId } = related;

  session.observe?.(relatedDoc);
  const relatedRoot = relatedDoc.getMap(YjsEditorKey.data_section);
  const relatedDatabase = relatedRoot?.get(YjsEditorKey.database) as YDatabase | undefined;
  const relatedFields = relatedDatabase?.get(YjsDatabaseKey.fields);
  const targetField = relatedFields?.get(rollupOption.target_field_id);

  // The related database may still be on its way. A property that it does not have was deleted.
  if (!relatedDatabase || !relatedFields) {
    session.awaits(relatedDoc);
    return { value: '', pending: true };
  }

  if (!targetField) return { value: '', unavailable: 'settings' };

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
    targetFieldType === FieldType.Relation ? createRelationTargetResolver(targetField, session) : null;
  // Even then the other pages are read, so that all of them are asked for at once.
  let isPending = relationTargetResolver === undefined;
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
      if (awaitsPage(relatedRowDoc, relatedRowId, relatedDoc, session)) isPending = true;
      continue;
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
        async (nestedContext, nestedSession) => {
          const nested = await computeRollupInSession(nestedContext, nestedSession);

          // A formula that reads it has no value either.
          return isRollupValueReady(nested) ? nested : { ...nested, pending: true };
        }
      );

      if (result.pending) {
        isPending = true;
        continue;
      }

      // A related property can supply the formula's type only after loading
      // its schema.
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

      if (!relationItems) {
        isPending = true;
        continue;
      }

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

    filterCells.push({ data: filterData, text, date, rowId: relatedRowId, row: relatedRow });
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

  // Never publish a partial aggregate.
  if (isPending) return withTargetFieldType({ value: '', pending: true });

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

  const conversion: RollupComputeContext = {
    ...context,
    requireLoadedSources: true,
    createRow: async (rowKey) => {
      const doc = await context.createRow?.(rowKey);

      if (!doc || !(await waitForDatabaseRowHydration(doc))) {
        throw new Error(`Related row ${rowKey} could not be loaded for formula conversion`);
      }

      return doc;
    },
  };

  return evaluateRollupCell(conversion, { slots: semaphore });
}

/** Whether two values of a cell show and mean the same. */
function isSameValue(a: RollupCellValue, b: RollupCellValue): boolean {
  const isSameSource = ({ row, data }: RollupFilterCell, index: number) =>
    // A shared type is the same object after an edit as well.
    row === b.filterCells?.[index]?.row && !(data instanceof AbstractType);
  const content = ({ filterCells, ...value }: RollupCellValue) =>
    JSON.stringify(
      [{ ...value, targetField: undefined }, filterCells?.map((cell) => ({ ...cell, row: undefined }))],
      // Integers of a shared document can be `bigint`, which JSON does not know.
      (_key, part: unknown) => (typeof part === 'bigint' ? `${part}n` : part)
    );

  return a.targetField === b.targetField && (a.filterCells ?? []).every(isSameSource) && content(a) === content(b);
}

/** Keeps a value that was just computed, and tells it to those who show it. Others are told if it differs. */
function storeValue(context: RollupComputeContext, cellId: string, generation: number, evaluation: Evaluation) {
  const { value: next, missing, isUnfinished } = evaluation;

  // A newer read has replaced this one.
  if (getGeneration(cellId) !== generation) return next;
  const before = cache.get(cellId)?.value;
  const value = before && isSameValue(before, next) ? before : next;
  const now = Date.now();

  cache.set(cellId, { value, missing, generation, updatedAt: now, lastAccessedAt: now });
  waitForMissing(cellId, context, missing);
  if (isUnfinished && shownCells.has(cellId)) unfinishedCells.add(cellId);
  else unfinishedCells.delete(cellId);
  shownCells.get(cellId)?.readers.forEach((_context, notify) => notify(value));
  if (value !== before) globalListeners.forEach((notify) => notify());
  return value;
}

/** Starts a read. It has no value if its view was closed: then somebody else has to read for themselves. */
function startReading(context: RollupComputeContext, cellId: string): Promise<RollupCellValue | undefined> {
  const generation = getGeneration(cellId);
  const haveReadersLeft = watchReaders(context);
  const read = async () => {
    const evaluation = await evaluate(context, {
      slots: semaphore,
      // While it waited for its turn, a newer read may have replaced this one.
      isNeeded: () => getGeneration(cellId) === generation && !haveReadersLeft(),
    });

    if (evaluation && !(evaluation.error && isViewClosed(context))) {
      return storeValue(context, cellId, generation, evaluation);
    }

    return undefined;
  };

  const promise = read().finally(() => {
    if (inflight.get(cellId) === promise) inflight.delete(cellId);
  });

  inflight.set(cellId, promise);
  void promise.then((value) => {
    if (value || getGeneration(cellId) !== generation) return;
    // Its view was closed. Others may still rely on it.
    readForReaders(cellId);
    globalListeners.forEach((notify) => notify());
  });
  return promise;
}

export async function readRollupCell(context: RollupComputeContext): Promise<RollupCellValue> {
  if (isDatabaseHistoryDocumentImmutable(context.baseDoc)) return readStoredRollupValue(context);

  const cellId = `${context.rowId}:${context.fieldId}`;
  const generation = getGeneration(cellId);
  let value: RollupCellValue | undefined;

  do {
    const cached = getCachedEntry(cellId);

    pruneCache();
    if (cached && isEntryFresh(cached, getGeneration(cellId), context)) {
      waitForMissing(cellId, context, cached.missing);
      return cached.value;
    }

    if (getGeneration(cellId) !== generation) return { value: '' };
    value = await (inflight.get(cellId) ?? startReading(context, cellId));
    // Without a value it was the read of a view that is closed by now.
  } while (!value && !isViewClosed(context));

  const current = cache.get(cellId);

  if (current && isEntryFresh(current, getGeneration(cellId), context)) return current.value;
  return value && getGeneration(cellId) === generation ? value : { value: '' };
}

/**
 * The value of a cell as far as it is known. Another one is read in the background, and told to those who
 * have subscribed. `onMissing` is told which related databases the value lacks.
 */
export function readRollupCellSync(
  context: RollupComputeContext,
  onMissing?: (databaseId: string) => void
): RollupCellValue {
  if (isDatabaseHistoryDocumentImmutable(context.baseDoc)) return readStoredRollupValue(context);

  const cellId = `${context.rowId}:${context.fieldId}`;
  const generation = getGeneration(cellId);
  const cached = getCachedEntry(cellId);

  pruneCache();
  if (cached && isEntryFresh(cached, generation, context)) {
    waitForMissing(cellId, context, cached.missing);
  } else if (!inflight.has(cellId)) {
    const settings = readRollupSettings(context);
    const related = 'databaseId' in settings && peekRelatedDatabase(settings.databaseId, context);

    // The value is known at once. That is no news for anybody, unless somebody shows the cell.
    if (related && !related.doc && !shownCells.has(cellId)) {
      const { databaseId } = settings;
      const value: RollupCellValue = { value: '', unavailable: related.reason };

      if (!cached || isSameValue(cached.value, value)) {
        const now = Date.now();

        cache.set(cellId, { value, missing: [databaseId], generation, updatedAt: now, lastAccessedAt: now });
        onMissing?.(databaseId);
        return value;
      }
    }

    void startReading(context, cellId);
  }

  cached?.missing.forEach((databaseId) => onMissing?.(databaseId));
  return cached?.value ?? { value: '' };
}
