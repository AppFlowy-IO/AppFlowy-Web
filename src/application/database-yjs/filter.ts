import Big from 'big.js';
import dayjs from 'dayjs';
import { every, filter, some } from 'lodash-es';

import { DateTimeCell } from '@/application/database-yjs/cell.type';
import {
  getConditionCellData,
  getConditionRelationRowIds,
  getConditionCellText,
  getConditionDateCell,
  getRowConditionSnapshot,
} from '@/application/database-yjs/condition-value-cache';
import {
  CalculationType,
  FieldType,
  FilterType,
  isAttributionFieldType,
  RollupDisplayMode,
} from '@/application/database-yjs/database.type';
import { readVerificationFieldSnapshot } from '@/application/database-yjs/external-fields';
import {
  CheckboxFilter,
  CheckboxFilterCondition,
  ChecklistFilter,
  ChecklistFilterCondition,
  DateFilter,
  DateFilterCondition,
  isEndDateCondition,
  isParameterizedRelativeCondition,
  isDateComparisonCondition,
  isRelativeDateCondition,
  isRelativeDateFilter,
  NumberFilter,
  NumberFilterCondition,
  parseChecklistFlexible,
  parsePersonTypeOptions,
  parseSelectOptionTypeOptions,
  parseRelativeDateSpec,
  PersonFilterCondition,
  RelationFilterCondition,
  resolveRelativeDates,
  SelectOptionFilter,
  SelectOptionFilterCondition,
  TextFilter,
  TextFilterCondition,
  VerificationFilter,
  VerificationFilterCondition,
  VerificationFilterStatus,
  filterPropertyType,
  matchesVerificationFilter,
  parseVerificationFilter,
  rewrittenVerificationCondition,
  serializeVerificationFilter,
} from '@/application/database-yjs/fields';
import { FormulaFieldSchema, ReadFieldValueContext, readFormulaSchema } from '@/application/database-yjs/fields/formula';
import { parseNumberInput } from '@/application/database-yjs/fields/number/parse';
import { parseRollupTypeOption } from '@/application/database-yjs/fields/rollup/parse';
import { RollupFilterMetadata, RollupFilterMode } from '@/application/database-yjs/fields/rollup/rollup.type';
import { parseCheckboxValue } from '@/application/database-yjs/fields/text/utils';
import {
  evaluateFormulaForRow,
  formulaPredicateFieldType,
  formulaResultToDateCell,
  formulaResultToNumberText,
  savedFormulaPredicateType,
} from '@/application/database-yjs/formula/filter';
import type { RollupCellValue } from '@/application/database-yjs/rollup/cache';
import {
  parseRollupFilterMetadata,
  rollupPredicateType,
  rollupListMode,
  defaultRollupPredicate,
  rollupResultType,
  resolvedRollupSourceType,
} from '@/application/database-yjs/rollup/filter';
import { Row } from '@/application/database-yjs/selector';
import {
  RowId,
  YDatabaseField,
  YDatabaseFields,
  YDatabaseFilter,
  YDatabaseFilters,
  YDoc,
  YjsDatabaseKey,
} from '@/application/types';
import { canonicalizeUserUid } from '@/application/user-uid';
import { withOrdinarySpaces } from '@/utils/normalize-text';
import { compareTimestampDays, isTimestampInDayRange, isTimestampInSameDay } from '@/utils/time';

export function parseFilter(storedFieldType: FieldType, filter: YDatabaseFilter, fields?: YDatabaseFields) {
  const fieldId = filter.get(YjsDatabaseKey.field_id);
  const field = fields?.get(fieldId);
  const targetType = filter.get(YjsDatabaseKey.rollup_target_type);
  const savedType = storedFieldType === FieldType.Formula ? savedFormulaPredicateType(targetType) : undefined;
  const fieldType =
    savedType ?? (storedFieldType === FieldType.Formula && field ? formulaPredicateFieldType(field, fields) : storedFieldType);
  const filterType = Number(filter.get(YjsDatabaseKey.filter_type));
  const id = filter.get(YjsDatabaseKey.id);
  const content = filter.get(YjsDatabaseKey.content);
  const condition = Number(filter.get(YjsDatabaseKey.condition));

  const rollupMetadata =
    fieldType === FieldType.Rollup ? parseRollupFilterMetadata(filter.get(YjsDatabaseKey.rollup_meta)) : undefined;
  const rollupTargetFieldType =
    fieldType === FieldType.Rollup && targetType !== undefined ? (Number(targetType) as FieldType) : undefined;
  const value = {
    fieldId,
    filterType,
    condition,
    id,
    content,
    ...(fieldType === FieldType.Rollup ? { rollupMetadata, rollupTargetFieldType } : {}),
    ...(savedType !== undefined ? { rollupTargetFieldType: savedType } : {}),
  };

  const predicateType = fieldType === FieldType.Rollup ? rollupPredicateType(value) : fieldType;

  switch (predicateType) {
    case FieldType.Verification:
      return {
        ...value,
        ...parseVerificationFilter(
          rewrittenVerificationCondition(filter.get(YjsDatabaseKey.type), content) ?? condition,
          content
        ),
      } as VerificationFilter;
    case FieldType.URL:
    case FieldType.RichText:
    case FieldType.Relation:
    case FieldType.Rollup:
      return value as TextFilter;
    case FieldType.Number:
      return value as NumberFilter;
    case FieldType.Checklist:
      return value as ChecklistFilter;
    case FieldType.Checkbox:
      return value as CheckboxFilter;
    case FieldType.SingleSelect:
    case FieldType.MultiSelect:
      // eslint-disable-next-line no-case-declarations
      const options = content.split(',');

      return {
        ...value,
        optionIds: options,
      } as SelectOptionFilter;
    case FieldType.DateTime:
    case FieldType.CreatedTime:
    case FieldType.LastEditedTime:
      // "Is relative to today": the content is the spec, read with its defaults.
      if (isParameterizedRelativeCondition(condition)) {
        const spec = parseRelativeDateSpec(content);

        return {
          ...value,
          relative_direction: spec.direction,
          relative_amount: spec.amount,
          relative_unit: spec.unit,
        } as DateFilter;
      }

      if (
        condition === DateFilterCondition.DateStartIsEmpty ||
        condition === DateFilterCondition.DateStartIsNotEmpty ||
        condition === DateFilterCondition.DateEndIsEmpty ||
        condition === DateFilterCondition.DateEndIsNotEmpty ||
        isRelativeDateCondition(condition)
      ) {
        return value as DateFilter;
      }

      try {
        const data = JSON.parse(content || '{}') as DateFilter;

        return {
          ...value,
          ...data,
        };
      } catch (e) {
        if (fieldType === FieldType.Rollup) return value as DateFilter;
        console.error('Error parsing date filter content:', e);
        return {
          ...value,
          timestamp: dayjs().startOf('day').unix(),
          condition: DateFilterCondition.DateStartsOn,
        };
      }

    case FieldType.Person:
    case FieldType.CreatedBy:
    case FieldType.LastEditedBy:
      // The content can belong to a rule that was saved for another type of the property.
      return {
        ...value,
        userIds: parseJsonStringArray(value.content, 'Error parsing person filter content:') ?? [],
      };
  }

  return value;
}

function wrapPlainObjectAsFilter(obj: Record<string, unknown>): YDatabaseFilter {
  return {
    get: (key: string) => obj[key],
  } as unknown as YDatabaseFilter;
}

/** Filters that are no part of a view, for example those that a dashboard adds. */
const extraFilters = new WeakSet<YDatabaseFilter>();

function wrapExtraFilter(node: object) {
  const filter = wrapPlainObjectAsFilter(node as Record<string, unknown>);

  extraFilters.add(filter);
  return filter;
}

type FilterObserver = Parameters<YDatabaseFilters['observeDeep']>[0];

/**
 * The read-only part of a filter list the evaluators and selectors use. A
 * view's `Y.Array` of filters satisfies it, and so do the lists built from
 * plain nodes (`createVirtualFilters`, `combineFilters`), which have nothing
 * else of a `Y.Array`: code that reads a filter list is typed against this, so
 * it cannot reach for a member the built lists do not have.
 */
export interface FilterList {
  readonly length: number;
  get(index: number): YDatabaseFilter | undefined;
  toArray(): YDatabaseFilter[];
  toJSON(): unknown[];
  forEach(callback: (value: YDatabaseFilter, index: number) => void): void;
  map<T>(callback: (value: YDatabaseFilter, index: number) => T): T[];
  slice(start?: number, end?: number): YDatabaseFilter[];
  observeDeep(callback: FilterObserver): void;
  unobserveDeep(callback: FilterObserver): void;
}

