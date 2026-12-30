import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
  FieldType,
  parseFormulaTypeOption,
  parseNumberTypeOptions,
  useFieldSelector,
} from '@/application/database-yjs';
import { CalculationType } from '@/application/database-yjs/database.type';
import EnhancedBigStats from '@/application/database-yjs/fields/number/EnhancedBigStats';
import { NumberFormat } from '@/application/database-yjs/fields/number/number.type';
import { useCalculationFieldType } from '@/application/database-yjs/selector';
import { YjsDatabaseKey } from '@/application/types';
import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export interface ICalculationCell {
  value: string;
  fieldId: string;
  id: string;
  type: CalculationType;
}

export interface CalculationCellProps {
  cell?: ICalculationCell;
}

export function CalculationCell ({ cell }: CalculationCellProps) {
  const { t } = useTranslation();

  const fieldId = cell?.fieldId || '';

  const { field, clock } = useFieldSelector(fieldId);

  const fieldType = Number(field?.get(YjsDatabaseKey.type)) as FieldType;
  // Labels follow the type the column calculates as (a boolean formula counts checked/unchecked).
  const calculationFieldType = useCalculationFieldType(fieldId);

  const format = useMemo(
    () => {
      if (!field) return undefined;
      if (fieldType === FieldType.Number) return parseNumberTypeOptions(field).format;
      // Number-typed formulas carry their own number format.
      if (fieldType === FieldType.Formula) return parseFormulaTypeOption(field).format;
      return undefined;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [field, fieldType, clock],
  );
  const prefix = useMemo(() => {
    if (!cell) return '';

    switch (cell.type) {
      case CalculationType.Average:
        return t('grid.calculationTypeLabel.average');
      case CalculationType.Max:
        return t('grid.calculationTypeLabel.max');
      case CalculationType.Count:
        return t('grid.calculationTypeLabel.count');
      case CalculationType.Min:
        return t('grid.calculationTypeLabel.min');
      case CalculationType.Sum:
        return t('grid.calculationTypeLabel.sum');
      case CalculationType.CountEmpty: {
        if (calculationFieldType === FieldType.Checkbox) {
          return t('grid.calculationTypeLabel.countUncheckedShort');
        }

        if (fieldType === FieldType.Checklist) {
          return t('grid.calculationTypeLabel.countUncompletedShort');
        }

        return t('grid.calculationTypeLabel.countEmptyShort');
      }

      case CalculationType.CountNonEmpty: {
        if (calculationFieldType === FieldType.Checkbox) {
          return t('grid.calculationTypeLabel.countCheckedShort');
        }

        if (fieldType === FieldType.Checklist) {
          return t('grid.calculationTypeLabel.countCompletedShort');
        }

        return t('grid.calculationTypeLabel.countNonEmptyShort');
      }

      case CalculationType.CountUnique:
        return t('grid.calculationTypeLabel.countUnique');
      case CalculationType.PercentEmpty:
        return t('grid.calculationTypeLabel.percentEmpty');
      case CalculationType.PercentNotEmpty:
        return t('grid.calculationTypeLabel.percentNotEmpty');
      case CalculationType.Median:
        return t('grid.calculationTypeLabel.median');
      default:
        return '';
    }
  }, [cell, fieldType, calculationFieldType, t]);

  const isCount = useMemo(() => {
    if (!cell) return false;

    return (
      cell.type === CalculationType.Count ||
      cell.type === CalculationType.CountEmpty ||
      cell.type === CalculationType.CountUnique ||
      cell.type === CalculationType.CountNonEmpty
    );
  }, [cell]);
  const isPercent = cell?.type === CalculationType.PercentEmpty || cell?.type === CalculationType.PercentNotEmpty;

  const num = useMemo(() => {
    if (!prefix || !cell?.value) return '';
    // The value is in points (66.67), but the percent format expects a fraction.
    if (isPercent) return EnhancedBigStats.formatCalculation(String(Number(cell.value) / 100), NumberFormat.Percent);

    return EnhancedBigStats.formatCalculation(cell.value, isCount ? undefined : format);
  }, [cell?.value, format, prefix, isCount, isPercent]);

  return (
    <Tooltip delayDuration={1500}>
      <TooltipTrigger asChild>
        <div className={'h-full text-sm w-full overflow-hidden items-center px-2 text-right flex gap-[10px] uppercase leading-[36px] text-text-secondary'}>
          {/* These names can be wider than a column, and the number must stay readable. */}
          <span className={cn('flex-1 text-xs', (isCount || isPercent) && 'truncate')}>{prefix}</span>
          <span className={'font-medium text-text-primary truncate'}>{num}</span>
        </div>
      </TooltipTrigger>
      <TooltipContent>
        {prefix}
        <TooltipShortcut>{num}</TooltipShortcut>
      </TooltipContent>
    </Tooltip>
  );
}

export default CalculationCell;
