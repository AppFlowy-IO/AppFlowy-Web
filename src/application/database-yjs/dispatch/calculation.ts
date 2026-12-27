/**
 * Calculation dispatch hooks
 *
 * Handles field calculation operations:
 * - useCalculateFieldDispatch: Calculate field value
 * - useUpdateCalculate: Update calculation type
 * - useClearCalculate: Clear calculation
 */

import { nanoid } from 'nanoid';
import { useCallback } from 'react';
import * as Y from 'yjs';

import { calculateFieldValue } from '@/application/database-yjs/calculation';
import { useDatabaseContext, useDatabaseView, useSharedRoot } from '@/application/database-yjs/context';
import { CalculationType } from '@/application/database-yjs/database.type';
import { executeDatabaseOperations as executeOperations } from '@/application/database-yjs/history';
import { useCalculationFieldType } from '@/application/database-yjs/selector';
import { YDatabaseCalculation, YDatabaseCalculations, YjsDatabaseKey } from '@/application/types';

/**
 * Persists a footer total into the shared `calculation_value`. Never inside a
 * dashboard widget (WP07 P0-5): a widget's rows are narrowed by the viewer's
 * private filters and the global filters, so its total is computed locally
 * (`GridCalculateRowCell`) and the shared value stays the view's own.
 */
export function useCalculateFieldDispatch(fieldId: string) {
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();
  const fieldType = useCalculationFieldType(fieldId);
  const { isDashboardWidget } = useDatabaseContext();

  return useCallback(
    (cells: Map<string, unknown>, computed?: { type: CalculationType; value: string | number | null }) => {
      if (isDashboardWidget) return;
      const calculations = view?.get(YjsDatabaseKey.calculations);
      const index = (calculations?.toArray() || []).findIndex((calculation) => {
        return calculation.get(YjsDatabaseKey.field_id) === fieldId;
      });

      if (index === -1 || !calculations) {
        return;
      }

      const item = calculations.get(index);
      const type = Number(item.get(YjsDatabaseKey.type)) as CalculationType;
      const oldValue = item.get(YjsDatabaseKey.calculation_value) as string | number;

      // Formula footers already computed the viewer's result for display.
      // Reuse it only if the shared calculation type has not changed.
      const newValue =
        computed?.type === type
          ? computed.value
          : calculateFieldValue({ fieldType, calculationType: type, cellValues: cells.values() });

      if (newValue !== null && newValue !== oldValue) {
        executeOperations(
          sharedRoot,
          [
            () => {
              item.set(YjsDatabaseKey.calculation_value, newValue);
            },
          ],
          'calculateFieldDispatch',
          { type: 'database.calculate-field-value', policy: 'skip' }
        );
      }
    },
    [view, fieldId, fieldType, sharedRoot, isDashboardWidget]
  );
}

export function useUpdateCalculate(fieldId: string) {
  const sharedRoot = useSharedRoot();
  const view = useDatabaseView();

  return useCallback(
    (type: CalculationType) => {
      if (!view) return;
      executeOperations(
        sharedRoot,
        [
          () => {
            let calculations = view?.get(YjsDatabaseKey.calculations);

            if (!calculations) {
              calculations = new Y.Array() as YDatabaseCalculations;
              view.set(YjsDatabaseKey.calculations, calculations);
            }

            let item = calculations.toArray().find((calculation) => {
              return calculation.get(YjsDatabaseKey.field_id) === fieldId;
            });

            if (!item) {
              item = new Y.Map() as YDatabaseCalculation;
              item.set(YjsDatabaseKey.id, nanoid(6));
              item.set(YjsDatabaseKey.field_id, fieldId);
              calculations.push([item]);
            }

            item.set(YjsDatabaseKey.type, type);
          },
        ],
        'updateCalculate'
      );
    },
    [fieldId, sharedRoot, view]
  );
}

export function useClearCalculate(fieldId: string) {
  const sharedRoot = useSharedRoot();
  const view = useDatabaseView();

  return useCallback(() => {
    executeOperations(
      sharedRoot,
      [
        () => {
          const calculations = view?.get(YjsDatabaseKey.calculations);

          if (!calculations) {
            throw new Error(`Calculations not found`);
          }

          const index = calculations.toArray().findIndex((calculation) => {
            return calculation.get(YjsDatabaseKey.field_id) === fieldId;
          });

          if (index !== -1) {
            calculations.delete(index);
          }
        },
      ],
      'clearCalculate'
    );
  }, [fieldId, sharedRoot, view]);
}
