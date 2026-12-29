import { useEffect, useRef, useState } from 'react';

import { APP_EVENTS } from '@/application/constants';
import { getRowKey } from '@/application/database-yjs/row_meta';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { getCachedRowDoc } from '@/application/services/js-services/cache';
import { View, ViewCover, YDoc } from '@/application/types';
import { getDatabaseIdFromExtra } from '@/application/view-utils';
import { observeRowCover, resolveDatabaseRowPage } from '@/components/editor/components/panels/paste-as-panel/databaseRowMention';
import { useEditorContext } from '@/components/editor/EditorContext';
import { subscribeCollabDocReset } from '@/components/ws/sync/subscribeCollabDocReset';
import { AppFlowyPageLink } from '@/utils/url';

export function usePageLinkRow(link: AppFlowyPageLink | undefined, view: View | null, tab: View | null | undefined, revision: number) {
  const { workspaceId, loadView, loadViewMeta, eventEmitter, createRow, scheduleDeferredCleanup } = useEditorContext();
  const [result, setResult] = useState<{ link: AppFlowyPageLink; databaseId: string; title: string; cover?: ViewCover; revision: number }>();
  const selected = link?.databaseViewId && link.databaseViewId !== view?.view_id ? tab : view;
  const denied = useRef(new Set<string>());
  const ready = Boolean(link?.rowId && view && selected && workspaceId?.toLowerCase() === link.workspaceId);

  useEffect(() => {
    if (!link?.rowId || link.workspaceId !== workspaceId?.toLowerCase()) return;
    let version = 0;
    const rowId = link.rowId;
    const documentId = rowDocumentIdFromRowId(rowId);
    const load = async () => {
      const request = ++version;

      if (!loadView || !view || !selected || denied.current.has(rowId) || denied.current.has(documentId)) return;
      const routeDatabase = getDatabaseIdFromExtra(view);
      const selectedDatabase = getDatabaseIdFromExtra(selected);
      const row = await resolveDatabaseRowPage(workspaceId, link, loadView, {
        loadViewMeta,
        ...(routeDatabase && selectedDatabase && {
          getDatabaseId: async (_, id) => id === view.view_id ? routeDatabase : selectedDatabase,
        }),
      }).catch(() => null);

      if (request === version) setResult(row ? { link, databaseId: row.databaseId, title: row.title, cover: row.cover, revision } : undefined);
    };

    const revoke = ({ viewId }: { viewId?: string | null } = {}) => {
      if (viewId !== documentId && viewId !== rowId) return;
      version++;
      denied.current.add(viewId);
      setResult(undefined);
    };

    const restore = ({ viewId }: { viewId?: string | null } = {}) => {
      if (viewId && denied.current.delete(viewId)) void load();
    };

    eventEmitter?.on(APP_EVENTS.VIEW_ACCESS_REVOKED, revoke);
    eventEmitter?.on(APP_EVENTS.VIEW_ACCESS_RESTORED, restore);
    void load();
    return () => {
      version++;
      eventEmitter?.off(APP_EVENTS.VIEW_ACCESS_REVOKED, revoke);
      eventEmitter?.off(APP_EVENTS.VIEW_ACCESS_RESTORED, restore);
    };
  }, [link, view, selected, workspaceId, loadView, loadViewMeta, eventEmitter, revision]);

  const active = ready && result?.link === link && result?.revision === revision ? result : undefined;
  const [live, setLive] = useState<{ source: typeof result; cover?: ViewCover }>();

  useEffect(() => {
    if (!active || !link?.rowId) return;
    const rowId = link.rowId;
    const key = getRowKey(active.databaseId, rowId);
    let disposed = false;
    let acquired = false;
    let current: YDoc | undefined;
    let detach: (() => void) | undefined;
    const attach = (doc: YDoc) => {
      if (doc === current || disposed) return;
      detach?.();
      current = doc;
      detach = observeRowCover(doc, rowId, active.databaseId, cover => setLive({ source: active, cover }));
    };

    const cached = getCachedRowDoc(key);

    if (cached) attach(cached);
    const unsubscribe = eventEmitter && subscribeCollabDocReset(eventEmitter, ({ objectId, doc }) => {
      if (objectId === rowId) attach(doc);
    });

    // createRow acquires one sync reference, even if the preview closes while opening.
    if (createRow && scheduleDeferredCleanup) {
      void createRow(key).then(doc => {
        if (disposed) return scheduleDeferredCleanup(rowId);
        acquired = true;
        if (current === cached) attach(doc);
      }, () => { /* Keep the validated snapshot when sync is unavailable. */ });
    }

    return () => {
      disposed = true;
      unsubscribe?.();
      detach?.();
      if (acquired) scheduleDeferredCleanup?.(rowId);
    };
  }, [active, link, createRow, scheduleDeferredCleanup, eventEmitter]);

  return active && live?.source === active ? { ...active, cover: live.cover } : active;
}
