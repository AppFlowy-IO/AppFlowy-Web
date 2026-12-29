import { useLiveQuery } from 'dexie-react-hooks';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { db } from '@/application/db';
import { ViewMeta } from '@/application/db/tables/view_metas';
import { createDatabaseYjsRenderDocsFromSnapshot } from '@/application/publish-snapshot/database-yjs-render-bridge';
import { createPublishSnapshotDataSource } from '@/application/publish-snapshot/data-source';
import {
  createDocumentYjsRenderDocFromRawData,
  createDocumentYjsRenderDocFromSnapshot,
} from '@/application/publish-snapshot/document-yjs-render-bridge';
import type { PublishedDocumentRaw, PublishedPageSnapshot, PublishedView } from '@/application/publish-snapshot/types';
import { clearPublishViewInfoCache } from '@/application/services/js-services/cached-api';
import {
  AppendBreadcrumb,
  CreateRow,
  LoadRowDocument,
  LoadView,
  LoadViewMeta,
  View,
  ViewInfo,
  ViewLayout,
  YDoc,
} from '@/application/types';
import { isDatabaseContainer, isDatabaseLayout, resolveActiveDatabaseViewId } from '@/application/view-utils';
import { notify } from '@/components/_shared/notify';
import { findAncestors, findParentView, findView } from '@/components/_shared/outline/utils';
import { useContainerVisibleViewIds } from '@/components/database/hooks/visibleViewIds/useContainerVisibleViewIds';
import { PublishService, RowService } from '@/application/services/domains';

function publishedViewToViewInfo(view: PublishedView): ViewInfo {
  return {
    view_id: view.viewId,
    name: view.name,
    icon: view.icon,
    extra: view.extra,
    layout: view.layout,
    created_at: '',
    created_by: '',
    last_edited_time: '',
    last_edited_by: '',
    child_views: view.childViews,
  };
}

function publishedSnapshotToViewMeta(snapshot: PublishedPageSnapshot): ViewMeta {
  const viewInfo = publishedViewToViewInfo(snapshot.view);

  return {
    ...viewInfo,
    publish_name: `${snapshot.namespace}_${snapshot.publishName}`,
    child_views: snapshot.view.childViews,
    ancestor_views: snapshot.view.ancestorViews,
    visible_view_ids: snapshot.view.visibleViewIds,
    database_relations: snapshot.view.databaseRelations,
  };
}

function parseViewInfoToView(meta: ViewInfo | ViewMeta): View {
  let extra = null;

  try {
    extra = meta.extra ? JSON.parse(meta.extra) : null;
  } catch (e) {
    // do nothing
  }

  return {
    is_private: false,
    view_id: meta.view_id,
    name: meta.name,
    layout: meta.layout,
    extra,
    icon: meta.icon,
    children: meta.child_views?.map(parseViewInfoToView) || [],
    is_published: true,
    database_relations: 'database_relations' in meta ? meta.database_relations : undefined,
  };
}

function findViewInfoById(views: ViewInfo[] | null | undefined, viewId: string): ViewInfo | undefined {
  if (!views) return;

  for (const view of views) {
    if (view.view_id === viewId) return view;

    const child = findViewInfoById(view.child_views, viewId);

    if (child) return child;
  }
}

function rowDocumentsFromSnapshot(snapshot: PublishedPageSnapshot): Record<string, PublishedDocumentRaw> {
  if (snapshot.kind !== 'database') return {};

  return snapshot.database.raw.row_documents;
}

export interface PublishContextType {
  namespace: string;
  publishName: string;
  isTemplate?: boolean;
  isTemplateThumb?: boolean;
  viewMeta?: ViewMeta;
  toView: (viewId: string, blockId?: string) => Promise<void>;
  loadViewMeta: LoadViewMeta;
  createRow?: CreateRow;
  loadView: LoadView;
  loadRowDocument?: LoadRowDocument;
  outline?: View[];
  appendBreadcrumb?: AppendBreadcrumb;
  breadcrumbs: View[];
  rendered?: boolean;
  onRendered?: () => void;
  commentEnabled?: boolean;
  duplicateEnabled?: boolean;
  getViewIdFromDatabaseId?: (databaseId: string) => Promise<string | null>;
}

export const PublishContext = createContext<PublishContextType | null>(null);

