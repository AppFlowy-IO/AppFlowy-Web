import { useCallback, useContext, useRef } from 'react';

import { useDatabaseContextOptional } from '@/application/database-yjs/context';
import { readDashboardOwner } from '@/application/database-yjs/dashboard-owned-views';
import { getDatabaseFromDoc } from '@/application/database-yjs/database-view-doc-ops';
import { databaseCatalogViewToView, getCachedWorkspaceDatabaseCatalog } from '@/application/services/domains/view';
import { WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import {
  DatabaseViewLayout,
  UIVariant,
  View,
  YDatabase,
  YDatabaseViews,
  YDoc,
  YjsDatabaseKey,
} from '@/application/types';
import { getDatabaseIdFromExtra, isDatabaseContainer, isEmbeddedView } from '@/application/view-utils';
import { findView } from '@/components/_shared/outline/utils';
import { AppOutlineReaderContext } from '@/components/app/contexts/AppOutlineContext';

/** What is already loaded about a database and the pages around it. */
export interface LastingViewSources {
  database: YDatabase | undefined;
  outline: View[] | undefined;
  /** Read only for a view of a widget. */
  readCatalog: () => WorkspaceDatabaseWithViews[] | undefined;
}

interface Candidate {
  viewId: string;
  /** A tab on the page of the database, not a view that is linked in a document. */
  isTab: boolean;
  /** The page as the outline or the catalog knows it. */
  page?: View;
}

/** The tabs in the order of the page of the database. */
function outlineCandidates(outline: View[], databaseId: string): Candidate[] {
  return outline.flatMap((view) => {
    const children = view.children ?? [];
    const isPageOfDatabase = isDatabaseContainer(view) && getDatabaseIdFromExtra(view) === databaseId;
    const tabs = isPageOfDatabase
      ? children.map((page) => ({ viewId: page.view_id, isTab: !isEmbeddedView(page), page }))
      : [];

    return [...tabs, ...outlineCandidates(children, databaseId)];
  });
}

/** Every view of the database that the user can open, or `undefined` if the catalog has no answer. */
function catalogCandidates(
  catalog: WorkspaceDatabaseWithViews[] | undefined,
  databaseId: string
): Candidate[] | undefined {
  const views = catalog?.find((database) => database.database_id === databaseId)?.views;
  const pageIds = new Set(views?.filter((view) => view.is_container).map((view) => view.view_id));

  return views?.map((view) => ({
    viewId: view.view_id,
    isTab: !view.embedded && pageIds.has(view.parent_view_id ?? ''),
    page: databaseCatalogViewToView(databaseId, view),
  }));
}

/** The oldest view first. The document also holds views that are in the trash or that the user cannot open. */
function documentCandidates(views: YDatabaseViews): Candidate[] {
  const age = (viewId: string) => Number(views.get(viewId)?.get(YjsDatabaseKey.created_at)) || Number.MAX_SAFE_INTEGER;
  const isLinked = (viewId: string) => Number(views.get(viewId)?.get(YjsDatabaseKey.embedded) === true);

  return Array.from(views.keys())
    .sort((left, right) => isLinked(left) - isLinked(right) || age(left) - age(right))
    .map((viewId) => ({ viewId, isTab: false }));
}

/**
 * The view to name in everything that is stored or sent for later: row pages, notifications and
 * links. The view of a dashboard widget is deleted together with the widget, so the first tab of
 * its database takes its place, or another view of the database if there is no tab. Any other
 * view stays as it is.
 */
export function getLastingViewId(viewId: string, { database, outline, readCatalog }: LastingViewSources): string {
  const views = database?.get(YjsDatabaseKey.views);
  const page = outline ? findView(outline, viewId) : null;

  if (!database || !views || !readDashboardOwner(page, views.get(viewId))) return viewId;

  const databaseId = database.get(YjsDatabaseKey.id);
  const candidates = [
    ...outlineCandidates(outline ?? [], databaseId),
    ...(catalogCandidates(readCatalog(), databaseId) ?? documentCandidates(views)),
  ];
  let lastingViewId = viewId;
  let lowestRank = Number.POSITIVE_INFINITY;

  for (const candidate of candidates) {
    const view = views.get(candidate.viewId);

    if (!view || view.get(YjsDatabaseKey.is_inline) || readDashboardOwner(candidate.page, view)) continue;
    // A dashboard has no rows of its own, so another tab goes first.
    const isDashboard = Number(view.get(YjsDatabaseKey.layout)) === DatabaseViewLayout.Dashboard;
    const rank = (candidate.isTab ? 0 : 2) + (isDashboard ? 1 : 0);

    if (rank >= lowestRank) continue;
    lastingViewId = candidate.viewId;
    lowestRank = rank;
  }

  return lastingViewId;
}

/**
 * `getLastingViewId` for the database around the caller, or for `databaseDoc`. The function is
 * stable, reads what is loaded at the time of the call and sends no request.
 */
export function useLastingViewId(databaseDoc?: YDoc): (viewId: string) => string {
  const context = useDatabaseContextOptional();
  const readOutline = useContext(AppOutlineReaderContext);
  const latest = useRef({ context, databaseDoc, readOutline });

  latest.current = { context, databaseDoc, readOutline };

  return useCallback((viewId: string) => {
    const current = latest.current;

    // A published page can lack the other views of its database, and stores nothing.
    if (!current.context || current.context.variant === UIVariant.Publish) return viewId;
    const { workspaceId, databaseDoc: contextDoc } = current.context;

    return getLastingViewId(viewId, {
      database: getDatabaseFromDoc(current.databaseDoc ?? contextDoc),
      outline: current.readOutline?.(),
      readCatalog: () => getCachedWorkspaceDatabaseCatalog(workspaceId),
    });
  }, []);
}
