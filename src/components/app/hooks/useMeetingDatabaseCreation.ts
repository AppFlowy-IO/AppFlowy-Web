import { useCallback } from 'react';

import type { MeetingDestination } from '@/application/integrations/meeting-settings';
import { AccessLevel, type View, ViewLayout } from '@/application/types';
import { isDashboardOwnedView, isDatabaseContainer, isSpaceView } from '@/application/view-utils';
import { useAppOperations } from '@/components/app/app.hooks';

import { useMeetingsAccess } from './useMeetingsAccess';
import { useServerInfoState } from './useServerInfo';

type Database = Extract<MeetingDestination, { kind: 'database' }>;

// A dropdown can unmount immediately after selection. Reopening it must not
// dispatch a second creation while the first command is being published.
const pending = new Set<string>();

export function useMeetingDatabaseCreation() {
  const { available, userId, workspaceId } = useMeetingsAccess();
  const { info } = useServerInfoState();
  const { addPage } = useAppOperations();
  const enabled =
    available &&
    !!addPage &&
    info?.supports_meeting_grid === true &&
    info.enable_atomic_creation === true &&
    info.enable_atomic_creation_defaults === true;

  const canCreateIn = useCallback(
    (view: View) =>
      enabled &&
      !!view.view_id &&
      (!view.workspace_id || view.workspace_id === workspaceId) &&
      !view.is_locked &&
      !isDatabaseContainer(view) &&
      !isDashboardOwnedView(view) &&
      !view.extra?.linked_dashboard_source &&
      !view.extra?.database_row_template &&
      !view.extra?.row_document &&
      (view.access_level === undefined || view.access_level >= AccessLevel.ReadAndWrite) &&
      (isSpaceView(view) || view.layout === ViewLayout.Document),
    [enabled, workspaceId]
  );

  const create = useCallback(
    async (parent: View, title: string): Promise<Database | undefined> => {
      const name = title.trim();

      if (!addPage || !canCreateIn(parent) || !name) return;
      const key = JSON.stringify([workspaceId, userId, parent.view_id, name]);

      if (pending.has(key)) return;
      pending.add(key);
      try {
        // The page creation journal owns publication, hydration and linking.
        // It returns the concrete tab ID for this recipe, never the wrapper.
        const page = await addPage(parent.view_id, { name, layout: ViewLayout.Grid, database_kind: 'meeting' });

        if (!page.database_id || !page.view_id) throw new Error('Missing meeting database identity');
        return { kind: 'database', id: page.view_id, databaseId: page.database_id, name };
      } finally {
        pending.delete(key);
      }
    },
    [addPage, canCreateIn, userId, workspaceId]
  );

  return { enabled, canCreateIn, create, userId, workspaceId };
}