export const PublishProvider = ({
  children,
  namespace,
  publishName,
  isTemplateThumb,
  isTemplate,
  snapshot,
}: {
  children: React.ReactNode;
  namespace: string;
  publishName: string;
  isTemplateThumb?: boolean;
  isTemplate?: boolean;
  snapshot?: PublishedPageSnapshot;
}) => {
  const [outline, setOutline] = useState<View[]>([]);
  const createdRowKeys = useRef<string[]>([]);
  const [rendered, setRendered] = useState(false);
  const [snapshotDataSource] = useState(() => createPublishSnapshotDataSource());
  const rowDocumentSnapshotsRef = useRef<Record<string, PublishedDocumentRaw>>({});
  const rowDocumentDocsRef = useRef<Map<string, YDoc>>(new Map());
  const databaseRowDocsRef = useRef<Map<string, YDoc>>(new Map());
  const viewMetaSubscribersRef = useRef<Map<string, (meta: ViewMeta) => void>>(new Map());

  const registerSnapshotRowDocuments = useCallback((snapshot: PublishedPageSnapshot) => {
    Object.assign(rowDocumentSnapshotsRef.current, rowDocumentsFromSnapshot(snapshot));
  }, []);

  const createSnapshotRenderDoc = useCallback((snapshot: PublishedPageSnapshot) => {
    if (snapshot.kind === 'database') {
      const { doc, rowMap } = createDatabaseYjsRenderDocsFromSnapshot(snapshot);

      Object.values(rowMap).forEach((rowDoc) => databaseRowDocsRef.current.set(rowDoc.guid, rowDoc));
      return doc;
    }

    return createDocumentYjsRenderDocFromSnapshot(snapshot);
  }, []);

  const snapshotViewMeta = useMemo(() => {
    return snapshot ? publishedSnapshotToViewMeta(snapshot) : undefined;
  }, [snapshot]);

  const publishKey = `${namespace}_${publishName}`;
  const cachedViewMeta = useLiveQuery(() => db.view_metas.get(publishKey), [publishKey]);

  const viewMeta = useMemo(() => {
    const view = snapshotViewMeta ?? cachedViewMeta;

    if (!view) return;

    return {
      ...view,
      name: findView(outline, view.view_id)?.name || view.name,
    };
  }, [cachedViewMeta, outline, snapshotViewMeta]);

  const viewId = viewMeta?.view_id;

  const [publishInfo, setPublishInfo] = React.useState<
    | {
        viewId: string;
        commentEnabled: boolean;
        duplicateEnabled: boolean;
      }
    | undefined
  >();
  const publishInfoRequestSeqRef = useRef(0);

  const originalCrumbs = useMemo(() => {
    if (!viewMeta) return [];
    const ancestors = outline.length > 0 ? findAncestors(outline, viewMeta.view_id) : undefined;

    if (ancestors) return ancestors;
    if (!viewMeta?.ancestor_views) return [];

    const currentView = parseViewInfoToView(viewMeta);
    const crumbs = viewMeta.ancestor_views
      .slice(1)
      .map((item) => findView(outline, item.view_id) || parseViewInfoToView(item));

    return crumbs.length > 0 ? crumbs : [currentView];
  }, [viewMeta, outline]);

  // Trailing crumb appended by pages without their own route ancestry (e.g. a
  // database row opened as a full page). Held separately from the ancestor
  // chain so outline updates, which rebuild originalCrumbs, cannot erase it.
  const [appendedCrumb, setAppendedCrumb] = useState<View | undefined>(undefined);

  const appendBreadcrumb = useCallback((view?: View) => {
    setAppendedCrumb(view);
  }, []);

  const breadcrumbs = useMemo(() => {
    if (!appendedCrumb) return originalCrumbs;
    const index = originalCrumbs.findIndex((v) => v.view_id === appendedCrumb.view_id);

    if (index === -1) return [...originalCrumbs, appendedCrumb];
    return [...originalCrumbs.slice(0, index), appendedCrumb];
  }, [originalCrumbs, appendedCrumb]);

  useEffect(() => {
    rowDocumentSnapshotsRef.current = {};
    rowDocumentDocsRef.current.clear();
    databaseRowDocsRef.current.clear();

    if (snapshot) {
      registerSnapshotRowDocuments(snapshot);
    }
  }, [namespace, publishName, registerSnapshotRowDocuments, snapshot]);

  useEffect(() => {
    const subscribers = viewMetaSubscribersRef.current;
    const handleCreating = (primaryKey: string, obj: ViewMeta) => {
      const subscriber = subscribers.get(String(primaryKey));

      subscriber?.(obj);

      return obj;
    };

    const handleDeleting = (primaryKey: string, obj: ViewMeta) => {
      const subscriber = subscribers.get(String(primaryKey));

      subscriber?.(obj);

      return;
    };

    const handleUpdating = (modifications: Partial<ViewMeta>, primaryKey: string, obj: ViewMeta) => {
      const subscriber = subscribers.get(String(primaryKey));

      subscriber?.({
        ...obj,
        ...modifications,
      });

      return modifications;
    };

    db.view_metas.hook('creating', handleCreating);
    db.view_metas.hook('deleting', handleDeleting);
    db.view_metas.hook('updating', handleUpdating);

    return () => {
      db.view_metas.hook('creating').unsubscribe(handleCreating);
      db.view_metas.hook('deleting').unsubscribe(handleDeleting);
      db.view_metas.hook('updating').unsubscribe(handleUpdating);
      subscribers.clear();
    };
  }, []);

  useEffect(() => {
    const rowKeys = createdRowKeys.current;

    createdRowKeys.current = [];

    if (!rowKeys.length) return;
    rowKeys.forEach((rowKey) => {
      try {
        RowService.remove(rowKey);
      } catch (e) {
        console.error(e);
      }
    });
  }, [publishName]);

  const loadPublishInfo = useCallback(async () => {
    if (!viewId) return;
    const requestSeq = publishInfoRequestSeqRef.current + 1;

    publishInfoRequestSeqRef.current = requestSeq;
    try {
      clearPublishViewInfoCache(viewId);
      const res = await PublishService.getViewInfo(viewId);

      if (publishInfoRequestSeqRef.current !== requestSeq) {
        clearPublishViewInfoCache(viewId);
        return;
      }

      setPublishInfo({ ...res, viewId });

      // eslint-disable-next-line
    } catch (e: any) {
      // do nothing
    }
  }, [viewId]);

  useEffect(() => {
    if (!viewId) return;

    let refreshing = false;
    const refresh = () => {
      if (refreshing || document.visibilityState !== 'visible') return;
      refreshing = true;
      void loadPublishInfo().finally(() => {
        refreshing = false;
      });
    };

    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      publishInfoRequestSeqRef.current += 1;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [loadPublishInfo, viewId]);

  const navigate = useNavigate();
  const newestChoiceRef = useRef<string>();

  useEffect(() => {
    const forgetChoice = () => {
      newestChoiceRef.current = undefined;
    };

    // Back, Forward and leaving the site are newer than a page that still waits for its address.
    window.addEventListener('popstate', forgetChoice);
    return () => {
      window.removeEventListener('popstate', forgetChoice);
      forgetChoice();
    };
  }, []);

  const openView = useMemo(() => snapshotViewMeta && parseViewInfoToView(snapshotViewMeta), [snapshotViewMeta]);
  const { containerView } = useContainerVisibleViewIds({
    view: openView && findView(outline, openView.view_id),
    outline,
    databaseId: openView?.extra?.database_id,
    embedded: openView?.extra?.embedded,
  });

  const getPageKey = useCallback(
    (url: string) => {
      const { pathname, searchParams } = new URL(url, window.location.href);
      let tabViewId: string | null | undefined = searchParams.get('v');

      // Without ?v= a database opens one of its tabs, so two addresses can show the same one.
      // Keep this and the container above in line with the tab that DatabaseView opens.
      if (snapshot?.kind === 'database') {
        tabViewId = resolveActiveDatabaseViewId({
          databasePageId: containerView?.view_id ?? snapshot.view.viewId,
          tabViewId,
          visibleViewIds: snapshot.database.views.map((view) => view.viewId),
        });
      }

      return JSON.stringify([pathname, tabViewId, searchParams.get('r'), searchParams.get('blockId')]);
    },
    [containerView, snapshot]
  );

  const navigateToPage = useCallback(
    (url: string) => {
      const { href } = window.location;
      const target = new URL(url, href);

      if (target.href === href) return;

      // A page that still loads has not shown a tab yet: without ?v= in its address, a chosen tab takes its place.
      if (!snapshot) target.searchParams.delete('v');

      // Keep each reader navigation in history, but don't add a second entry for the page that is open.
      if (getPageKey(target.href) === getPageKey(href)) navigate(url, { replace: true });
      else navigate(url);
    },
    [getPageKey, navigate, snapshot]
  );

  const loadViewMeta = useCallback(
    async (viewId: string, callback?: (meta: View | null) => void) => {
      try {
        const snapshotMeta =
          viewMeta?.view_id === viewId
            ? viewMeta
            : findViewInfoById(snapshotViewMeta?.child_views, viewId) ||
              findViewInfoById(snapshotViewMeta?.ancestor_views, viewId);

        if (snapshotMeta) {
          const view = parseViewInfoToView(snapshotMeta);

          callback?.(view);
          return view;
        }

        const info = await PublishService.getViewInfo(viewId);

        if (!info) {
          throw new Error('View has not been published yet');
        }

        const { namespace, publishName } = info;
        const name = `${namespace}_${publishName}`;
        const meta = await PublishService.getViewMeta(namespace, publishName);

        if (!meta) {
          return Promise.reject(new Error('View meta has not been published yet'));
        }

        const res = parseViewInfoToView(meta);

        callback?.(res);

        if (callback) {
          viewMetaSubscribersRef.current.set(name, (meta) => {
            return callback?.(parseViewInfoToView(meta));
          });
        }

        return res;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [snapshotViewMeta, viewMeta]
  );

  const toView = useCallback(
    async (viewId: string, blockId?: string) => {
      const choice = `${viewId}/${blockId ?? ''}`;
      const { href } = window.location;
      const isNewest = () => newestChoiceRef.current === choice && window.location.href === href;

      newestChoiceRef.current = choice;

      const outlineView = findView(outline, viewId);
      const outlineParent = findParentView(outline, viewId);
      let currentOutlineView: View | null | undefined;
      const getCurrentOutlineView = () => {
        if (currentOutlineView === undefined) {
          currentOutlineView = viewMeta ? findView(outline, viewMeta.view_id) : null;
        }

        return currentOutlineView;
      };

      const databaseContainer =
        outlineView && isDatabaseLayout(outlineView.layout) && isDatabaseContainer(outlineParent)
          ? outlineParent
          : undefined;
      const currentPublishedDatabaseView = databaseContainer?.children.find(
        (child) => child.view_id === getCurrentOutlineView()?.view_id && child.is_published
      );
      let publishedDatabaseRoute: View | undefined;

      if (databaseContainer?.is_published) {
        publishedDatabaseRoute = databaseContainer;
      } else if (outlineView?.is_published) {
        publishedDatabaseRoute = outlineView;
      } else {
        publishedDatabaseRoute =
          currentPublishedDatabaseView ?? databaseContainer?.children.find((child) => child.is_published);
      }

      let targetView = outlineView || undefined;

      try {
        const view = targetView || (await loadViewMeta(viewId));
        const routeViewId = publishedDatabaseRoute?.view_id || viewId;

        targetView = view;

        const res = await PublishService.getViewInfo(routeViewId);

        if (!isNewest()) return;

        if (!res) {
          throw new Error('View has not been published yet');
        }

        const { namespace: viewNamespace, publishName } = res;

        const searchParams = new URLSearchParams('');

        if (blockId) {
          switch (view.layout) {
            case ViewLayout.Document:
              searchParams.set('blockId', blockId);
              break;
            case ViewLayout.Grid:
            case ViewLayout.Board:
            case ViewLayout.Calendar:
            case ViewLayout.List:
            case ViewLayout.Gallery:
            case ViewLayout.Feed:
            case ViewLayout.Timeline:
            case ViewLayout.Dashboard:
              searchParams.set('r', blockId);
              break;
            default:
              break;
          }
        }

        if (isTemplate) {
          searchParams.set('template', 'true');
        }

        if (databaseContainer) {
          searchParams.set('v', viewId);
        }

        let url = `/${viewNamespace}/${publishName}`;

        if (searchParams.toString()) {
          url += `?${searchParams.toString()}`;
        }

        navigateToPage(url);
        return;
      } catch (e) {
        if (!isNewest()) return;

        // A database tab may not have its own published route. If the current
        // published page is already a database, switch tabs in place.
        const targetDatabaseId = targetView?.extra?.database_id;
        const currentDatabaseId = getCurrentOutlineView()?.extra?.database_id;
        const isCurrentDatabaseTab = Boolean(targetDatabaseId) && targetDatabaseId === currentDatabaseId;

        if (viewMeta && isDatabaseLayout(viewMeta.layout) && isCurrentDatabaseTab) {
          const currentParams = new URLSearchParams(window.location.search);

          currentParams.set('v', viewId);
          navigateToPage(`${window.location.pathname}?${currentParams.toString()}`);
          return;
        }

        throw e;
      }
    },
    [isTemplate, loadViewMeta, navigateToPage, outline, viewMeta]
  );

  useEffect(() => {
    if (!namespace) return;
    let cancelled = false;

    const loadOutline = async () => {
      try {
        const res = await PublishService.getOutline(namespace);

        if (cancelled) return;

        if (!res) {
          throw new Error('Publish outline not found');
        }

        setOutline(res);
      } catch (e) {
        if (!cancelled) notify.error('Publish outline not found');
      }
    };

    void loadOutline();
    return () => {
      cancelled = true;
    };
  }, [namespace]);

  const createRow = useCallback(async (rowKey: string) => {
    try {
      const snapshotRow = databaseRowDocsRef.current.get(rowKey);

      if (snapshotRow) return snapshotRow;

      const doc = await RowService.create(rowKey);

      if (!doc) {
        throw new Error('Failed to create row');
      }

      createdRowKeys.current.push(rowKey);
      return doc;
    } catch (e) {
      return Promise.reject(e);
    }
  }, []);

  const loadRowDocument = useCallback(async (documentId: string): Promise<YDoc | null> => {
    const cachedDoc = rowDocumentDocsRef.current.get(documentId);

    if (cachedDoc) return cachedDoc;

    const rawDocument = rowDocumentSnapshotsRef.current[documentId];

    if (!rawDocument) return null;

    const doc = createDocumentYjsRenderDocFromRawData(documentId, rawDocument);

    rowDocumentDocsRef.current.set(documentId, doc);
    return doc;
  }, []);

  const loadView = useCallback(
    async (viewId: string, isSubDocument?: boolean) => {
      if (isSubDocument) {
        const data = await loadRowDocument(viewId);

        if (!data) {
          return Promise.reject(new Error('View has not been published yet'));
        }

        return data;
      }

      try {
        if (snapshot?.view.viewId === viewId) {
          return createSnapshotRenderDoc(snapshot);
        }

        const res = await PublishService.getViewInfo(viewId);

        if (!res) {
          throw new Error('View has not been published yet');
        }

        const { namespace, publishName } = res;

        const data = await snapshotDataSource.getPage(namespace, publishName);

        if (!data) {
          throw new Error('View has not been published yet');
        }

        registerSnapshotRowDocuments(data);

        return createSnapshotRenderDoc(data);
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [createSnapshotRenderDoc, loadRowDocument, registerSnapshotRowDocuments, snapshot, snapshotDataSource]
  );

  const onRendered = useCallback(() => {
    setRendered(true);
  }, []);

  const prevViewMeta = useRef(viewMeta);

  useEffect(() => {
    // Back and Forward clear the previous snapshot while the new page loads.
    // Only reload when metadata disappears from the page we're still on.
    if (!viewMeta && prevViewMeta.current?.publish_name === publishKey) {
      window.location.reload();
    }

    prevViewMeta.current = viewMeta;
  }, [publishKey, viewMeta]);

  const getViewIdFromDatabaseId = useCallback(
    async (databaseId: string) => {
      const databaseRelations = Object.entries(viewMeta?.database_relations || {});

      for (const [relationDatabaseId, relationViewId] of databaseRelations) {
        if (relationDatabaseId === databaseId) {
          return relationViewId;
        }
      }

      if (!viewId) return null;
      const currentView = await loadViewMeta(viewId);

      if (!currentView) return null;

      for (const [relationDatabaseId, relationViewId] of Object.entries(currentView.database_relations || {})) {
        if (relationDatabaseId === databaseId) {
          return relationViewId;
        }
      }

      return null;
    },
    [loadViewMeta, viewId, viewMeta]
  );

  const commentEnabled = publishInfo?.viewId === viewId ? publishInfo?.commentEnabled : undefined;
  const duplicateEnabled = publishInfo?.viewId === viewId ? publishInfo?.duplicateEnabled : undefined;
  const contextValue = useMemo(
    () => ({
      loadView,
      viewMeta,
      createRow,
      loadViewMeta,
      toView,
      namespace,
      publishName,
      isTemplateThumb,
      outline,
      breadcrumbs,
      appendBreadcrumb,
      onRendered,
      rendered,
      commentEnabled,
      duplicateEnabled,
      getViewIdFromDatabaseId,
      loadRowDocument,
    }),
    [
      loadView,
      viewMeta,
      createRow,
      loadViewMeta,
      toView,
      namespace,
      publishName,
      isTemplateThumb,
      outline,
      breadcrumbs,
      appendBreadcrumb,
      onRendered,
      rendered,
      commentEnabled,
      duplicateEnabled,
      getViewIdFromDatabaseId,
      loadRowDocument,
    ]
  );

  return <PublishContext.Provider value={contextValue}>{children}</PublishContext.Provider>;
};

export function usePublishContext() {
  return useContext(PublishContext);
}
