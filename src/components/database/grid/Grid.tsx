import { useEffect } from 'react';

import { useDatabaseContext, useDatabaseSearchQuery, useDatabaseViewId } from '@/application/database-yjs';
import { DatabaseSearchEmptyState } from '@/components/database/components/conditions/DatabaseSearchEmptyState';
import { GridRowMoveProvider } from '@/components/database/components/grid/controls/GridRowMoveProvider';
import { useRenderFields } from '@/components/database/components/grid/grid-column';
import GridVirtualizer from '@/components/database/components/grid/grid-table/GridVirtualizer';
import { useGridGrouping } from '@/components/database/grid/GridGroupingContext';
import { GridProvider } from '@/components/database/grid/GridProvider';
import type { GridOptions } from '@/components/database/grid/useGridContext';
import { VerificationGroupsUnavailable } from '@/components/page-verification/VerificationGroupsUnavailable';

export function Grid({ options }: { options?: GridOptions }) {
  const { onRendered } = useDatabaseContext();
  const { fields } = useRenderFields(options);
  const viewId = useDatabaseViewId();
  const grouping = useGridGrouping();
  const { rowOrders, hydrating } = grouping;

  // A settled search with no match replaces the header, rows, footer and new row (WP09 §1.2).
  const searchQuery = useDatabaseSearchQuery();
  const searchFoundNothing = searchQuery !== '' && !hydrating && rowOrders !== undefined && rowOrders.length === 0;

  useEffect(() => {
    if (fields && rowOrders !== undefined) {
      onRendered?.();
    }
  }, [fields, rowOrders, onRendered]);

  return (
    <GridProvider grouping={grouping} options={options}>
      <GridRowMoveProvider>
        <div
          data-testid='database-grid'
          // Rows the grid lists after filters and sorts, once every row was read;
          // large-database tests read it. While rows are read the grid shows the
          // matches found so far (data-loaded-row-count).
          data-row-count={hydrating ? undefined : rowOrders?.length}
          data-loaded-row-count={hydrating ? rowOrders?.length ?? 0 : undefined}
          data-hydrating={hydrating ? 'true' : undefined}
          className={`database-grid relative grid-table-${viewId} flex min-h-0 w-full flex-1 flex-col`}
        >
          {grouping.unavailable ? (
            <VerificationGroupsUnavailable />
          ) : searchFoundNothing ? (
            <DatabaseSearchEmptyState />
          ) : (
            // Memoized: a progress-only tick re-renders this component, not the rows.
            <GridVirtualizer columns={fields} />
          )}
        </div>
      </GridRowMoveProvider>
    </GridProvider>
  );
}

export default Grid;
