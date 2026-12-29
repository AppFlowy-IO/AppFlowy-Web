import { createLinkedDefaultDatabaseView } from '@/application/database-yjs/creation/create-linked-default-view';
import { createLinkedDatabaseViewForLayout } from '@/application/database-yjs/linked-view-creation';
import { YjsEditor } from '@/application/slate-yjs';
import { DatabaseNodeData, DatabaseViewLayout, LinkedDatabaseSource, ViewLayout } from '@/application/types';
import { getLinkedSources } from '@/components/editor/components/blocks/database/utils/databaseBlockUtils';
import type { EditorContextState } from '@/components/editor/EditorContext';
import { captureExistingDatabaseBlock } from '@/components/editor/utils/block-creation-target';
import { getErrorDiagnostic } from '@/utils/errors';
import { Log } from '@/utils/log';

import { assertLinkedDatabaseBlockDuplicateIsSafe } from './databaseDuplicateUtils';

const DATABASE_VIEW_LAYOUTS: Partial<Record<ViewLayout, DatabaseViewLayout>> = {
  [ViewLayout.Grid]: DatabaseViewLayout.Grid,
  [ViewLayout.Board]: DatabaseViewLayout.Board,
  [ViewLayout.Calendar]: DatabaseViewLayout.Calendar,
  [ViewLayout.Chart]: DatabaseViewLayout.Chart,
  [ViewLayout.List]: DatabaseViewLayout.List,
  [ViewLayout.Gallery]: DatabaseViewLayout.Gallery,
  [ViewLayout.Feed]: DatabaseViewLayout.Feed,
  [ViewLayout.Form]: DatabaseViewLayout.Form,
  [ViewLayout.Timeline]: DatabaseViewLayout.Timeline,
};

/** The document that receives the copies, and the checks that it is still the one being edited. */
export interface LinkedViewCopyTarget {
  editor: YjsEditor;
  context: EditorContextState;
  /** The document that holds the block. It becomes the parent of the copies. */
  parentId: string;
  /** Throws once the duplicated block is gone or no longer editable. */
  assertBlock: () => void;
  /** Like `assertBlock`, and throws once the editor shows another document. */
  assertCurrent: () => void;
  /** Looked up when a copy is ready: the sidebar can change while it is being made. */
  getEnsureViewVisible: () => ((viewId: string) => Promise<string[]>) | undefined;
}

export interface LinkedViewSource {
  viewId: string;
  databaseId: string;
  layout: ViewLayout;
  name?: string;
}

/** Create a view of the same database for a duplicated block. Returns the ID of the new view. */
export async function duplicateLinkedView(target: LinkedViewCopyTarget, source: LinkedViewSource): Promise<string> {
  const { editor, parentId } = target;
  const {
    workspaceId,
    createDatabaseView,
    loadView,
    loadViewMeta,
    updatePage,
    deletePage,
    bindViewSync,
    scheduleDeferredCleanup,
  } = target.context;
  const payload = { parent_view_id: parentId, database_id: source.databaseId, name: source.name, embedded: true };

  if (source.layout === ViewLayout.Dashboard) {
    if (!createDatabaseView) throw new Error('Dashboard duplication is unavailable');
    // The copy retains the same records with independent settings for every widget.
    const { response } = await createLinkedDatabaseViewForLayout(source.layout, {
      workspaceId,
      requestViewId: parentId,
      sourceViewId: source.viewId,
      duplicate: true,
      payload,
      createDatabaseView,
      loadView,
      loadViewMeta,
      updatePage,
      deletePage,
      bindViewSync,
      scheduleDeferredCleanup,
    });

    target.assertBlock();
    return response.view_id;
  }

  if (!workspaceId || editor.firstBody) throw new Error('Linked Database creation is unavailable');
  const layout = DATABASE_VIEW_LAYOUTS[source.layout];

  if (layout === undefined) throw new Error('Unsupported Database view layout');
  const response = await createLinkedDefaultDatabaseView({
    workspaceId,
    requestViewId: parentId,
    sourceViewId: source.viewId,
    layout,
    payload,
    loadView,
    bindViewSync,
    scheduleDeferredCleanup,
    assertCurrent: target.assertCurrent,
    findExistingActivation: (id) => captureExistingDatabaseBlock(editor, parentId, source.databaseId, id),
    activate: async (id) => {
      const ensureViewVisible = target.getEnsureViewVisible();

      if (!ensureViewVisible) throw new Error('The sidebar creation owner is unavailable');
      target.assertCurrent();
      const ancestors = await ensureViewVisible(id);

      target.assertCurrent();
      if (ancestors.length === 0) throw new Error('Created view is absent from the sidebar');
    },
  });

  return response.view_id;
}

/**
 * Give a duplicated block its own views of the databases that are linked to the source block. A
 * view without a copy is left out and reported, for example when its database cannot be read.
 */
export async function duplicateLinkedSources(
  target: LinkedViewCopyTarget,
  data: DatabaseNodeData,
  onMissing: () => void
): Promise<Pick<DatabaseNodeData, 'linked_sources'>> {
  const duplicate = async (databaseId: string, viewId: string) => {
    try {
      const view = (await target.context.loadViewMeta?.(viewId)) ?? null;

      target.assertCurrent();
      assertLinkedDatabaseBlockDuplicateIsSafe([view]);
      if (!view) return [];
      return [await duplicateLinkedView(target, { viewId, databaseId, layout: view.layout, name: view.name })];
    } catch (error) {
      Log.warn('[DatabaseBlock] Failed to copy a linked database view', { viewId, error: getErrorDiagnostic(error) });
      onMissing();
      return [];
    }
  };

  const copies = await Promise.all(
    getLinkedSources(data).map(
      async ({ database_id, view_ids }): Promise<LinkedDatabaseSource> => ({
        database_id,
        view_ids: (await Promise.all(view_ids.map((viewId) => duplicate(database_id, viewId)))).flat(),
      })
    )
  );

  target.assertCurrent();
  const linkedSources = copies.filter((source) => source.view_ids.length > 0);

  return linkedSources.length > 0 ? { linked_sources: linkedSources } : {};
}