/**
 * A read-only filter list built from plain filter nodes (for example dashboard
 * global filters). It never changes, so observing it is a no-op.
 */
export function createVirtualFilters(nodes: readonly object[]): FilterList {
  const wrapped = nodes.map(wrapExtraFilter);

  return {
    length: wrapped.length,
    get: (index) => wrapped[index],
    toArray: () => wrapped,
    toJSON: () => nodes.map((node) => ({ ...node })),
    forEach: (callback) => wrapped.forEach(callback),
    map: (callback) => wrapped.map(callback),
    slice: (start, end) => wrapped.slice(start, end),
    observeDeep: () => undefined,
    unobserveDeep: () => undefined,
  };
}

/**
 * Whether an injected node still fits its field: its condition and content are
 * encoded for the type it was made for (`ty`), so once the field changes type
 * the same condition number means something else and the node must not apply.
 * Unknown fields are kept; the evaluators skip them anyway.
 */
function injectedNodeMatchesField(node: object, fields: YDatabaseFields | undefined) {
  const expected = (node as { ty?: unknown }).ty;

  if (!fields || expected === undefined || expected === null) return true;
  const field = fields.get(String((node as { field_id?: unknown }).field_id ?? ''));

  if (!field) return true;
  return Number(field.get(YjsDatabaseKey.type)) === Number(expected);
}

/**
 * The view's own filters plus dashboard-injected ones, AND-ed at the top level
 * (`filterBy` ANDs top-level entries). Returns the original array untouched
 * when there is nothing to add so identity-based memoisation keeps working.
 *
 * The combined list reads `viewFilters` (and, when given, the field types) on
 * every access: callers memoise it on the Y.Array / Y.Map identities, which
 * survive in-place edits. Observers are forwarded to the real array, since the
 * injected nodes never change in place (new global filters produce a new
 * combined list) and field changes are observed by the caller.
 */
export function combineFilters(
  viewFilters: YDatabaseFilters | undefined,
  extraNodes: readonly object[] | undefined,
  fields?: YDatabaseFields
): FilterList | undefined {
  if (!extraNodes || extraNodes.length === 0) return viewFilters;
  const wrapped = extraNodes.map((node) => ({ node, filter: wrapExtraFilter(node) }));
  const applicable = () => wrapped.filter(({ node }) => injectedNodeMatchesField(node, fields));
  const extra = () => applicable().map(({ filter }) => filter);
  const viewLength = () => viewFilters?.length ?? 0;
  const all = (): YDatabaseFilter[] => [...(viewFilters?.toArray() ?? []), ...extra()];

  return {
    get length() {
      return viewLength() + applicable().length;
    },
    get: (index) => {
      const baseLength = viewLength();

      return index < baseLength ? viewFilters?.get(index) : extra()[index - baseLength];
    },
    toArray: all,
    toJSON: () => [...(viewFilters?.toJSON() ?? []), ...applicable().map(({ node }) => ({ ...node }))],
    forEach: (callback) => all().forEach(callback),
    map: (callback) => all().map(callback),
    slice: (start, end) => all().slice(start, end),
    observeDeep: (callback) => viewFilters?.observeDeep(callback),
    unobserveDeep: (callback) => viewFilters?.unobserveDeep(callback),
  };
}

export function normalizeFilterNode(node: unknown): YDatabaseFilter | null {
  if (node === null || typeof node !== 'object') return null;

  // Already a Yjs Map with .get()
  if (typeof (node as YDatabaseFilter).get === 'function') {
    return node as YDatabaseFilter;
  }

  // Plain object from desktop sync -- wrap it
  return wrapPlainObjectAsFilter(node as Record<string, unknown>);
}

export function getFilterChildren(filter: YDatabaseFilter): YDatabaseFilter[] {
  const children = filter.get(YjsDatabaseKey.children);

  if (!children) return [];

  let childArray: unknown[];

  if (Array.isArray(children)) {
    childArray = children;
  } else if (typeof (children as { toArray?: () => unknown[] }).toArray === 'function') {
    childArray = (children as { toArray: () => unknown[] }).toArray();
  } else {
    return [];
  }

  return childArray.map(normalizeFilterNode).filter((node): node is YDatabaseFilter => node !== null);
}

type EffectiveFilterSnapshot = {
  filterType: number;
  fieldId?: string;
  fieldType?: number;
  condition?: number;
  content?: unknown;
  children?: EffectiveFilterSnapshot[];
  rollupMetadata?: RollupFilterMetadata;
  rollupTargetFieldType?: FieldType;
};

function hasTextFilterContent(content: unknown) {
  return typeof content === 'string' && content.length > 0;
}

function hasNumericFilterContent(content: unknown) {
  return typeof content === 'string' && content.trim().length > 0;
}

function hasListFilterContent(content: unknown) {
  if (typeof content !== 'string') return false;

  const trimmed = content.trim();

  if (!trimmed) return false;

  try {
    const parsed = JSON.parse(trimmed);

    if (Array.isArray(parsed)) {
      return parsed.length > 0;
    }
  } catch {
    // Select filters also use comma-separated IDs.
  }

  return trimmed
    .split(',')
    .map((item) => item.trim())
    .some(Boolean);
}

/** A rule without its value, or a group that such a rule decides. It matches every row. */
const MATCHES_ALL = 'matches-all';

type MatchesAll = typeof MATCHES_ALL;

/** The options in the value of a select filter, without deleted ones. Desktop leaves those out, too. */
export function withoutDeletedOptions(field: YDatabaseField, content: string | undefined) {
  const options = parseSelectOptionTypeOptions(field)?.options ?? [];

  return (content ?? '')
    .split(',')
    .filter((id) => options.some((option) => option.id === id.trim()))
    .join(',');
}

/** What a rule does when it narrows no rows (undefined when it does). Null leaves it out of its group. */
function getIneffectiveRule(filter: YDatabaseFilter, field?: YDatabaseField, fields?: YDatabaseFields) {
  const isEffective = field ? isDataFilterEffective(filter, field, fields) : null;

  if (isEffective) return undefined;
  return isEffective === false ? MATCHES_ALL : null;
}

/**
 * The rules of a group that narrow its rows, or null when all of them are left out.
 * A rule without a value decides an OR group and adds nothing to an AND group.
 */
function reduceFilterGroup<T extends object>(
  type: FilterType.And | FilterType.Or,
  children: (T | MatchesAll | null)[]
): T[] | MatchesAll | null {
  const applied = children.filter((child): child is T | MatchesAll => child !== null);
  const rules = applied.filter((child): child is T => child !== MATCHES_ALL);

  if (applied.length === 0) return null;
  if (rules.length === 0 || (type === FilterType.Or && rules.length < applied.length)) return MATCHES_ALL;
  return rules;
}

/** A rule saved for another field type. It resumes when the property gets that type again. */
export function verificationFilterTypeMismatch(filter: YDatabaseFilter, field: YDatabaseField): boolean {
  const storedType = filter.get(YjsDatabaseKey.type);

  if (storedType === undefined) return false;
  const savedFor = filterPropertyType(storedType, filter.get(YjsDatabaseKey.content));
  const actualType = Number(field.get(YjsDatabaseKey.type));

  return savedFor !== actualType && (savedFor === FieldType.Verification || actualType === FieldType.Verification);
}

