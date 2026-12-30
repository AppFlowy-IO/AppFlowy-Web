import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  Row,
  useCalculationFieldType,
  useDatabaseContext,
  useDatabaseSearchQuery,
  useDatabaseView,
  useFieldCellsByRowsSelector,
  useReadOnly,
} from '@/application/database-yjs';
import { calculateFieldValue } from '@/application/database-yjs/calculation';
import { CalculationType, FieldType } from '@/application/database-yjs/database.type';
import { useCalculateFieldDispatch, useClearCalculate, useUpdateCalculate } from '@/application/database-yjs/dispatch';
import { useDatabaseVerification } from '@/application/page-verification/database';
import { VerificationViewSettings } from '@/application/page-verification/types';
import { YjsDatabaseKey } from '@/application/types';
import { ReactComponent as DropdownIcon } from '@/assets/icons/alt_arrow_down.svg';
import { CalculationCell, ICalculationCell } from '@/components/database/components/grid/grid-calculation-cell';
import CalcationMenu from '@/components/database/components/grid/grid-calculation-cell/CalcationMenu';
import { GridContext } from '@/components/database/grid/useGridContext';
import { cn } from '@/lib/utils';

const verificationCalculations: Partial<Record<CalculationType, VerificationViewSettings['calculation']>> = {
  [CalculationType.Count]: 'count',
  [CalculationType.CountEmpty]: 'count_empty',
  [CalculationType.CountNonEmpty]: 'count_non_empty',
  [CalculationType.CountUnique]: 'count_unique',
  [CalculationType.PercentEmpty]: 'percent_empty',
  [CalculationType.PercentNotEmpty]: 'percent_not_empty',
};

function verificationCalculationType(selected: VerificationViewSettings['calculation']): CalculationType | undefined {
  const entry = Object.entries(verificationCalculations).find(([, calculation]) => calculation === selected);

  return entry && Number(entry[0]);
}

export interface GridCalculateRowCellProps {
  fieldId: string;
  /** Rows to calculate over; defaults to the surrounding grid's rows. */
  rowOrders?: Row[];
}

export function GridCalculateRowCell({ fieldId, rowOrders: rowOrdersProp }: GridCalculateRowCellProps) {
  const gridRowOrders = useContext(GridContext)?.rowOrders;
  const rowOrders = rowOrdersProp ?? gridRowOrders;
  const { cells, isFormula } = useFieldCellsByRowsSelector(fieldId, rowOrders);

  return <GridCalculateRowCellWithValues fieldId={fieldId} cells={cells} ready={cells !== null} isFormula={isFormula} />;
}

export interface GridCalculateRowCellWithValuesProps {
  fieldId: string;
  cells: Map<string, unknown> | null;
  /** Partial snapshots must not overwrite the persisted aggregate. */
  ready: boolean;
  isFormula?: boolean;
}

/**
 * Shared calculation controls for callers that load complete row snapshots.
 *
 * Inside a dashboard widget the total is computed here from the widget's rows
 * (which the viewer's private filters and the global filters narrow) and never
 * written: the shared `calculation_value` stays the view's own (WP07 P0-5).
 * The same holds anywhere while a row search is active (WP09 §1.2): searched
 * rows never leak into the shared value. The calculation type is still shared
 * view configuration.
 */
