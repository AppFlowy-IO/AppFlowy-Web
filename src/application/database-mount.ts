import type { LoadViewMeta } from '@/application/types';
import { isDatabaseContainer } from '@/application/view-utils';

// Saved destinations can point directly at a tab. Its owning database can be
// locked independently, even when the tab isn't in the current outline.
export async function loadDatabaseMount(
  workspaceId: string,
  viewId: string,
  loadViewMeta: LoadViewMeta,
  includeChildren = false
) {
  const tab = await loadViewMeta(viewId, undefined, { authoritative: true, metadataOnly: !includeChildren });

  if (!tab || tab.view_id !== viewId || tab.deleted_at || (tab.workspace_id && tab.workspace_id !== workspaceId)) return;
  const parentId = tab.parent_view_id;
  let display = tab;

  if (parentId && parentId !== workspaceId && !isDatabaseContainer(tab)) {
    const parent = await loadViewMeta(parentId, undefined, { metadataOnly: true, authoritative: true });

    if (isDatabaseContainer(parent)) {
      if (parent.view_id !== parentId || parent.deleted_at || (parent.workspace_id && parent.workspace_id !== workspaceId))
        return;
      display = parent;
    }
  }

  return { tab, display, locked: !!(tab.is_locked || display.is_locked) };
}