/** Whether a rule narrows rows: false while it misses its value, null when its field has no such rules. */
function isDataFilterEffective(filter: YDatabaseFilter, field: YDatabaseField, fields?: YDatabaseFields) {
  if (verificationFilterTypeMismatch(filter, field)) return null;
  const actualType = Number(field.get(YjsDatabaseKey.type));
  const fieldType =
    actualType === FieldType.Rollup
      ? rollupPredicateType(parseFilter(actualType, filter), field)
      : actualType === FieldType.Formula
      ? formulaPredicateFieldType(field, fields)
      : actualType;

  if (actualType === FieldType.Formula) {
    const savedType = savedFormulaPredicateType(filter.get(YjsDatabaseKey.rollup_target_type));

    // Omit an incompatible rule from both AND and OR groups. Keeping the
    // original filter intact lets it resume when the result type changes back.
    if (savedType !== undefined && savedType !== fieldType) return null;
  }

  const condition = Number(filter.get(YjsDatabaseKey.condition));
  const content = filter.get(YjsDatabaseKey.content);

  switch (fieldType) {
    case FieldType.Verification:
      return true;
    case FieldType.RichText:
    case FieldType.URL:
    case FieldType.Summary:
    case FieldType.Translate:
      return (
        condition === TextFilterCondition.TextIsEmpty ||
        condition === TextFilterCondition.TextIsNotEmpty ||
        hasTextFilterContent(content)
      );
    case FieldType.Relation:
      return (
        condition === RelationFilterCondition.RelationIsEmpty ||
        condition === RelationFilterCondition.RelationIsNotEmpty ||
        condition === RelationFilterCondition.RelationLegacyTextIsEmpty ||
        condition === RelationFilterCondition.RelationLegacyTextIsNotEmpty ||
        hasListFilterContent(content)
      );
    case FieldType.SingleSelect:
    case FieldType.MultiSelect:
      return (
        condition === SelectOptionFilterCondition.OptionIsEmpty ||
        condition === SelectOptionFilterCondition.OptionIsNotEmpty ||
        // A rollup compares with the options of another property, and a dashboard can filter by an
        // option that only another of its databases has.
        hasListFilterContent(
          actualType === FieldType.Rollup || extraFilters.has(filter) ? content : withoutDeletedOptions(field, content)
        )
      );
    case FieldType.Person:
    case FieldType.CreatedBy:
    case FieldType.LastEditedBy:
      return (
        condition === PersonFilterCondition.PersonIsEmpty ||
        condition === PersonFilterCondition.PersonIsNotEmpty ||
        hasListFilterContent(content)
      );
    case FieldType.Number:
    case FieldType.Time:
      return (
        condition === NumberFilterCondition.NumberIsEmpty ||
        condition === NumberFilterCondition.NumberIsNotEmpty ||
        hasNumericFilterContent(content)
      );
    case FieldType.DateTime:
    case FieldType.CreatedTime:
    case FieldType.LastEditedTime:
      if (
        [
          DateFilterCondition.DateStartIsEmpty,
          DateFilterCondition.DateStartIsNotEmpty,
          DateFilterCondition.DateEndIsEmpty,
          DateFilterCondition.DateEndIsNotEmpty,
        ].includes(condition) ||
        isRelativeDateFilter(condition, content)
      )
        return true;
      if (actualType !== FieldType.Rollup && !hasTextFilterContent(content)) return false;
      try {
        const date = JSON.parse(content || '{}');
        const valid = (value: unknown) =>
          value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

        // Like desktop's `get_strategy`, a filter without its date (a cleared
        // picker writes `{"timestamp":null}`) or half a range does not narrow rows.
        return [DateFilterCondition.DateStartsBetween, DateFilterCondition.DateEndsBetween].includes(condition)
          ? valid(date.start) && valid(date.end)
          : valid(date.timestamp);
      } catch {
        // Malformed view-filter content falls back to "starts on today" in parseFilter.
        return actualType !== FieldType.Rollup;
      }

    case FieldType.Checkbox:
    case FieldType.Checklist:
    case FieldType.Media:
      return true;
    default:
      return null;
  }
}

function getEffectiveFilterSnapshot(
  filterNode: YDatabaseFilter,
  fields: YDatabaseFields
): EffectiveFilterSnapshot | MatchesAll | null {
  const node = normalizeFilterNode(filterNode);

  if (!node) return null;

  const filterTypeValue = Number(node.get(YjsDatabaseKey.filter_type));
  const filterType = Number.isFinite(filterTypeValue) ? filterTypeValue : FilterType.Data;

  if (filterType === FilterType.And || filterType === FilterType.Or) {
    const children = reduceFilterGroup(
      filterType,
      getFilterChildren(node).map((child) => getEffectiveFilterSnapshot(child, fields))
    );

    return Array.isArray(children) ? { filterType, children } : children;
  }

  const fieldId = node.get(YjsDatabaseKey.field_id);
  const field = fields.get(fieldId);
  const ineffectiveRule = getIneffectiveRule(node, field, fields);

  if (ineffectiveRule !== undefined) return ineffectiveRule;

  return {
    filterType,
    fieldId,
    fieldType: Number(field.get(YjsDatabaseKey.type)),
    condition: Number(node.get(YjsDatabaseKey.condition)),
    content: node.get(YjsDatabaseKey.content),
    ...(Number(field.get(YjsDatabaseKey.type)) === FieldType.Rollup
      ? {
          rollupMetadata: parseRollupFilterMetadata(node.get(YjsDatabaseKey.rollup_meta)),
          rollupTargetFieldType: rollupPredicateType(parseFilter(FieldType.Rollup, node), field),
        }
      : {}),
  };
}

export function getEffectiveFiltersSnapshot(filters?: FilterList, fields?: YDatabaseFields) {
  if (!filters || !fields) return [];

  return filters
    .toArray()
    .map((filterNode) => getEffectiveFilterSnapshot(filterNode, fields))
    .filter((snapshot): snapshot is EffectiveFilterSnapshot => snapshot !== null && snapshot !== MATCHES_ALL);
}

export function hasEffectiveFilters(filters?: FilterList, fields?: YDatabaseFields) {
  return getEffectiveFiltersSnapshot(filters, fields).length > 0;
}

/**
 * Whether the view's filters are stored as an advanced AND/OR tree
 * (root node is an And/Or group) rather than a flat list of Data filters.
 * Handles both Yjs maps and plain objects arriving from desktop sync.
 */
export function hasAdvancedFilterRoot(filters?: FilterList): boolean {
  if (!filters || filters.length === 0) return false;

  const root = normalizeFilterNode(filters.get(0));

  if (!root) return false;

  const filterType = Number(root.get(YjsDatabaseKey.filter_type));

  return filterType === FilterType.And || filterType === FilterType.Or;
}

function parseRelationFilterIds(content: string): string[] | null {
  const trimmed = content.trim();

  if (!trimmed) return null;

  try {
    const parsed = JSON.parse(trimmed);

    if (Array.isArray(parsed)) {
      return parsed.map((id) => String(id)).filter(Boolean);
    }
  } catch (e) {
    return null;
  }

  return null;
}

export function relationFilterFillData(content: string, condition: number): RowId[] | null {
  const normalized = normalizeRelationCondition(condition);

  if (normalized !== RelationFilterCondition.RelationContains) {
    return null;
  }

  return parseRelationFilterIds(content) ?? null;
}

function getRelationRowIds(cellData: unknown): string[] {
  if (!cellData) return [];

  if (typeof cellData === 'object' && 'toJSON' in cellData) {
    const json = (cellData as { toJSON: () => unknown }).toJSON();

    if (Array.isArray(json)) {
      return json.map((id) => String(id)).filter(Boolean);
    }
  }

  if (Array.isArray(cellData)) {
    return cellData.map((id) => String(id)).filter(Boolean);
  }

  if (typeof cellData === 'string') {
    try {
      const parsed = JSON.parse(cellData);

      if (Array.isArray(parsed)) {
        return parsed.map((id) => String(id)).filter(Boolean);
      }
    } catch (e) {
      return cellData
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
    }
  }

  return [];
}

function normalizeRelationCondition(condition: number): RelationFilterCondition | null {
  switch (condition) {
    case RelationFilterCondition.RelationIsEmpty:
    case RelationFilterCondition.RelationIsNotEmpty:
    case RelationFilterCondition.RelationContains:
    case RelationFilterCondition.RelationDoesNotContain:
      return condition;
    case RelationFilterCondition.RelationLegacyTextIsEmpty:
      return RelationFilterCondition.RelationIsEmpty;
    case RelationFilterCondition.RelationLegacyTextIsNotEmpty:
      return RelationFilterCondition.RelationIsNotEmpty;
    default:
      return null;
  }
}

export function relationFilterCheck(cellData: unknown, filterRowIds: string[], condition: number) {
  const normalized = normalizeRelationCondition(condition);

  if (normalized === null) return true;

  const cellRowIds = getRelationRowIds(cellData);

  switch (normalized) {
    case RelationFilterCondition.RelationIsEmpty:
      return cellRowIds.length === 0;
    case RelationFilterCondition.RelationIsNotEmpty:
      return cellRowIds.length > 0;
    case RelationFilterCondition.RelationContains:
      if (filterRowIds.length === 0) return true;
      return some(filterRowIds, (rowId) => cellRowIds.includes(rowId));
    case RelationFilterCondition.RelationDoesNotContain:
      if (filterRowIds.length === 0) return true;
      return every(filterRowIds, (rowId) => !cellRowIds.includes(rowId));
    default:
      return true;
  }
}

// ============================================================================
// Tree utility types and functions for per-row operator support
// ============================================================================

export interface FilterDraft {
  id: string;
  fieldId: string;
  fieldType: number;
  rollupTargetFieldType?: FieldType;
  rollupMetadata?: RollupFilterMetadata;
  condition: number;
  content: string;
  operator: FilterType.And | FilterType.Or | null;
  /** The type that a rule without effect was saved for. It must not apply with another meaning. */
  pausedType?: FieldType;
}

