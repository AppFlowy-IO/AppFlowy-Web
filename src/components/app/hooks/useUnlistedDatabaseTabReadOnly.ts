import { useEffect, useMemo, useState } from 'react';

import { LoadViewMeta, View } from '@/application/types';
import { isDatabaseContainer, isDatabaseLayout } from '@/application/view-utils';
import { findView } from '@/components/_shared/outline/utils';

interface TabIdentity {
  workspaceId: string;
  databaseId: string;
  viewId: string;
}

function isMountedTab(view: View | null | undefined, { workspaceId, databaseId, viewId }: TabIdentity): boolean {
  const mappedId = view?.extra?.database_id;

  if (!view || typeof mappedId !== 'string' || view.deleted_at) return false;
  return view.view_id.toLowerCase() === viewId.toLowerCase() &&
    (!view.workspace_id || view.workspace_id.toLowerCase() === workspaceId.toLowerCase()) &&
    mappedId.toLowerCase() === databaseId.toLowerCase() &&
    isDatabaseLayout(view.layout) && !isDatabaseContainer(view);
}

interface TabMountOptions {
  workspaceId: string;
  databaseId?: string;
  viewId?: string;
  outline?: View[] | null;
  loadViewMeta?: LoadViewMeta;
}

/** Resolves the Folder mount of a tab selected from database content, including tabs omitted from a shallow outline. */
export function useUnlistedDatabaseTabReadOnly({
  workspaceId, databaseId, viewId, outline, loadViewMeta,
}: TabMountOptions): boolean {
  const folderView = useMemo(() => (viewId && outline ? findView(outline, viewId) : null), [outline, viewId]);
  const source = useMemo(() => {
    if (!viewId || !databaseId || !workspaceId) return;
    const tab = { workspaceId, databaseId, viewId };

    return { ...tab, loadViewMeta, mountedInOutline: isMountedTab(folderView, tab) };
  }, [databaseId, folderView, loadViewMeta, viewId, workspaceId]);
  const [confirmed, setConfirmed] = useState<typeof source>();

  useEffect(() => {
    if (!source?.loadViewMeta || source.mountedInOutline) return;
    let current = true;

    void source.loadViewMeta(source.viewId, undefined, { metadataOnly: true, authoritative: true })
      .catch(() => null)
      .then((view) => {
        if (current && isMountedTab(view, source)) setConfirmed(source);
      });
    return () => {
      current = false;
    };
  }, [source]);

  // A result from another tab or workspace must never unlock the current render.
  return !!viewId && !(source && (source.mountedInOutline || confirmed === source));
}
