import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useDatabaseContext } from '@/application/database-yjs/context';
import {
  FormulaExternalReferences,
  FormulaFieldSchema,
  ReadFieldValueContext,
} from '@/application/database-yjs/fields/formula';
import { isDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { useDatabaseDependencyRestoreRevision } from '@/application/database-yjs/restore-dependencies';
import { inspectRollupCell } from '@/application/database-yjs/rollup/cache';
import { retainRollupSource } from '@/application/database-yjs/rollup/source-sync';
import { subscribeSharedYjsDeep } from '@/application/database-yjs/shared-yjs-observer';
import { YDatabaseRow, YDoc, YjsEditorKey as E } from '@/application/types';
import { throwIfAborted } from '@/application/utils/shared-request';

import { rememberFormulaTypes } from './filter';
import { watchFormulaAccess } from './page-access';
import { linkedRowChanges, rowChanges } from './page-dependencies';
import { resolveFormulaPages } from './related-pages';

import type { FormulaRowSources } from './useFormulaRelationTitles';

interface Snapshot {
  context: ReadFieldValueContext;
  people: boolean;
  clock: boolean;
  /** The related pages are not known yet, or cannot be read. */
  isPending?: boolean;
}

const EMPTY: Snapshot = { context: {}, people: false, clock: false };
// Override the legacy title lookup in filter and footer contexts while a
// linked schema is loading or its permissions are being rechecked.
const PENDING: Snapshot = { ...EMPTY, context: { getRelatedRowTitle: () => undefined }, isPending: true };

const destroyed = new WeakSet<YDoc>();

/**
 * Subscribe to the actual documents read by a formula. Cells and the editor
 * supply a single source, sorts and calculations can also supply detached rows.
 * No rows are needed to resolve the result type for a property menu.
 */
export function useFormulaPages(
  references: FormulaExternalReferences,
  sources: FormulaRowSources = {},
  preview = false
): Snapshot {
  const {
    databaseDoc,
    dataSource,
    loadView,
    loadViewMeta,
    createRow,
    getViewIdFromDatabaseId,
    workspaceId,
    bindViewSync,
    scheduleDeferredCleanup,
    eventEmitter,
  } = useDatabaseContext();
  const enabled =
    Boolean(references.pages?.length) &&
    dataSource?.type !== 'history' &&
    !isDatabaseHistoryDocumentImmutable(databaseDoc);
  const restore = useDatabaseDependencyRestoreRevision(enabled);
  const scope = useMemo(
    () =>
      enabled
        ? {
            databaseDoc,
            references,
            loadView,
            loadViewMeta,
            createRow,
            getViewIdFromDatabaseId,
            workspaceId,
            bindViewSync,
            scheduleDeferredCleanup,
            eventEmitter,
            restore,
          }
        : null,
    [
      enabled,
      databaseDoc,
      references,
      loadView,
      loadViewMeta,
      createRow,
      getViewIdFromDatabaseId,
      workspaceId,
      bindViewSync,
      scheduleDeferredCleanup,
      eventEmitter,
      restore,
    ]
  );
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; value: Snapshot }>();
  const syncRows = useRef<((docs: Set<YDoc>) => void) | undefined>(undefined);

  useLayoutEffect(() => {
    if (!scope) return;
    const { references, loadView, createRow, getViewIdFromDatabaseId, workspaceId, eventEmitter } = scope;
    const sources = new Set<YDoc>();
    const subscriptions = new Map<YDoc, () => void>();
    const rowFilters = new Map<YDoc, ReturnType<typeof rowChanges>>();
    const sourceChanges = rowChanges(new Set(references.relations.map(({ id }) => id)));
    const views = new Map<string, YDoc>();
    const rows = new Map<string, YDoc>();
    const viewIds = new Map<string, string>();
    let disposed = false;
    let scheduled = false;
    let active: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let backoff = 500;
    let forgetTypes: (() => void) | undefined;
    let publishSchema = preview;

    const refresh = () => {
      if (disposed || scheduled) return;
      scheduled = true;
      active?.abort();
      clearTimeout(retry);
      // Yjs delivers several notifications per transaction. Read the final
      // membership and schema once all observers have run.
      queueMicrotask(() => {
        scheduled = false;
        if (!disposed) void read();
      });
    };

    const prune = (keep: Set<YDoc>) => {
      subscriptions.forEach((release, doc) => {
        if (keep.has(doc)) return;
        release();
        rowFilters.delete(doc);
        subscriptions.delete(doc);
      });
      views.forEach((doc, key) => {
        if (!keep.has(doc)) views.delete(key);
      });
      rows.forEach((doc, key) => {
        if (!keep.has(doc)) rows.delete(key);
      });
    };

    const reset = () => {
      publishSchema = preview;
      forgetTypes?.();
      setSnapshot({ scope, value: PENDING });
      viewIds.clear();
      prune(new Set());
      refresh();
    };

    const access = watchFormulaAccess(eventEmitter, reset);
    const isRowDenied = (_databaseId: string, rowId: string) => access.denied.has(rowId);
    const onDestroy = (doc: YDoc) => {
      destroyed.add(doc);
      reset();
    };

    const read = async () => {
      active = new AbortController();
      const { signal } = active;
      const used = new Set<YDoc>();
      const filtersBySchema = new Map<FormulaFieldSchema[], ReturnType<typeof rowChanges>>();
      const observe = (doc: YDoc, metadata = false, matches?: ReturnType<typeof rowChanges>) => {
        throwIfAborted(signal);
        // A source can itself be a target, or supply an input to a rollup.
        // In the latter case the rollup owns its own dependency traversal.
        const previous = rowFilters.get(doc);

        if (!matches) rowFilters.delete(doc);
        else if (!used.has(doc)) rowFilters.set(doc, matches);
        else if (previous && previous !== matches) rowFilters.set(doc, (events) => previous(events) || matches(events));
        used.add(doc);
        if (subscriptions.has(doc)) return;
        const release = metadata ? retainRollupSource(scope, doc) : undefined;
        const unsubscribe = subscribeSharedYjsDeep(doc.getMap(E.data_section), refresh, (events) => {
          if (metadata && preview) publishSchema = true;
          return rowFilters.get(doc)?.(events) ?? true;
        });

        doc.on('destroy', onDestroy);
        subscriptions.set(doc, () => {
          doc.off('destroy', onDestroy);
          unsubscribe();
          release?.();
        });
      };

      let pending = PENDING;
      const value = { ...EMPTY };
      const usesPeople = () => {
        value.people = true;
      };

      const usesClock = () => {
        value.clock = true;
      };

      try {
        const inputs: YDatabaseRow[] = [];

        for (const doc of sources) {
          observe(doc, false, sourceChanges);
          const row = doc.getMap(E.data_section).get(E.database_row) as YDatabaseRow | undefined;

          if (row) inputs.push(row);
        }

        value.context = await resolveFormulaPages(references, inputs, {
          workspaceId,
          getViewIdFromDatabaseId: async (id) => {
            const viewId = viewIds.get(id) ?? (await getViewIdFromDatabaseId?.(id));

            throwIfAborted(signal);
            if (!viewId && getViewIdFromDatabaseId) throw new Error('Related view is not available yet');
            if (viewId) viewIds.set(id, viewId);
            return viewId ?? null;
          },
          signal,
          observe,
          observeRow: (doc, schema, names) => {
            let matches = filtersBySchema.get(schema);

            if (!matches) {
              matches = linkedRowChanges(schema, names);
              filtersBySchema.set(schema, matches);
            }

            observe(doc, false, matches);
          },
          isRowDenied,
          onSchemasReady: preview
            ? (getRelatedSchema) => {
                throwIfAborted(signal);
                pending = { ...PENDING, context: { ...PENDING.context, getRelatedSchema } };
                if (!publishSchema) return;
                publishSchema = false;
                setSnapshot({ scope, value: pending });
              }
            : undefined,
          usesPeople,
          usesClock,
          loadView: async (viewId, sub, awareness, options) => {
            const id = options?.databaseId ?? viewId;

            if (!(await access.canRead(viewId, id, scope.loadViewMeta))) return null;
            throwIfAborted(signal);
            const doc = views.get(id) ?? (await loadView?.(viewId, sub, awareness, { ...options, signal }));

            throwIfAborted(signal);
            if (!doc || destroyed.has(doc)) {
              viewIds.delete(id);
              if (loadView) throw new Error('Related database is not available yet');
              return null;
            }

            views.set(id, doc);
            observe(doc, true);
            return doc;
          },
          createRow: createRow
            ? async (key) => {
                const doc = rows.get(key) ?? (await createRow(key));

                throwIfAborted(signal);
                if (!doc || destroyed.has(doc) || access.denied.has(doc.guid))
                  throw new Error('Related row unavailable');
                rows.set(key, doc);
                return doc;
              }
            : undefined,
          computeRollup: (target) =>
            inspectRollupCell(
              { ...target, isRowDenied },
              {
                path: new Set(),
                now: Date.now(),
                signal,
                observe,
                usesPeople,
                usesClock,
              }
            ),
        });

        if (signal.aborted) return;
        prune(used);
        forgetTypes?.();
        forgetTypes = rememberFormulaTypes(references, value.context);
        setSnapshot({ scope, value });
        backoff = 500;
      } catch {
        if (signal.aborted) return;
        // Never retain a result from a target we can no longer read.
        active?.abort();
        prune(used);
        forgetTypes?.();
        setSnapshot({ scope, value: pending });
        retry = setTimeout(refresh, backoff);
        backoff = Math.min(30000, backoff * 2);
      }
    };

    syncRows.current = (docs) => {
      if (sources.size === docs.size && [...sources].every((doc) => docs.has(doc))) return;
      sources.clear();
      docs.forEach((doc) => sources.add(doc));
      refresh();
    };

    refresh();

    return () => {
      disposed = true;
      active?.abort();
      clearTimeout(retry);
      syncRows.current = undefined;
      forgetTypes?.();
      prune(new Set());
      access.dispose();
    };
  }, [scope, preview]);

  const { rows, rowIds, getCachedRowDocs, subscribeToCachedRowDocChanges } = sources;

  useLayoutEffect(() => {
    if (!scope) return;
    const ids = rowIds ? new Set(rowIds) : undefined;
    const update = () => {
      const docs = new Set<YDoc>();

      for (const [id, doc] of Object.entries({ ...getCachedRowDocs?.(), ...rows })) {
        if (doc && (!ids || ids.has(id))) docs.add(doc);
      }

      syncRows.current?.(docs);
    };

    update();
    return subscribeToCachedRowDocChanges?.(update);
  }, [scope, preview, rows, rowIds, getCachedRowDocs, subscribeToCachedRowDocChanges]);

  if (!scope) return EMPTY;
  return snapshot?.scope === scope ? snapshot.value : PENDING;
}