export function resolveRollupFilterTargetFieldType(fieldType: FieldType, field?: YDatabaseField): FieldType | undefined {
  // A formula filter is evaluated with the vocabulary of the formula's result
  // type. Persisting it in the same slot lets the server (which cannot
  // evaluate formulas) rebuild the right filter variant.
  if (fieldType === FieldType.Formula) return field ? formulaPredicateFieldType(field) : FieldType.RichText;
  if (fieldType !== FieldType.Rollup) return undefined;

  // Desktop persists the evaluated filter variant, not the Rollup's raw target
  // field type. Every non-numeric Rollup is evaluated as text.
  const option = field && parseRollupTypeOption(field);

  return option ? rollupResultType(option, resolvedRollupSourceType(field)) : FieldType.RichText;
}

/**
 * Recursively flatten a filter tree into a flat list with per-row operators.
 * Mirrors the desktop's `collectFilters()` logic from `filter_entities.dart`.
 */
export function flattenFilterTree(filtersArray: YDatabaseFilters, fields: YDatabaseFields): FilterDraft[] {
  const result: FilterDraft[] = [];

  if (!filtersArray || filtersArray.length === 0) return result;

  const rootFilter = filtersArray.get(0);

  if (!rootFilter) return result;

  const rootNode =
    typeof rootFilter.get === 'function'
      ? rootFilter
      : wrapPlainObjectAsFilter(rootFilter as unknown as Record<string, unknown>);

  const rootType = Number(rootNode.get(YjsDatabaseKey.filter_type));

  if (rootType !== FilterType.And && rootType !== FilterType.Or) {
    // Not in advanced mode - single flat data filter
    return result;
  }

  const rootOperator = rootType; // Already narrowed to And | Or by the guard above
  const children = getFilterChildren(rootNode);

  for (let i = 0; i < children.length; i++) {
    collectFiltersRecursive(children[i], i === 0 ? null : rootOperator, fields, result);
  }

  // Also collect any sibling top-level filters at indices 1+ (can appear from
  // concurrent desktop sync adding flat filters while web is in advanced mode).
  // filterBy() combines top-level entries with AND, so siblings always get And.
  for (let i = 1; i < filtersArray.length; i++) {
    const sibling = filtersArray.get(i);

    if (!sibling) continue;

    // Siblings are always AND'd with the root group by filterBy().
    collectFiltersRecursive(sibling, FilterType.And, fields, result);
  }

  return result;
}

function collectFiltersRecursive(
  filterNode: YDatabaseFilter,
  inheritedOperator: FilterType.And | FilterType.Or | null,
  fields: YDatabaseFields,
  result: FilterDraft[]
): void {
  const node =
    typeof filterNode.get === 'function'
      ? filterNode
      : wrapPlainObjectAsFilter(filterNode as unknown as Record<string, unknown>);

  const filterType = Number(node.get(YjsDatabaseKey.filter_type));

  if (filterType === FilterType.And || filterType === FilterType.Or) {
    const groupOperator = filterType; // Already narrowed to And | Or by the guard above
    const children = getFilterChildren(node);

    for (let i = 0; i < children.length; i++) {
      collectFiltersRecursive(children[i], i === 0 ? inheritedOperator : groupOperator, fields, result);
    }

    return;
  }

  // Data filter - extract as draft
  const fieldId = node.get(YjsDatabaseKey.field_id);

  if (!fieldId) return;

  const field = fields.get(fieldId);
  let fieldTypeNum: number;

  if (field) {
    fieldTypeNum = Number(field.get(YjsDatabaseKey.type));
  } else {
    // Desktop stores field type under 'ty' key; YjsDatabaseKey.type resolves to 'ty'
    const tyValue = node.get(YjsDatabaseKey.type);

    fieldTypeNum = tyValue !== undefined ? Number(tyValue) : FieldType.RichText;
  }

  const persistedRollupTargetFieldType = node.get(YjsDatabaseKey.rollup_target_type);
  let rollupTargetFieldType: FieldType | undefined;

  if (fieldTypeNum === FieldType.Formula) {
    rollupTargetFieldType = savedFormulaPredicateType(persistedRollupTargetFieldType);
  } else if (fieldTypeNum === FieldType.Rollup) {
    rollupTargetFieldType =
      persistedRollupTargetFieldType !== undefined
        ? (Number(persistedRollupTargetFieldType) as FieldType)
        : rollupPredicateType(
            { rollupMetadata: parseRollupFilterMetadata(node.get(YjsDatabaseKey.rollup_meta)) },
            field
          );
  }

  const storedType = node.get(YjsDatabaseKey.type);
  const content = String(node.get(YjsDatabaseKey.content) ?? '');

  result.push({
    id: String(node.get(YjsDatabaseKey.id) ?? ''),
    fieldId,
    fieldType: fieldTypeNum,
    rollupTargetFieldType,
    rollupMetadata: parseRollupFilterMetadata(node.get(YjsDatabaseKey.rollup_meta)),
    condition: rewrittenVerificationCondition(storedType, content) ?? Number(node.get(YjsDatabaseKey.condition)),
    content,
    operator: inheritedOperator,
    ...(field && verificationFilterTypeMismatch(node, field)
      ? { pausedType: filterPropertyType(storedType, content) }
      : {}),
  });
}

/**
 * Group consecutive drafts by their operator.
 * Mirrors desktop's `_groupByConsecutiveOperator()`.
 *
 * Example: [A(null), B(Or), C(Or), D(And)] →
 *   [{ operator: Or, drafts: [A, B, C] }, { operator: And, drafts: [D] }]
 */
export function groupByConsecutiveOperator(
  drafts: FilterDraft[]
): { operator: FilterType.And | FilterType.Or; drafts: FilterDraft[] }[] {
  if (drafts.length < 2) {
    return [{ operator: FilterType.And, drafts }];
  }

  const groups: { operator: FilterType.And | FilterType.Or; drafts: FilterDraft[] }[] = [];
  let currentOperator = drafts[1].operator ?? FilterType.And;
  let currentDrafts: FilterDraft[] = [drafts[0], drafts[1]];

  for (let i = 2; i < drafts.length; i++) {
    const op = drafts[i].operator ?? FilterType.And;

    if (op === currentOperator) {
      currentDrafts.push(drafts[i]);
    } else {
      groups.push({ operator: currentOperator, drafts: currentDrafts });
      currentOperator = op;
      currentDrafts = [drafts[i]];
    }
  }

  groups.push({ operator: currentOperator, drafts: currentDrafts });

  return groups;
}

type FilterOptions = {
  getRelationCellText?: (rowId: string, fieldId: string) => string;
  getRollupCellText?: (rowId: string, fieldId: string) => string;
  /** Full rollup result including the raw numeric, for desktop-parity numeric comparison. */
  getRollupCellValue?: (rowId: string, fieldId: string) => RollupCellValue;
  /** Member names, related titles and rollup results for formula filters. */
  getFormulaContext?: (rowId: string) => ReadFieldValueContext;
};

type SelectOptionFilterContext = {
  content: string;
  filterOptionIds: string[];
  filterOptionIdSet: Set<string>;
  optionIdByValue: Map<string, string>;
};

function createPredicate(conditions: ((row: Row) => boolean)[]) {
  return function (item: Row) {
    return every(conditions, (condition) => condition(item));
  };
}

function createSelectOptionFilterContext(field: YDatabaseField, content: string): SelectOptionFilterContext {
  const typeOption = parseSelectOptionTypeOptions(field);
  const optionIdByValue = new Map<string, string>();

  typeOption?.options?.forEach((option) => {
    if (option.id) optionIdByValue.set(option.id, option.id);
    if (option.name) optionIdByValue.set(option.name, option.id);
  });

  const filterOptionIds = content
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  return {
    content,
    filterOptionIds,
    filterOptionIdSet: new Set(filterOptionIds),
    optionIdByValue,
  };
}

function getSelectedOptionIds(data: unknown, context: SelectOptionFilterContext) {
  if (typeof data !== 'string') return [];

  const trimmed = data.trim();
  const looksLikeChecklist =
    trimmed.startsWith('{') || trimmed.includes('[x]') || trimmed.includes('[X]') || trimmed.includes('[ ]');
  const checklist = looksLikeChecklist ? parseChecklistFlexible(data) : null;
  const rawIdsOrNames = checklist
    ? checklist.selectedOptionIds
        ?.map((idOrName) => checklist.options?.find((opt) => opt.id === idOrName)?.name ?? idOrName)
        .filter(Boolean) ?? []
    : data
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

  return rawIdsOrNames
    .map((idOrName) => context.optionIdByValue.get(idOrName))
    .filter((item): item is string => Boolean(item));
}