export function GridCalculateRowCellWithValues({
  fieldId,
  cells,
  ready,
  isFormula,
}: GridCalculateRowCellWithValuesProps) {
  const { isDashboardWidget } = useDatabaseContext();
  const searching = useDatabaseSearchQuery() !== '';
  const localOnly = Boolean(isDashboardWidget) || searching;
  const fieldType = useCalculationFieldType(fieldId);
  const databaseView = useDatabaseView();
  const verification = useDatabaseVerification();
  const external = fieldType === FieldType.Verification;
  const [error, setError] = useState<string>();
  const [calculation, setCalculation] = useState<ICalculationCell>();
  const readOnly = useReadOnly();
  const calculate = useCalculateFieldDispatch(fieldId);
  const calculations = databaseView?.get(YjsDatabaseKey.calculations);

  const { t } = useTranslation();
  const handleObserver = useCallback(() => {
    if (!calculations) return;
    if (calculations.length === 0) {
      setCalculation(undefined);
      return;
    }

    const item = calculations.toArray().find((calculation) => calculation.get(YjsDatabaseKey.field_id) === fieldId);

    if (!item) {
      setCalculation(undefined);
      return;
    }

    setCalculation({
      id: item.get(YjsDatabaseKey.id),
      fieldId: item.get(YjsDatabaseKey.field_id),
      value: String(item.get(YjsDatabaseKey.calculation_value) ?? ''),
      type: Number(item.get(YjsDatabaseKey.type)) as CalculationType,
    });
  }, [calculations, fieldId]);

  useEffect(() => {
    const observerHandle = () => {
      handleObserver();
    };

    observerHandle();
    calculations?.observeDeep(handleObserver);

    return () => {
      calculations?.unobserveDeep(handleObserver);
    };
  }, [calculations, fieldId, handleObserver]);

  // Verification uses only its Cloud selection. Keep native calculations dormant
  // so converting back restores the original field's calculation.
  const calculationType = external ? verificationCalculationType(verification.settings.calculation) : calculation?.type;
  // A saved formula total can include linked rows this viewer cannot read.
  // Even editors should only see results from their own resolved rows.
  const showLocalValue = external || localOnly || isFormula;
  const computed = useMemo(() => {
    if (!showLocalValue || !ready || !cells || calculationType === undefined) return;
    const value = calculateFieldValue({ fieldType, calculationType, cellValues: cells.values() });

    return { type: calculationType, value };
  }, [calculationType, cells, fieldType, showLocalValue, ready]);

  useEffect(() => {
    if (external || localOnly || readOnly || !ready || !cells || calculationType === undefined) return;

    calculate(cells, computed);
  }, [cells, external, localOnly, readOnly, ready, calculate, calculationType, computed]);

  const shownCalculation = useMemo(() => {
    if (external) return computed && { id: fieldId, fieldId, type: computed.type, value: String(computed.value ?? '') };

    return calculation && showLocalValue ? { ...calculation, value: String(computed?.value ?? '') } : calculation;
  }, [calculation, external, fieldId, showLocalValue, computed]);

  const [isHovered, setHovered] = useState(false);

  const [open, setOpen] = useState(false);

  const updateCalculation = useUpdateCalculate(fieldId);
  const clearCalculation = useClearCalculate(fieldId);
  const saveCalculation = (calculation: VerificationViewSettings['calculation']) => {
    setError(undefined);
    void verification
      .updateSettings({ calculation })
      .catch((error: unknown) => setError(error instanceof Error ? error.message : 'Could not update calculation.'));
  };

  return (
    <>
      <div
        onMouseEnter={() => {
          if (readOnly) return;
          setHovered(true);
        }}
        onMouseLeave={() => {
          setHovered(false);
        }}
        onClick={() => {
          if (readOnly) return;
          setOpen(true);
        }}
        data-testid={`grid-calculate-cell-${fieldId}`}
        className={cn(
          !readOnly && 'hover:cursor-pointer hover:bg-fill-content-hover',
          'relative flex h-full w-full items-center justify-end'
        )}
      >
        {!shownCalculation && isHovered ? (
          <div className={'flex items-center gap-1.5 px-2 text-sm text-text-secondary'}>
            {t('grid.calculate')}
            <DropdownIcon className={'h-5 w-5'} />
          </div>
        ) : (
          <CalculationCell cell={shownCalculation} />
        )}
        {!readOnly && (
          <CalcationMenu
            fieldId={fieldId}
            open={open}
            onOpenChange={setOpen}
            calculation={shownCalculation}
            onClear={external ? () => saveCalculation(null) : clearCalculation}
            onChangeType={external ? (type) => saveCalculation(verificationCalculations[type]) : updateCalculation}
          />
        )}
      </div>
      {error && (
        <span role='alert' className='text-xs text-text-error'>
          {error}
        </span>
      )}
    </>
  );
}

export default GridCalculateRowCell;
