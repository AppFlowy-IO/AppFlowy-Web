import * as Y from 'yjs';

import { CalculationType, FieldType } from '@/application/database-yjs/database.type';
import { getChecked } from '@/application/database-yjs/fields/checkbox/utils';
import { EnhancedBigStats } from '@/application/database-yjs/fields/number/EnhancedBigStats';

type CalculationInput = {
  fieldType: FieldType;
  calculationType: CalculationType;
  cellValues: Iterable<unknown>;
};

function countBy<T>(values: T[], iteratee: (value: T) => string | number): Record<string, number> {
  return values.reduce<Record<string, number>>((result, value) => {
    const key = String(iteratee(value));

    result[key] = (result[key] ?? 0) + 1;

    return result;
  }, {});
}

/**
 * What tells two values apart, as on Desktop: links by their rows, files by
 * their names and options without their order. An empty list is an empty value.
 */
function comparableValue(fieldType: FieldType, value: unknown): unknown {
  if (fieldType === FieldType.MultiSelect && typeof value === 'string') {
    return value.split(',').sort().join(',');
  }

  const list: unknown = value instanceof Y.Array ? value.toArray() : value;

  if (!Array.isArray(list)) return value;

  return list.length > 0 ? JSON.stringify(list.map((item) => item?.name ?? item)) : '';
}

export function calculateFieldValue({
  fieldType,
  calculationType,
  cellValues,
}: CalculationInput): string | number | null {
  const values = Array.from(cellValues);
  const comparableValues = values.map((value) => comparableValue(fieldType, value));

  const countEmptyResult = countBy(comparableValues, (data) => {
    if (fieldType === FieldType.Checkbox) {
      return getChecked(data as string | number | boolean) ? CalculationType.CountNonEmpty : CalculationType.CountEmpty;
    }

    if (fieldType === FieldType.Checklist && typeof data === 'string') {
      try {
        const { options, selected_option_ids } = JSON.parse(data);
        const percentage = selected_option_ids.length / options.length;

        if (percentage === 1) {
          return CalculationType.CountNonEmpty;
        }

        return CalculationType.CountEmpty;
      } catch (e) {
        // fall through to treat the value as non-empty/empty
      }
    }

    if (!data && data !== 0) {
      return CalculationType.CountEmpty;
    }

    return CalculationType.CountNonEmpty;
  });

  const itemMap = (data: unknown) => {
    if (typeof data === 'number') {
      return data.toString();
    }

    if (typeof data === 'string') {
      return EnhancedBigStats.parse(data);
    }

    return null;
  };

  const nums = values.map(itemMap).filter((item) => !!item) as string[];
  const stats = new EnhancedBigStats(nums);
  // A saved calculation can load before its rows. Null leaves the saved result intact.
  const hasNumbers = nums.length > 0;

  switch (calculationType) {
    case CalculationType.CountEmpty:
      return countEmptyResult[CalculationType.CountEmpty] ?? 0;
    case CalculationType.CountNonEmpty:
      return countEmptyResult[CalculationType.CountNonEmpty] ?? 0;
    case CalculationType.CountUnique:
      return new Set(comparableValues.filter((value) => value !== '' && value !== undefined && value !== null)).size;
    case CalculationType.PercentEmpty:
      return values.length ? (100 * (countEmptyResult[CalculationType.CountEmpty] ?? 0)) / values.length : 0;
    case CalculationType.PercentNotEmpty:
      return values.length ? (100 * (countEmptyResult[CalculationType.CountNonEmpty] ?? 0)) / values.length : 0;
    case CalculationType.Count:
      return values.length;
    case CalculationType.Sum:
      return stats.sum().toString();
    case CalculationType.Average:
      return hasNumbers ? stats.average().toString() : null;
    case CalculationType.Median:
      return hasNumbers ? stats.median().toString() : null;
    case CalculationType.Max:
      return hasNumbers ? stats.max().toString() : null;
    case CalculationType.Min:
      return hasNumbers ? stats.min().toString() : null;
    default:
      return null;
  }
}