function selectOptionFilterCheckWithContext(data: unknown, condition: number, context: SelectOptionFilterContext) {
  const selectedIds = getSelectedOptionIds(data, context);

  if (SelectOptionFilterCondition.OptionIsEmpty === condition) {
    return selectedIds.length === 0;
  }

  if (SelectOptionFilterCondition.OptionIsNotEmpty === condition) {
    return selectedIds.length > 0;
  }

  switch (condition) {
    case SelectOptionFilterCondition.OptionIs:
      if (!context.content) return true;
      if (selectedIds.length === 0) return false;
      return every(selectedIds, (id) => context.filterOptionIdSet.has(id));

    case SelectOptionFilterCondition.OptionIsNot:
      if (!context.content) return true;
      if (selectedIds.length === 0) return true;
      return !every(selectedIds, (id) => context.filterOptionIdSet.has(id));

    case SelectOptionFilterCondition.OptionContains:
      if (!context.content) return true;
      if (selectedIds.length === 0) return false;
      return some(selectedIds, (id) => context.filterOptionIdSet.has(id));

    case SelectOptionFilterCondition.OptionDoesNotContain:
      if (!context.content) return true;
      if (selectedIds.length === 0) return true;
      return every(context.filterOptionIds, (option) => !selectedIds.includes(option));

    default:
      return false;
  }
}

function parseJsonStringArray(value: string, logMessage?: string) {
  try {
    const parsed = JSON.parse(value || '[]');

    return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
  } catch (e) {
    if (logMessage) {
      console.error(logMessage, e);
    }

    return null;
  }
}

function personFilterCheckWithParsedIds(
  userIds: string[],
  filterIds: string[],
  condition: number,
  fieldType = FieldType.Person
) {
  if (PersonFilterCondition.PersonIsEmpty === condition) {
    return userIds.length === 0;
  }

  if (PersonFilterCondition.PersonIsNotEmpty === condition) {
    return userIds.length > 0;
  }

  switch (condition) {
    case PersonFilterCondition.PersonContains:
      if (filterIds.length === 0) return true;
      // Each attribution field has one author. Selected authors are alternatives,
      // while a Person property can contain every selected person at once.
      if (isAttributionFieldType(fieldType)) return userIds.some((uid) => filterIds.includes(uid));
      return every(filterIds, (id) => userIds.includes(id));

    case PersonFilterCondition.PersonDoesNotContain:
      if (filterIds.length === 0) return true;
      return every(filterIds, (id) => !userIds.includes(id));

    default:
      return false;
  }
}

function personFilterCheckWithIds(data: string, filterIds: string[] | null, condition: number) {
  if (!filterIds) return false;

  const userIds = parseJsonStringArray(data);

  if (!userIds) return false;

  return personFilterCheckWithParsedIds(userIds, filterIds, condition);
}

export function filterBy(
  rows: Row[],
  filters: FilterList,
  fields: YDatabaseFields,
  rowMetas: Record<RowId, YDoc>,
  options?: FilterOptions
) {
  const filterArray = filters.toArray();

  if (filterArray.length === 0 || fields.size === 0) return rows;

  // Formula filters evaluate every row; read the schema once for the pass.
  let formulaSchema: FormulaFieldSchema[] | undefined;
  const getFormulaSchema = () => (formulaSchema ??= readFormulaSchema(fields));

  let hasVerificationPredicate = false;
  const compileFilterPredicate = (filterNode: YDatabaseFilter): ((row: Row) => boolean) | MatchesAll | null => {
    if (!filterNode || typeof filterNode !== 'object') {
      return null;
    }

    // Wrap plain objects that lack .get() (e.g. from desktop sync)
    const node =
      typeof filterNode.get === 'function'
        ? filterNode
        : wrapPlainObjectAsFilter(filterNode as unknown as Record<string, unknown>);

    const filterType = Number(node.get(YjsDatabaseKey.filter_type));

    if (filterType === FilterType.And || filterType === FilterType.Or) {
      const childPredicates = reduceFilterGroup(filterType, getFilterChildren(node).map(compileFilterPredicate));

      if (!Array.isArray(childPredicates)) return childPredicates;

      if (filterType === FilterType.And) {
        return (row: Row) => every(childPredicates, (predicate) => predicate(row));
      }

      return (row: Row) => some(childPredicates, (predicate) => predicate(row));
    }

    const fieldId = node.get(YjsDatabaseKey.field_id);
    const field = fields.get(fieldId);
    const ineffectiveRule = getIneffectiveRule(node, field, fields);

    if (ineffectiveRule !== undefined) return ineffectiveRule;

    const fieldType = Number(field.get(YjsDatabaseKey.type));

    if (fieldType === FieldType.Verification) hasVerificationPredicate = true;
    // A formula filters with the vocabulary of its result type.
    const formulaPredicateType = fieldType === FieldType.Formula ? formulaPredicateFieldType(field, fields) : undefined;
    const filterValue = parseFilter(formulaPredicateType ?? fieldType, node);
    const condition = Number(filterValue.condition);
    const rawContent = filterValue.content;
    const content = typeof rawContent === 'string' ? rawContent : '';
    const relationRowIds = fieldType === FieldType.Relation ? parseRelationFilterIds(content) : undefined;
    const selectOptionContext =
      fieldType === FieldType.SingleSelect || fieldType === FieldType.MultiSelect
        ? createSelectOptionFilterContext(field, content)
        : undefined;
    const personFilterIds = [FieldType.Person, FieldType.CreatedBy, FieldType.LastEditedBy].includes(fieldType)
      ? parseJsonStringArray(content)
      : undefined;

    return (row: Row): boolean => {
      const rowId = row.id;

      if (fieldType === FieldType.Verification) {
        return matchesVerificationFilter(readVerificationFieldSnapshot(field, rowId), filterValue as VerificationFilter);
      }

      const rowMeta = rowMetas[rowId];

      if (!rowMeta) return false;

      const snapshot = getRowConditionSnapshot(rowMeta);

      if (!snapshot) return false;

      if (fieldType === FieldType.Formula) {
        const result = evaluateFormulaForRow(
          field,
          fieldId,
          getFormulaSchema(),
          snapshot.row,
          rowId,
          options?.getFormulaContext?.(rowId)
        );

        switch (formulaPredicateType) {
          case FieldType.Number:
            return numberFilterCheck(formulaResultToNumberText(result), content, condition);
          case FieldType.Checkbox:
            return checkboxFilterCheck(result.rawBoolean ? 'Yes' : 'No', condition);
          case FieldType.DateTime:
            return dateFilterCheck(formulaResultToDateCell(result), filterValue as DateFilter);
          default:
            return textFilterCheck(result.error ? '' : result.text, content, condition);
        }
      }

      const cellData = getConditionCellData(snapshot, fieldId, field);

      if (fieldType === FieldType.Relation) {
        const relationCellData = getConditionRelationRowIds(snapshot, fieldId);

        if (relationRowIds !== null && relationRowIds !== undefined) {
          return relationFilterCheck(relationCellData, relationRowIds, condition);
        }

        // Empty content on the new relation conditions (IsEmpty / IsNotEmpty /
        // Contains / DoesNotContain) means "evaluate by relation row IDs";
        // route to relationFilterCheck so it inspects cellRowIds. Falling
        // through to textFilterCheck would either hide every row (DoesNotContain)
        // or treat rows with relation IDs but blank/deleted titles as empty.
        if (
          !content.trim() &&
          (condition === RelationFilterCondition.RelationIsEmpty ||
            condition === RelationFilterCondition.RelationIsNotEmpty ||
            condition === RelationFilterCondition.RelationContains ||
            condition === RelationFilterCondition.RelationDoesNotContain)
        ) {
          return relationFilterCheck(relationCellData, [], condition);
        }

        const cellText = options?.getRelationCellText?.(rowId, fieldId) ?? '';

        return textFilterCheck(cellText, content, condition);
      }

      switch (fieldType) {
        case FieldType.URL:
        case FieldType.RichText:
        case FieldType.Summary:
        case FieldType.Translate:
          return textFilterCheck(getConditionCellText(snapshot, fieldId, field), content, condition);
        case FieldType.Rollup:
          return rollupFilterCheck(
            options?.getRollupCellValue?.(rowId, fieldId),
            node,
            field,
            options?.getRollupCellText?.(rowId, fieldId)
          );

        case FieldType.Time:
        case FieldType.Number:
          return numberFilterCheck(getConditionCellText(snapshot, fieldId, field), content, condition);
        case FieldType.Checkbox:
          return checkboxFilterCheck(cellData, condition);
        case FieldType.SingleSelect:
        case FieldType.MultiSelect:
          return selectOptionContext
            ? selectOptionFilterCheckWithContext(cellData, condition, selectOptionContext)
            : selectOptionFilterCheck(field, cellData, content, condition);
        case FieldType.Checklist:
          return checklistFilterCheck(cellData as string, content, condition);
        case FieldType.Media:
          return mediaFilterCheck(cellData, condition);
        case FieldType.DateTime:
          return dateFilterCheck(getConditionDateCell(snapshot, fieldId, field), filterValue as DateFilter);
        case FieldType.CreatedTime: {
          const data = snapshot.row.get(YjsDatabaseKey.created_at);

          return rowTimeFilterCheck(data, filterValue as DateFilter);
        }

        case FieldType.LastEditedTime: {
          const data = snapshot.row.get(YjsDatabaseKey.last_modified);

          return rowTimeFilterCheck(data, filterValue as DateFilter);
        }

        case FieldType.Person: {
          return personFilterCheckWithIds(
            typeof cellData === 'string' ? cellData : '',
            personFilterIds ?? null,
            condition
          );
        }

        case FieldType.CreatedBy:
        case FieldType.LastEditedBy: {
          const attribute =
            fieldType === FieldType.CreatedBy ? YjsDatabaseKey.created_by : YjsDatabaseKey.last_edited_by;
          const uid = canonicalizeUserUid(snapshot.row.get(attribute));
          const userIds = uid === null ? [] : [uid];

          return personFilterCheckWithParsedIds(userIds, personFilterIds ?? [], condition, fieldType);
        }

        default:
          return true;
      }
    };
  };

  const conditions = filterArray
    .map(compileFilterPredicate)
    .filter((predicate): predicate is (row: Row) => boolean => predicate !== null && predicate !== MATCHES_ALL);

  if (conditions.length === 0 || (!hasVerificationPredicate && Object.keys(rowMetas).length === 0)) return rows;

  const predicate = createPredicate(conditions);

  return filter(rows, predicate);
}

