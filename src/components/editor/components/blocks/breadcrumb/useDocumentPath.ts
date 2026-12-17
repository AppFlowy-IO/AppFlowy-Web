import { useContext, useEffect, useMemo, useState } from 'react';

import { usePublishContext } from '@/application/publish/context';
import { getRowDocumentSourceFromView } from '@/application/row-document/lifecycle';
import { Role, UIVariant, View, ViewLayout } from '@/application/types';
import { getFirstChildView, isDatabaseContainer } from '@/application/view-utils';
import { BreadcrumbSource } from '@/components/_shared/breadcrumb/BreadcrumbSource';
import { findBreadcrumbPath } from '@/components/_shared/breadcrumb/findBreadcrumbPath';
import { notify } from '@/components/_shared/notify';
import { findView } from '@/components/_shared/outline/utils';
import { AppNavigationContext } from '@/components/app/contexts/AppNavigationContext';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { AuthInternalContext } from '@/components/app/contexts/AuthInternalContext';
import { useEditorContext } from '@/components/editor/EditorContext';

const isSpace = (view: View) => view.is_space || view.extra?.is_space;

export function useDocumentPath() {
  const {
    viewId,
    workspaceId,
    variant = UIVariant.App,
    loadViewMeta,
    mentionContext,
    navigateToView,
  } = useEditorContext();
  const navigation = useContext(AppNavigationContext);
  const folder = useContext(AppOutlineContext);
  const guest = useContext(AuthInternalContext)?.userWorkspaceInfo?.selectedWorkspace.role === Role.Guest;
  const published = usePublishContext();
  const publicPage = variant === UIVariant.Publish;
  const trail = publicPage ? published?.breadcrumbs : navigation?.breadcrumbs;
  const deleted = !publicPage && folder?.trashList?.find((view) => view.view_id === viewId);
  const { database_id, database_view_id, row_id } = mentionContext ?? {};
  const outline = publicPage ? undefined : folder?.outline;

  // A drawer can host an entirely different document from the route behind it.
  const local = useMemo(() => {
    if (deleted) return [deleted];
    const index = trail?.findIndex((view) => view.view_id === viewId) ?? -1;

    if (trail && index >= 0) return trail.slice(0, index + 1);
    if (publicPage) return [];
    const path = findBreadcrumbPath(outline ?? [], viewId);

    if (path) return path;
    if (!row_id || !database_id || !database_view_id) return [];

    // A row need not have a folder entry yet. Its primary cell owns the title.
    const row: View = {
      view_id: viewId,
      name: '',
      layout: ViewLayout.Document,
      icon: null,
      children: [],
      is_private: false,
      is_published: false,
      extra: { is_space: false, row_document: { source: { database_id, database_view_id, row_id } } },
    };

    return [...(findBreadcrumbPath(outline ?? [], database_view_id) ?? []), row];
  }, [deleted, trail, viewId, publicPage, outline, row_id, database_id, database_view_id]);

  const [resolved, setResolved] = useState<{
    local: View[];
    path: View[];
    workspaceId: string;
    loader: typeof loadViewMeta;
  }>();

  useEffect(() => {
    if (publicPage || deleted || !loadViewMeta) return;
    let cancelled = false;
    const path = [...local];
    const seen = new Set(path.map((view) => view.view_id));

    async function completePath() {
      let id = path.length ? BreadcrumbSource.fromView(path[0], UIVariant.App).parentViewId : viewId;

      while (id && id !== workspaceId && !seen.has(id)) {
        seen.add(id);
        const view = await loadViewMeta?.(id).catch(() => null);

        if (cancelled || !view || view.view_id !== id) break;
        path.unshift(view);
        id = BreadcrumbSource.fromView(view, UIVariant.App).parentViewId;
      }

      if (!cancelled) {
        setResolved(path.length > local.length ? { local, path, workspaceId, loader: loadViewMeta } : undefined);
      }
    }

    void completePath();
    return () => {
      cancelled = true;
    };
  }, [local, viewId, workspaceId, publicPage, deleted, loadViewMeta]);

  // Trash and access changes can replace the loader without changing the local trail.
  const path =
    resolved?.local === local && resolved.workspaceId === workspaceId && resolved.loader === loadViewMeta
      ? resolved.path
      : local;
  const views = useMemo(
    () =>
      path.filter((view) => view.view_id !== workspaceId && !view.extra?.is_hidden_space && !(guest && isSpace(view))),
    [path, guest, workspaceId]
  );

  // Flutter appends the row title after marking the active database view current.
  const leaf = views[views.length - 1];
  const rowViewId = (row_id && database_view_id) || getRowDocumentSourceFromView(leaf)?.database_view_id;
  const rowLabel = !deleted && leaf?.view_id === viewId && rowViewId ? leaf : undefined;
  const pages = useMemo(() => (rowLabel ? views.slice(0, -1) : views), [views, rowLabel]);

  // App navigation opens a container's first tab. Shallow trails can omit
  // children, so consult the outline before falling back to the open row's parent.
  const container = pages[pages.length - 2];
  const currentContainer = useMemo(() => {
    if (publicPage || !rowLabel || pages[pages.length - 1]?.view_id !== rowViewId || !isDatabaseContainer(container))
      return;
    const first = getFirstChildView(container) ?? getFirstChildView(findView(outline ?? [], container.view_id));

    if (!first || first.view_id === rowViewId) return container;
  }, [publicPage, rowLabel, pages, rowViewId, container, outline]);

  const navigate =
    navigateToView &&
    ((target: string) => {
      // A centered preview survives route changes. Reveal the underlying parent
      // without resetting its scroll position or duplicating history.
      if (!publicPage && navigation?.openPageModalViewId === viewId && navigation?.closePageModal) {
        navigation.closePageModal();
        if (navigation.viewId === target) return;
      }

      void navigateToView(target).catch((error: Error) => notify.error(error.message));
    });

  return {
    views: pages,
    deleted: !!deleted,
    rowLabel,
    currentId: rowLabel ? rowViewId : viewId,
    currentContainer,
    variant,
    navigate,
  };
}
