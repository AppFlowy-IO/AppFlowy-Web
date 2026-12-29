import { ReactNode, useState } from 'react';

import { databaseWithViews } from '@/application/database-yjs/__tests__/database-documents';
import { DatabaseContext } from '@/application/database-yjs/context';

/** The view of a widget. Its dashboard owns it, and it is deleted together with the widget. */
export const WIDGET_VIEW_ID = 'widget-view';

/** What surrounds a row in the widget of a dashboard, for a database with the tab `tabId`. */
export function DashboardWidgetContext({ tabId, children }: { tabId: string; children: ReactNode }) {
  const [databaseDoc] = useState(() =>
    databaseWithViews({ [WIDGET_VIEW_ID]: { dashboard_owner: 'dashboard' }, [tabId]: {} })
  );

  return (
    <DatabaseContext.Provider
      value={{
        databaseDoc,
        databasePageId: WIDGET_VIEW_ID,
        activeViewId: WIDGET_VIEW_ID,
        workspaceId: 'workspace',
        readOnly: false,
        rowMap: {},
      }}
    >
      {children}
    </DatabaseContext.Provider>
  );
}
