import { DatabaseViewLayout } from '@/application/types';
import { getDashboardWidgetTools } from '@/components/database/dashboard/widget-tools';
import { DOCUMENT_GRID_OPTIONS, type GridOptions } from '@/components/database/grid/useGridContext';

// A member owns the aggregate's settings. Only the source row's permissions
// determine whether it may be trashed. No aggregate has its own row orders.
export const meetingGridOptions = {
  ...DOCUMENT_GRID_OPTIONS,
  viewport: { ...DOCUMENT_GRID_OPTIONS.viewport, paddingStart: 28, groupPaddingStart: 0 },
  toolbar: {
    tools: getDashboardWidgetTools({
      layout: DatabaseViewLayout.Grid,
      context: 'standalone',
      editing: false,
      canEditConditions: true,
      canWrite: true,
    }),
    openAsPage: false,
  },
  rows: { menu: 'deleteOnly', openPagesIn: 'side_peek' },
} satisfies GridOptions;
