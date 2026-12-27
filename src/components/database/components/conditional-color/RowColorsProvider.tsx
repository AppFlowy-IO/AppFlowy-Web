import { memo, ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { formulaColorValue, rollupColorValue } from '@/application/database-yjs/conditional-color/computed-values';
import { RowColorStore, rowColorStore } from '@/application/database-yjs/conditional-color/row-color-store';
import { useDatabaseContext } from '@/application/database-yjs/context';
import {
  useFieldSelector,
  useFormulaCellValue,
  useRollupValue,
  useRowDataSelector,
} from '@/application/database-yjs/selector';

import { ColorRulesSheetHost } from './settings/ColorRulesSettings';
import { RowColorStoreContext } from './useRowColors';

/** After this long, the content of related pages counts as missing: nobody may read them, or they never had any. */
const LONGEST_WAIT_MS = 40_000;

/** Whether something has been pending for too long. */
function useIsOverdue(isPending: boolean): boolean {
  const [isOverdue, setIsOverdue] = useState(false);

  useEffect(() => {
    if (!isPending) return;
    const timer = setTimeout(() => setIsOverdue(true), LONGEST_WAIT_MS);

    return () => {
      clearTimeout(timer);
      setIsOverdue(false);
    };
  }, [isPending]);

  return isPending && isOverdue;
}

interface ComputedValueProps {
  store: RowColorStore;
  rowId: string;
  fieldId: string;
}

/**
 * Hands what a rollup or formula shows in a row to the store, also while the
 * view hides the property. Both are read here, because the property can become
 * the other type at any time. For any other type the hooks return nothing.
 */
const ComputedValue = memo(function ComputedValue({ store, rowId, fieldId }: ComputedValueProps) {
  const { field, clock } = useFieldSelector(fieldId);
  const { row } = useRowDataSelector(rowId);
  const cell = { row, field, rowId, fieldId, fieldClock: clock };
  const rollup = useRollupValue(cell)?.value;
  const formula = useFormulaCellValue(cell);
  const isOverdue = useIsOverdue(Boolean(rollup ? rollup.pending && !rollup.unavailable : formula?.isPending));

  useEffect(() => {
    if (!field) return;
    const value = rollup ? rollupColorValue(field, rollup, isOverdue) : formula && formulaColorValue(formula, isOverdue);

    store.setComputed(rowId, fieldId, value);
  }, [store, rowId, fieldId, field, clock, rollup, formula, isOverdue]);

  return null;
});

/** The rollups and formulas that colors depend on, for the rows on the screen. */
function ComputedValues({ store }: { store: RowColorStore }) {
  const { loadView, createRow, getViewIdFromDatabaseId } = useDatabaseContext();
  const rowIds = useSyncExternalStore(store.subscribeToShown, store.getShownRowIds, store.getShownRowIds);
  const fieldIds = useSyncExternalStore(store.subscribeToShown, store.getComputedFieldIds, store.getComputedFieldIds);

  useEffect(
    () => store.loadTypesWith({ loadView, createRow, getViewIdFromDatabaseId }),
    [store, loadView, createRow, getViewIdFromDatabaseId]
  );

  return (
    <>
      {rowIds.flatMap((rowId) =>
        fieldIds.map((fieldId) => (
          <ComputedValue fieldId={fieldId} key={`${rowId}:${fieldId}`} rowId={rowId} store={store} />
        ))
      )}
    </>
  );
}

/** Gives the rows below it the colors that they have in this view. */
export function RowColorsProvider({ children }: { children: ReactNode }) {
  const { databaseDoc, activeViewId, dataSource } = useDatabaseContext();
  const store = useMemo(() => rowColorStore(databaseDoc, activeViewId), [databaseDoc, activeViewId]);

  useEffect(() => store.start(), [store]);

  return (
    <RowColorStoreContext.Provider value={store}>
      <ColorRulesSheetHost>{children}</ColorRulesSheetHost>
      {/* An old version is shown without the values of other databases, which are of today. */}
      {dataSource?.type === 'history' ? null : <ComputedValues store={store} />}
    </RowColorStoreContext.Provider>
  );
}
