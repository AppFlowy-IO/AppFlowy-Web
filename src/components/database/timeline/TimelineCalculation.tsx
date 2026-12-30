import { useCallback } from 'react';

import {
  FieldType,
  getCell,
  useFieldCellsByRowsSelector,
  useFieldSelector,
  useFormulaColumnEvaluator,
} from '@/application/database-yjs';
import { parseYDatabaseCellToCell } from '@/application/database-yjs/cell.parse';
import { useTimelineRowSource } from '@/application/database-yjs/hooks/TimelineRowValuesProvider';
import { useTimelineRowValuesSnapshot } from '@/application/database-yjs/hooks/useTimelineRowValues';
import { YDatabaseField, YDatabaseRow, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { GridCalculateRowCellWithValues } from '@/components/database/components/grid/grid-cell/GridCalculateRowCell';

export function TimelineCalculation({ fieldId }: { fieldId: string }) {
  const { field, clock } = useFieldSelector(fieldId);

  // Cloud values use the same reader and readiness rules as Grid, independently
  // of row-document hydration. Native values retain Timeline's complete source.
  if (Number(field?.get(YjsDatabaseKey.type)) === FieldType.Verification) {
    return <ExternalTimelineCalculation fieldId={fieldId} />;
  }

  return <NativeTimelineCalculation fieldId={fieldId} field={field} clock={clock} />;
}

function ExternalTimelineCalculation({ fieldId }: { fieldId: string }) {
  const { rowOrders } = useTimelineRowSource();
  const { cells } = useFieldCellsByRowsSelector(fieldId, rowOrders);

  return <GridCalculateRowCellWithValues fieldId={fieldId} cells={cells} ready={cells !== null} />;
}

/** Calculations use the same detached/live row source as the timeline bars. */
function NativeTimelineCalculation({
  fieldId,
  field,
  clock,
}: {
  fieldId: string;
  field: YDatabaseField | undefined;
  clock: number;
}) {
  const rowSource = useTimelineRowSource();
  // A formula column has no stored cell; calculate over its results.
  const evaluateFormula = useFormulaColumnEvaluator(fieldId, rowSource);
  const parse = useCallback(
    (rowId: string, doc: YDoc) => {
      // Type options can change without replacing the Y.Map field object.
      void clock;
      if (!field) return undefined;
      if (evaluateFormula) {
        const row = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow | undefined;

        return row ? evaluateFormula(rowId, row) : undefined;
      }

      const cell = getCell(rowId, fieldId, { [rowId]: doc });

      return cell ? parseYDatabaseCellToCell(cell, field).data : '';
    },
    [clock, field, fieldId, evaluateFormula]
  );
  const { values, complete } = useTimelineRowValuesSnapshot(parse);
  // The store omits undefined results. A populated source document can still
  // be waiting for linked rows, while an empty formula result counts as ''.
  const ready = complete && Boolean(field) && (!evaluateFormula || values.size === rowSource.rowIds?.length);

  return (
    <GridCalculateRowCellWithValues
      fieldId={fieldId}
      cells={values}
      ready={ready}
      isFormula={Boolean(evaluateFormula)}
    />
  );
}
