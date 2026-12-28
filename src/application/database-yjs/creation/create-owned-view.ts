import { discardRefusedCreation, isSourceOutOfReach } from '@/application/atomic-creation/refusal';
import { ERROR_CODE } from '@/application/constants';
import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { DatabaseViewLayout, LoadViewMeta, View, ViewLayout, YjsDatabaseKey } from '@/application/types';
import { isPermissionDeniedError } from '@/application/utils/error-utils';
import {
  getDatabaseIdFromExtra,
  isDatabaseContainer,
  isEmbeddedDatabaseViewWithoutChildren,
  isEmbeddedView,
  isReferencedDatabaseView,
  isSpaceView,
} from '@/application/view-utils';

import { createDefaultDatabaseView } from './create-default-view';
import { getDatabaseFromDoc, markDashboardOwnedView } from '../database-view-doc-ops';

import type { DatabaseViewDocDeps } from '../database-view-doc-ops';

export interface OwnedViewIntent {
  anchorViewId: string;
  sourceViewId?: string;
  databaseId: string;
  owner: string;
  layout: DatabaseViewLayout;
  /** A picker copy keeps the authoritative name of its source. Every copy keeps the icon. */
  name?: string;
  recoveryKey: string;
}

/** The page above `view`: none when the person cannot open it, as for a database shared without the page around it. */
async function loadParent(view: View, loadViewMeta: LoadViewMeta): Promise<View | null> {
  if (!view.parent_view_id) return null;
  try {
    return await loadViewMeta(view.parent_view_id, undefined, { authoritative: true });
  } catch (error) {
    if (isPermissionDeniedError(error)) return null;
    throw error;
  }
}

/** An older database has no container: its first view is its page, and the other views are below that page. */
function databasePageOf(view: View, parent: View | null, databaseId: string): View {
  const parentDatabaseId = getDatabaseIdFromExtra(parent);
  const isDatabasePage = parentDatabaseId ? parentDatabaseId === databaseId : isReferencedDatabaseView(view, parent);

  return parent && isDatabasePage ? parent : view;
}

/** A page that is deleted, or that this person cannot open, tells nothing about the place of a view. */
async function loadIfReachable(viewId: string | null | undefined, loadViewMeta: LoadViewMeta): Promise<View | null> {
  if (!viewId) return null;
  try {
    return await loadViewMeta(viewId);
  } catch (error) {
    if (error instanceof ViewMetadataError || isSourceOutOfReach(error) || isPermissionDeniedError(error)) return null;
    throw error;
  }
}

/** Linked in a document. Older apps did not mark such a view: it can also be the page of an older database. */
function isInDocument(view: View, parent: View | null): boolean {
  return isEmbeddedView(view) || (parent?.layout === ViewLayout.Document && !isSpaceView(parent));
}

/** The document that shows a linked dashboard. */
async function findDocumentOf(dashboardId: string, loadViewMeta: LoadViewMeta): Promise<View | null> {
  const dashboard = await loadIfReachable(dashboardId, loadViewMeta);

  if (!isEmbeddedView(dashboard)) return null;
  const parent = await loadIfReachable(dashboard?.parent_view_id, loadViewMeta);

  return isDatabaseContainer(parent) ? null : parent;
}

/** The page of the database, found through its views. The ones that are linked in documents are asked last. */
async function findDatabasePage(
  deps: DatabaseViewDocDeps,
  loadViewMeta: LoadViewMeta,
  databaseId: string,
  linked: View
): Promise<View | null> {
  const views = getDatabaseFromDoc(deps.databaseDoc)?.get(YjsDatabaseKey.views);
  const isLinked = (viewId: string) => Number(views?.get(viewId)?.get(YjsDatabaseKey.embedded) === true);
  const seenParentIds = new Set([linked.parent_view_id]);
  let olderPage: View | null = null;

  for (const viewId of Array.from(views?.keys() ?? []).sort((a, b) => isLinked(a) - isLinked(b))) {
    const view = viewId === linked.view_id ? null : await loadIfReachable(viewId, loadViewMeta);

    if (!view || seenParentIds.has(view.parent_view_id)) continue;
    seenParentIds.add(view.parent_view_id);
    const parent = await loadIfReachable(view.parent_view_id, loadViewMeta);

    if (isDatabaseContainer(parent) && getDatabaseIdFromExtra(parent) === databaseId) return parent;
    if (parent && !isInDocument(view, parent)) olderPage ??= databasePageOf(view, parent, databaseId);
  }

  return olderPage;
}