export function textFilterCheck(data: string, content: string, condition: TextFilterCondition) {
  const comparable = (text: string) => withOrdinarySpaces(text).toLocaleLowerCase();

  switch (condition) {
    case TextFilterCondition.TextContains:
      return comparable(data).includes(comparable(content));
    case TextFilterCondition.TextDoesNotContain:
      return !comparable(data).includes(comparable(content));
    // Case-insensitive like desktop (`cell_filter.rs`), so a text drill-down
    // matches the same rows on both clients (WP13 decision 12).
    case TextFilterCondition.TextIs:
      return comparable(data) === comparable(content);
    case TextFilterCondition.TextIsNot:
      return comparable(data) !== comparable(content);
    case TextFilterCondition.TextIsEmpty:
      return data === '';
    case TextFilterCondition.TextIsNotEmpty:
      return data !== '';
    case TextFilterCondition.TextEndsWith:
      return comparable(data).endsWith(comparable(content));
    case TextFilterCondition.TextStartsWith:
      return comparable(data).startsWith(comparable(content));
    default:
      return false;
  }
}

/** What `new Big` accepts. A caught exception for every row would be slow. */
const DECIMAL = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/** Reads the results of formulas, too, which can be larger than the number of a cell. */
function toBig(text: string | null): Big | null {
  return text && DECIMAL.test(text) ? new Big(text) : null;
}

export function numberFilterCheck(data: string, content: string, condition: number) {
  if (condition === NumberFilterCondition.NumberIsEmpty) return data === '';
  if (condition === NumberFilterCondition.NumberIsNotEmpty) return data !== '';

  if (content.trim() === '') {
    return true;
  }

  const number = toBig(data);
  // Other apps and older versions could store a text such as "5 " or "2,500".
  const expected = number && (toBig(content) ?? toBig(parseNumberInput(content)));

  if (!number || !expected) {
    return false;
  }

  const res = number.cmp(expected);

  switch (condition) {
    case NumberFilterCondition.Equal:
      return res === 0;
    case NumberFilterCondition.NotEqual:
      return res !== 0;
    case NumberFilterCondition.GreaterThan:
      return res > 0;
    case NumberFilterCondition.GreaterThanOrEqualTo:
      return res >= 0;
    case NumberFilterCondition.LessThan:
      return res < 0;
    case NumberFilterCondition.LessThanOrEqualTo:
      return res <= 0;
    default:
      return false;
  }
}

export function checkboxFilterCheck(data: unknown, condition: number) {
  switch (condition) {
    case CheckboxFilterCondition.IsChecked:
      return parseCheckboxValue(data as string);
    case CheckboxFilterCondition.IsUnChecked:
      return !parseCheckboxValue(data as string);
    default:
      return false;
  }
}

function mediaFilterCheck(data: unknown, condition: number) {
  const hasFiles = Array.isArray(data) && data.length > 0;

  // These condition ids are shared with Desktop and the persisted MCP view filters.
  if (condition === 0) return !hasFiles;
  if (condition === 1) return hasFiles;
  return true;
}

export function checklistFilterCheck(data: unknown, content: string, condition: number) {
  const percentage = typeof data === 'string' ? parseChecklistFlexible(data)?.percentage ?? 0 : 0;

  if (condition === ChecklistFilterCondition.IsComplete) {
    return percentage === 1;
  }

  return percentage !== 1;
}

/**
 * Date filter values as strings. Persisted content may hold `null` for a
 * missing date, which a destructuring default would not replace.
 */
function dateFilterValues(filter: DateFilter) {
  const text = (value: number | string | null | undefined) =>
    value === null || value === undefined ? '' : String(value);

  return { end: text(filter.end), start: text(filter.start), timestamp: text(filter.timestamp) };
}

export function rowTimeFilterCheck(data: string, filter: DateFilter) {
  if (isRelativeDateCondition(filter.condition)) {
    return relativeDateRangeMatches(data, filter);
  }

  const { condition } = filter;
  const { end, start, timestamp } = dateFilterValues(resolveRelativeDates(filter));

  if (isDateComparisonCondition(condition) && timestamp === '') return false;
  if (condition === DateFilterCondition.DateStartsBetween && (start === '' || end === '')) return false;

  switch (condition) {
    case DateFilterCondition.DateStartIsEmpty:
      return !data;
    case DateFilterCondition.DateStartIsNotEmpty:
      return !!data;
    case DateFilterCondition.DateStartsOn:
      return isTimestampInSameDay(data, timestamp.toString());
    case DateFilterCondition.DateStartsBefore:
      if (!data) return false;
      return compareTimestampDays(data, timestamp.toString()) < 0;
    case DateFilterCondition.DateStartsAfter:
      if (!data) return false;
      return compareTimestampDays(data, timestamp.toString()) > 0;
    case DateFilterCondition.DateStartsOnOrBefore:
      if (!data) return false;
      return compareTimestampDays(data, timestamp.toString()) <= 0;
    case DateFilterCondition.DateStartsOnOrAfter:
      if (!data) return false;
      return compareTimestampDays(data, timestamp.toString()) >= 0;
    case DateFilterCondition.DateStartsBetween:
      if (!data) return false;
      return isTimestampInDayRange(data, start.toString(), end.toString());
    default:
      return false;
  }
}

// Resolves a relative-date filter to a concrete [start, end] range and tests whether
// the cell's relevant timestamp (start for "DateStarts*", end for "DateEnds*") falls in it.
function relativeDateRangeMatches(data: string, filter: DateFilter, endTimestamp?: string): boolean {
  // Mirrors desktop: DateStarts* relatives match against cell.start; DateEnds* match against
  // cell.end, falling back to cell.start when the cell has no end (Rust `end_timestamp.or(timestamp)`).
  const target = isEndDateCondition(filter.condition) ? endTimestamp || data : data;

  if (!target) return false;

  const resolved = resolveRelativeDates(filter);

  // Single-day relatives (Today/Yesterday/Tomorrow) → same-day check.
  if (resolved.timestamp !== undefined) {
    return isTimestampInSameDay(target, resolved.timestamp.toString());
  }

  if (resolved.start !== undefined && resolved.end !== undefined) {
    return isTimestampInDayRange(target, resolved.start.toString(), resolved.end.toString());
  }

  return false;
}

