/**
 * The values of rollups and formulas, for the question which color a row has.
 *
 * Only clients compute these values. One that is still being computed is left out, and the row keeps its
 * color until it is there.
 */
import Big from 'big.js';

import { FormulaCell } from '@/application/database-yjs/cell.type';
import { CalculationType, FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import { formatFormulaValue } from '@/application/database-yjs/fields/formula';
import { parseRollupTypeOption } from '@/application/database-yjs/fields/rollup/parse';
import { predicateFieldTypeForResult } from '@/application/database-yjs/formula/filter';
import { isRollupValueReady, RollupCellValue, RollupFilterCell } from '@/application/database-yjs/rollup/cache';
import { rollupResultType } from '@/application/database-yjs/rollup/filter';
import type { ColorRequestRow, ComputedColorValue } from '@/application/services/js-services/http/conditional-color-api';
import { YDatabaseField } from '@/application/types';

import { collectedValueType, fieldTypeOf, isComputedType, storedRow } from './request-parts';

const FAILED: ComputedColorValue = { type: 'failed' };

function toNumber(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() === '' ? NaN : Number(value ?? NaN);

  return Number.isFinite(number) ? number : null;
}

/** Dates are shown without seconds. With them, a formula of `now()` would ask a new question every second. */
function toMinute(seconds: number | null | undefined): number | null {
  return typeof seconds === 'number' ? Math.floor(seconds / 60) * 60 : null;
}

/**
 * What a formula returned for a row. Undefined while something that it reads is still on its way, unless
 * that `isOverdue`: then the result counts that the page shows without it.
 */
export function formulaColorValue(cell: FormulaCell, isOverdue = false): ComputedColorValue | undefined {
  if (cell.isWaiting && !isOverdue) return undefined;
  if (cell.error || cell.hasNoValue) return FAILED;
  const { value, data: text } = cell;

  if (value?.type === 'list') {
    const items = value.items.map((item) => formatFormulaValue(item, { numberFormat: cell.numberFormat }));

    return { type: 'list', items };
  }

  // The type of the expression, because an empty result has none.
  switch (predicateFieldTypeForResult(cell.resultType)) {
    case FieldType.Number:
      return { type: 'number', number: toNumber(cell.rawNumeric), text };
    case FieldType.Checkbox:
      return { type: 'checkbox', checked: cell.rawBoolean === true };
    case FieldType.DateTime:
      return { type: 'date', start: toMinute(cell.rawDate?.start), end: toMinute(cell.rawDate?.end), text };
    default:
      return { type: 'text', text };
  }
}

/** The value of a formula in a related row, stored like a cell of the type that it returns. */
function computedCell(type: FieldType, { data, rawNumeric, text, date }: RollupFilterCell): Record<string, unknown> {
  switch (type) {
    case FieldType.Number:
      return { field_type: type, data: toNumber(rawNumeric) === null ? '' : new Big(rawNumeric!).toFixed() };
    case FieldType.Checkbox:
      return { field_type: type, data: data === true ? 'Yes' : 'No' };
    case FieldType.DateTime:
      return {
        field_type: type,
        data: String(toMinute(toNumber(date?.data)) ?? ''),
        ...(date?.isRange ? { end_timestamp: String(toMinute(toNumber(date.endTimestamp)) ?? ''), is_range: true } : {}),
      };
    default:
      return { field_type: type, data: text };
  }
}

/** `valueType` is the type of the values that the rollup has found, which it can take related pages to tell. */
function relatedRow(
  item: RollupFilterCell,
  target: YDatabaseField,
  targetId: string,
  valueType: FieldType | undefined
): ColorRequestRow | null {
  if (!item.rowId || !item.row) return null;
  if (!isComputedType(fieldTypeOf(target))) return storedRow(item.rowId, item.row, [[targetId, target]]);
  const type = collectedValueType(target) ?? valueType ?? FieldType.RichText;

  return { id: item.rowId, cells: { [targetId]: computedCell(type, item) } };
}

/** What a rollup shows in a row. Undefined while it is still being computed, unless that `isOverdue`. */
export function rollupColorValue(
  rollup: YDatabaseField,
  value: RollupCellValue,
  isOverdue = false
): ComputedColorValue | undefined {
  if (!isRollupValueReady(value)) return isOverdue ? FAILED : undefined;
  if (value.error || value.unavailable === 'source') return FAILED;
  const text = value.value;

  // Without a relation or a property to collect it shows nothing.
  if (value.unavailable) return { type: 'text', text };
  const option = parseRollupTypeOption(rollup);
  const showAs = option?.show_as ?? RollupDisplayMode.Calculated;
  const calculation = option?.calculation_type ?? CalculationType.Count;
  const { targetField, rawDate } = value;

  if (showAs !== RollupDisplayMode.Calculated) {
    // A rollup of another rollup is not computed here: the page shows it empty.
    if (!targetField || !option || fieldTypeOf(targetField) === FieldType.Rollup) return FAILED;
    const rows = (value.filterCells ?? []).flatMap(
      (item) => relatedRow(item, targetField, option.target_field_id, value.targetFieldType) ?? []
    );

    return { type: 'related', rows, text };
  }

  if (rollupResultType({ show_as: showAs, calculation_type: calculation }) === FieldType.DateTime) {
    const start = toMinute(toNumber(rawDate?.data));

    return { type: 'date', start, end: toMinute(toNumber(rawDate?.endTimestamp)), text };
  }

  return { type: 'number', number: toNumber(value.rawNumeric), text };
}