interface ViewPlace {
  parentViewId: string;
  embedded: boolean;
}

/**
 * A new view goes below the page of its database. Only a dashboard that is linked in a document has its views
 * there: the next one, and the copy of a view that is linked in a document as well. A document is deleted with all
 * views in it, so the views of a dashboard never go into another document.
 */
async function findPlace(
  deps: DatabaseViewDocDeps,
  loadViewMeta: LoadViewMeta,
  intent: OwnedViewIntent,
  current: View
): Promise<ViewPlace> {
  const inPage = (page: View) => ({
    parentViewId: page.view_id,
    embedded: isDatabaseContainer(page) && isEmbeddedView(page),
  });
  const above = isDatabaseContainer(current) && !isEmbeddedDatabaseViewWithoutChildren(current)
    ? current
    : await loadParent(current, loadViewMeta);

  if (isDatabaseContainer(above)) return inPage(above);
  const isLinked = isEmbeddedView(current);
  const nextToCurrent = { parentViewId: (above ?? current).view_id, embedded: true };

  // `isDocumentBlock` tells where the dashboard is. A picked view has a place of its own.
  if (current.view_id === intent.owner && (isLinked || deps.isDocumentBlock)) return nextToCurrent;
  const olderPage = databasePageOf(current, above, intent.databaseId);

  if (!isInDocument(current, above)) return inPage(olderPage);
  const document = isLinked && intent.sourceViewId ? await findDocumentOf(intent.owner, loadViewMeta) : null;

  if (document) return { parentViewId: document.view_id, embedded: true };
  const page = await findDatabasePage(deps, loadViewMeta, intent.databaseId, current);

  if (page) return inPage(page);
  // Nothing of the database but this view can be opened.
  return isLinked ? nextToCurrent : inPage(olderPage);
}

/** The existing journal owns creation and recovery; a failed reply never starts another legacy clone. */
export async function createOwnedDefaultDatabaseView(deps: DatabaseViewDocDeps, intent: OwnedViewIntent): Promise<string> {
  const { workspaceId, loadViewMeta } = deps;

  if (!workspaceId || !loadViewMeta) throw new Error('Dashboard view creation is not available');
  const assertCurrent = () => {
    if (deps.readOnly || deps.canWrite === false) throw new Error('Edit access is required to create a dashboard widget');
  };

  assertCurrent();
  const current = await loadViewMeta(intent.anchorViewId, undefined, { authoritative: true });

  if (!current || current.view_id !== intent.anchorViewId ||
    (current.extra?.database_id && current.extra.database_id !== intent.databaseId)) {
    throw Object.assign(new Error('The widget source is no longer in Folder'), { code: ERROR_CODE.RECORD_NOT_FOUND });
  }

  const place = await findPlace(deps, loadViewMeta, intent, current);

  assertCurrent();
  try {
    return await createDefaultDatabaseView({
      workspaceId, databaseDoc: deps.databaseDoc, databaseId: intent.databaseId,
      ...place, sourceViewId: intent.sourceViewId,
      layout: intent.layout, name: intent.name ?? current.name,
      icon: intent.sourceViewId === current.view_id ? current.icon : null,
      dashboardOwner: intent.owner, recoveryKey: intent.recoveryKey, assertCurrent,
      activate: async (_viewId, ownedResponsesId) => {
        if (ownedResponsesId) await markDashboardOwnedView(deps, ownedResponsesId, intent.owner);
      },
    });
  } catch (error) {
    await discardRefusedCreation(error);
    throw error;
  }
}