export function dateFilterCheck(cell: DateTimeCell | null, filter: DateFilter) {
  const { data = '', endTimestamp = '' } = cell || {};

  if (isRelativeDateCondition(filter.condition)) {
    return relativeDateRangeMatches(data, filter, endTimestamp);
  }

  const { condition } = filter;
  const { end, start, timestamp } = dateFilterValues(resolveRelativeDates(filter));

  if (isDateComparisonCondition(condition) && timestamp === '') return false;
  if (
    [DateFilterCondition.DateStartsBetween, DateFilterCondition.DateEndsBetween].includes(condition) &&
    (start === '' || end === '')
  ) return false;

  switch (condition) {
    case DateFilterCondition.DateEndIsEmpty:
      return !endTimestamp;
    case DateFilterCondition.DateStartIsEmpty:
      return !data;
    case DateFilterCondition.DateEndIsNotEmpty:
      return !!endTimestamp;
    case DateFilterCondition.DateStartIsNotEmpty:
      return !!data;
    case DateFilterCondition.DateStartsOn:
      if (!data) return false;
      return isTimestampInSameDay(data, timestamp.toString());
    case DateFilterCondition.DateEndsOn:
      if (!endTimestamp) return false;
      return isTimestampInSameDay(endTimestamp, timestamp.toString());
    case DateFilterCondition.DateStartsBefore:
      if (!data) return false;
      return compareTimestampDays(data, timestamp.toString()) < 0;
    case DateFilterCondition.DateEndsBefore:
      if (!endTimestamp) return false;
      return compareTimestampDays(endTimestamp, timestamp.toString()) < 0;
    case DateFilterCondition.DateStartsAfter:
      if (!data) return false;
      return compareTimestampDays(data, timestamp.toString()) > 0;
    case DateFilterCondition.DateEndsAfter:
      if (!endTimestamp) return false;
      return compareTimestampDays(endTimestamp, timestamp.toString()) > 0;
    case DateFilterCondition.DateStartsOnOrBefore:
      if (!data) return false;
      return compareTimestampDays(data, timestamp.toString()) <= 0;
    case DateFilterCondition.DateEndsOnOrBefore:
      if (!endTimestamp) return false;
      return compareTimestampDays(endTimestamp, timestamp.toString()) <= 0;
    case DateFilterCondition.DateStartsOnOrAfter:
      if (!data) return false;
      return compareTimestampDays(data, timestamp.toString()) >= 0;
    case DateFilterCondition.DateEndsOnOrAfter:
      if (!endTimestamp) return false;
      return compareTimestampDays(endTimestamp, timestamp.toString()) >= 0;
    case DateFilterCondition.DateStartsBetween:
      if (!data) return false;
      return isTimestampInDayRange(data, start.toString(), end.toString());
    case DateFilterCondition.DateEndsBetween:
      if (!endTimestamp) return false;
      return isTimestampInDayRange(endTimestamp, start.toString(), end.toString());
    default:
      return false;
  }
}

export function selectOptionFilterCheck(field: YDatabaseField, data: unknown, content: string, condition: number) {
  return selectOptionFilterCheckWithContext(data, condition, createSelectOptionFilterContext(field, content));
}

export function personFilterCheck(data: string, content: string, condition: number, fieldType = FieldType.Person) {
  const userIds = parseJsonStringArray(data, 'Error parsing person filter data:');
  const filterIds = parseJsonStringArray(content, 'Error parsing person filter data:');

  if (!userIds || !filterIds) return false;

  return personFilterCheckWithParsedIds(userIds, filterIds, condition, fieldType);
}

// Return the default value for the filter
export function textFilterFillData(content: string, condition: number) {
  switch (condition) {
    case TextFilterCondition.TextContains:
    case TextFilterCondition.TextStartsWith:
    case TextFilterCondition.TextEndsWith:
      return content;
    case TextFilterCondition.TextDoesNotContain:
      return '';
    case TextFilterCondition.TextIs:
      return content;
    case TextFilterCondition.TextIsNot:
      return '';
    case TextFilterCondition.TextIsEmpty:
      return '';
    case TextFilterCondition.TextIsNotEmpty:
      return 'Untitled';
    default:
      return '';
  }
}

export function numberFilterFillData(content: string, condition: number) {
  switch (condition) {
    case NumberFilterCondition.Equal:
      return content;
    case NumberFilterCondition.NotEqual:
      return '';
    case NumberFilterCondition.GreaterThan:
      return new Big(parseNumberInput(content) ?? 0).plus(1).toFixed();
    case NumberFilterCondition.GreaterThanOrEqualTo:
      return content;
    case NumberFilterCondition.LessThan:
      return new Big(parseNumberInput(content) ?? 0).minus(1).toFixed();
    case NumberFilterCondition.LessThanOrEqualTo:
      return content;
    default:
      return '';
  }
}

export function checkboxFilterFillData(condition: number) {
  switch (condition) {
    case CheckboxFilterCondition.IsChecked:
      return 'Yes';
    case CheckboxFilterCondition.IsUnChecked:
      return 'No';
    default:
      return '';
  }
}

export function checklistFilterFillData(content: string, condition: number) {
  switch (condition) {
    case ChecklistFilterCondition.IsComplete:
      return JSON.stringify({
        options: [
          {
            id: '1',
            name: 'Todo',
          },
        ],
        selected_option_ids: ['1'],
      });
    default:
      return '';
  }
}

export function selectOptionFilterFillData(content: string, condition: number) {
  switch (condition) {
    case SelectOptionFilterCondition.OptionIs:
      return content;
    case SelectOptionFilterCondition.OptionIsNot:
      return '';
    case SelectOptionFilterCondition.OptionContains:
      return content;
    case SelectOptionFilterCondition.OptionDoesNotContain:
      return '';
    case SelectOptionFilterCondition.OptionIsEmpty:
      return '';
    case SelectOptionFilterCondition.OptionIsNotEmpty:
      return content;
    default:
      return '';
  }
}

export function dateFilterFillData(filter: YDatabaseFilter): {
  data: string;
  endTimestamp?: string;
  includeTime?: boolean;
  isRange?: boolean;
} {
  const content = filter.get(YjsDatabaseKey.content);
  const condition = Number(filter.get(YjsDatabaseKey.condition));
  const today = dayjs().startOf('day').unix().toString();

  // Relative-date conditions (Today / This week / etc.) ignore the stored
  // timestamp and always pre-fill from the resolved range so the new row
  // satisfies the filter.
  if (isRelativeDateCondition(condition)) {
    const isEnd = isEndDateCondition(condition);

    // Today lies in every "relative to today" range.
    if (isParameterizedRelativeCondition(condition)) {
      return isEnd ? { data: today, endTimestamp: today, isRange: true } : { data: today, isRange: false };
    }

    const resolved = resolveRelativeDates({
      condition,
      timestamp: undefined,
      start: undefined,
      end: undefined,
    } as DateFilter);
    const fill = (resolved.timestamp ?? resolved.start ?? Number(today)).toString();

    return isEnd ? { data: fill, endTimestamp: fill, isRange: true } : { data: fill, isRange: false };
  }

  try {
    const parsed = resolveRelativeDates({ ...JSON.parse(content || '{}'), condition });
    // A cleared picker stores null, which destructuring defaults would keep.
    const timestamp = parsed.timestamp ?? today;
    const start = parsed.start ?? '';
    const end = parsed.end ?? '';

    const fillTimestamp = String(timestamp ?? today);

    const beforeTimestamp = dayjs.unix(Number(fillTimestamp)).subtract(1, 'day').startOf('day').unix().toString();
    const afterTimestamp = dayjs.unix(Number(fillTimestamp)).add(1, 'day').startOf('day').unix().toString();

    switch (condition) {
      case DateFilterCondition.DateStartsOn:
        return {
          data: fillTimestamp,
          isRange: false,
        };
      case DateFilterCondition.DateEndsOn:
        return {
          data: fillTimestamp,
          endTimestamp: fillTimestamp,
          isRange: true,
        };
      case DateFilterCondition.DateStartsBefore:
        return {
          data: beforeTimestamp,
          isRange: false,
        };
      case DateFilterCondition.DateEndsBefore:
        return {
          data: beforeTimestamp,
          endTimestamp: beforeTimestamp,
          isRange: true,
        };
      case DateFilterCondition.DateStartsAfter:
        return {
          data: afterTimestamp,
          isRange: false,
        };
      case DateFilterCondition.DateEndsAfter:
        return {
          data: afterTimestamp,
          endTimestamp: afterTimestamp,
          isRange: true,
        };
      case DateFilterCondition.DateStartsOnOrBefore:
        return {
          data: fillTimestamp,
          isRange: false,
        };
      case DateFilterCondition.DateEndsOnOrBefore:
        return {
          data: fillTimestamp,
          endTimestamp: fillTimestamp,
          isRange: true,
        };
      case DateFilterCondition.DateStartsOnOrAfter:
        return {
          data: afterTimestamp,
          isRange: false,
        };
      case DateFilterCondition.DateEndsOnOrAfter:
        return {
          data: afterTimestamp,
          endTimestamp: afterTimestamp,
          isRange: true,
        };
      case DateFilterCondition.DateStartsBetween:
        return {
          data: String(start || today),
          isRange: false,
        };
      case DateFilterCondition.DateEndsBetween:
        return {
          data: String(start || today),
          endTimestamp: String(end || today),
          isRange: true,
        };
      case DateFilterCondition.DateStartIsEmpty:
      case DateFilterCondition.DateEndIsEmpty:
        return {
          data: '',
          isRange: false,
        };
      case DateFilterCondition.DateStartIsNotEmpty:
      case DateFilterCondition.DateEndIsNotEmpty:
        return {
          data: today,
          endTimestamp: today,
          isRange: true,
        };
      default:
        return {
          data: today,
          isRange: false,
        };
    }
  } catch (e) {
    console.error('Error parsing date filter content:', e);
    return {
      data: today,
      isRange: false,
    };
  }
}

export function personFilterFillData(content: string, condition: number) {
  switch (condition) {
    case PersonFilterCondition.PersonContains:
      return content;
    case PersonFilterCondition.PersonDoesNotContain:
      return '';
    case PersonFilterCondition.PersonIsEmpty:
      return '';
    case PersonFilterCondition.PersonIsNotEmpty:
      return content;
    default:
      return '';
  }
}

export function filterFillData(filter: YDatabaseFilter, field: YDatabaseField) {
  const content = filter.get(YjsDatabaseKey.content);
  const condition = Number(filter.get(YjsDatabaseKey.condition));

  const fieldType = Number(field.get(YjsDatabaseKey.type));

  switch (fieldType) {
    case FieldType.URL:
    case FieldType.RichText:
    case FieldType.Relation:
      return textFilterFillData(content, condition);
    case FieldType.Number:
    case FieldType.Time:
      return numberFilterFillData(content, condition);
    case FieldType.Checkbox:
      return checkboxFilterFillData(condition);
    case FieldType.SingleSelect:
    case FieldType.MultiSelect:
      return selectOptionFilterFillData(withoutDeletedOptions(field, content), condition);
    case FieldType.Checklist:
      return checklistFilterFillData(content, condition);
    case FieldType.Person: {
      const data = personFilterFillData(content, condition);
      const people = parsePersonTypeOptions(field).is_single_select ? parseJsonStringArray(data) : null;

      // The desktop app keeps the first person where a property takes only one.
      return people && people.length > 1 ? JSON.stringify(people.slice(0, 1)) : data;
    }

    default:
      return null;
  }
}

export function getDefaultFilterCondition(
  fieldType: FieldType,
  field?: YDatabaseField
): { condition: number; content?: string } | undefined {
  switch (fieldType) {
    case FieldType.Verification:
      return {
        condition: VerificationFilterCondition.Is,
        content: serializeVerificationFilter({
          condition: VerificationFilterCondition.Is,
          status: VerificationFilterStatus.Verified,
          expiresAfterMicros: null,
          expiresBeforeMicros: null,
        }),
      };
    case FieldType.RichText:
    case FieldType.URL:
      return {
        condition: TextFilterCondition.TextContains,
        content: '',
      };
    case FieldType.Rollup: {
      const option = field && parseRollupTypeOption(field);
      const predicateType = option ? rollupResultType(option, resolvedRollupSourceType(field)) : FieldType.RichText;

      // Creating a filter uses the native editor defaults. Configuration resets
      // deliberately keep their blank Date and IsEmpty Media migration defaults.
      if (predicateType === FieldType.DateTime) return getDefaultFilterCondition(FieldType.DateTime);
      if (predicateType === FieldType.Media) return { condition: 1, content: '' }; // MediaIsNotEmpty
      return defaultRollupPredicate(predicateType);
    }

    case FieldType.Formula:
      return getDefaultFilterCondition(field ? formulaPredicateFieldType(field) : FieldType.RichText, field);

    case FieldType.Relation:
      return {
        condition: RelationFilterCondition.RelationContains,
        content: '',
      };
    case FieldType.Checkbox:
      return {
        condition: CheckboxFilterCondition.IsChecked,
      };
    case FieldType.Checklist:
      return {
        condition: ChecklistFilterCondition.IsIncomplete,
      };
    case FieldType.SingleSelect:
      return {
        condition: SelectOptionFilterCondition.OptionIs,
        content: '',
      };
    case FieldType.MultiSelect:
      return {
        condition: SelectOptionFilterCondition.OptionContains,
        content: '',
      };
    case FieldType.Number:
      return {
        condition: NumberFilterCondition.Equal,
        content: '',
      };
    case FieldType.Time:
      return {
        condition: NumberFilterCondition.Equal,
        content: '',
      };
    case FieldType.DateTime:
    case FieldType.CreatedTime:
    case FieldType.LastEditedTime:
      return {
        condition: DateFilterCondition.DateStartsOn,
        content: JSON.stringify({
          timestamp: dayjs().startOf('day').unix(),
        }),
      };
    case FieldType.Person:
    case FieldType.CreatedBy:
    case FieldType.LastEditedBy:
      return {
        condition: PersonFilterCondition.PersonContains,
        content: '',
      };
  }
}

/** Evaluate native rollup predicates against each related cell, before display deduplication. */
export function rollupFilterCheck(
  value: RollupCellValue | undefined,
  node: YDatabaseFilter,
  field: YDatabaseField,
  legacyText?: string
) {
  const filter = parseFilter(FieldType.Rollup, node);

  if (!isDataFilterEffective(node, field)) return true;
  const type = rollupPredicateType(filter, field);
  const mode = rollupListMode(filter);
  const content = filter.content ?? '';
  const condition = filter.condition;

  if (mode !== undefined) {
    // An unavailable target is not an empty relation. Wait for the cache to resolve it.
    if (!value?.filterCells || !value.targetField || value.targetFieldType !== filter.rollupMetadata?.target_field_type)
      return true;
    const matches = value.filterCells.map((cell) => {
      switch (type) {
        case FieldType.Number:
          return numberFilterCheck(String(cell.data ?? ''), content, condition);
        case FieldType.DateTime:
          return dateFilterCheck(cell.date ?? null, filter as DateFilter);
        case FieldType.SingleSelect:
        case FieldType.MultiSelect:
          return selectOptionFilterCheck(value.targetField!, cell.data, content, condition);
        case FieldType.Checkbox:
          return checkboxFilterCheck(cell.data, condition);
        case FieldType.Checklist:
          return checklistFilterCheck(cell.data, content, condition);
        case FieldType.Relation:
          return relationFilterCheck(
            Array.isArray(cell.data) ? cell.data : [],
            parseRelationFilterIds(content) ?? [],
            condition
          );
        case FieldType.Person:
        case FieldType.CreatedBy:
        case FieldType.LastEditedBy:
          return personFilterCheck(String(cell.data ?? '[]'), content || '[]', condition, type);
        case FieldType.Media:
          return mediaFilterCheck(cell.data, condition);
        default:
          return textFilterCheck(cell.text, content, condition);
      }
    });

    if (mode === RollupFilterMode.None) return !matches.some(Boolean);
    if (mode === RollupFilterMode.Every) return matches.length > 0 && matches.every(Boolean);
    return matches.some(Boolean);
  }

  if (type === FieldType.Number) {
    const data = value
      ? value.rawNumeric !== undefined && Number.isFinite(value.rawNumeric)
        ? String(value.rawNumeric)
        : value.value.trim()
      : legacyText?.trim() ?? '';
    const metadata = filter.rollupMetadata;
    const option = parseRollupTypeOption(field);

    // Old numeric list predicates have no mode. Currency/group separators and
    // rounded display values cannot be parsed reliably; use the actual source
    // numbers only when neither a raw aggregate nor a plain scalar is available.
    if (
      option &&
      option.show_as !== RollupDisplayMode.Calculated &&
      metadata?.rollup_filter_mode === undefined &&
      metadata?.rollup_show_as !== RollupDisplayMode.Calculated &&
      (metadata?.target_field_type === undefined || metadata.target_field_type === FieldType.Number) &&
      condition !== NumberFilterCondition.NumberIsEmpty &&
      condition !== NumberFilterCondition.NumberIsNotEmpty &&
      value?.rawNumeric === undefined &&
      data !== '' &&
      !Number.isFinite(Number(data)) &&
      value?.targetField &&
      value.targetFieldType === FieldType.Number &&
      value.filterCells
    ) {
      return value.filterCells.some((cell) => numberFilterCheck(String(cell.data ?? ''), content, condition));
    }

    return numberFilterCheck(data, content, condition);
  }

  if (type === FieldType.DateTime) {
    const option = parseRollupTypeOption(field);

    if (
      option?.show_as !== RollupDisplayMode.Calculated ||
      ![CalculationType.DateEarliest, CalculationType.DateLatest, CalculationType.DateRange].includes(
        option.calculation_type
      ) ||
      !value ||
      (!value.targetField && !value.rawDate)
    )
      return true;
    return dateFilterCheck(value.rawDate ?? null, filter as DateFilter);
  }

  if (type !== FieldType.RichText && type !== FieldType.URL) return true;
  return textFilterCheck(value?.value ?? legacyText ?? '', content, condition);
}
