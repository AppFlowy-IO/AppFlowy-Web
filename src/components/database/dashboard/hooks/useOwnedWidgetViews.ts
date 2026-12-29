import { TFunction } from 'i18next';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { creationFailureReason, isCreationForbidden } from '@/application/atomic-creation/refusal';
import { useDatabaseContext } from '@/application/database-yjs';
import {
  duplicateDashboardWidget,
  findDashboardWidget,
  isShownByDashboard,
  observeLocalDashboardRowsChanges,
  readStoredDashboardWidgets,
  replaceDashboardWidgetView,
} from '@/application/database-yjs/dashboard-layout';
import {
  createOwnedDatabaseView,
  DashboardOwnedViewDeps,
  deleteOwnedDatabaseView,
  duplicateOwnedDatabaseView,
  renameDatabaseViewInDoc,
  repairDashboardOwnerMarkers,
  resolveDashboardViewOwner,
} from '@/application/database-yjs/dashboard-owned-view-ops';
import { readDashboardOwner } from '@/application/database-yjs/dashboard-owned-views';
import { forgetDashboardViewCopy } from '@/application/database-yjs/dashboard-view-copies';
import { seedNumberWidgetChart } from '@/application/database-yjs/dashboard-widget-seed';
import { DashboardRow } from '@/application/database-yjs/dashboard.type';
import { getDatabaseFromDoc } from '@/application/database-yjs/database-view-doc-ops';
import { DatabaseViewLayout, YDoc, YjsDatabaseKey, YjsEditorKey, YSharedRoot } from '@/application/types';
import { useAnchoredViewPrompt } from '@/components/feature-prompts/anchored-view-prompt';
import { assertDashboardViewCreationOnline } from '@/application/view-online-policy';
import { isInvalidSubscriptionPlanError } from '@/utils/billing-error';
import { getErrorMessage } from '@/utils/errors';
import { Log } from '@/utils/log';

import { DEFAULT_WIDGET_LAYOUTS, DefaultWidgetSpecKind } from '../add-widget/add-widget-flow';
import { DashboardEditOnlyAction, refusesEditOnlyAction } from '../dashboard-mode';
import { OwnedViewDeletionQueue } from '../owned-views/OwnedViewDeletionQueue';
import { WidgetViewChoices } from '../owned-views/WidgetViewChoices';
import { canDuplicateWidget } from '../widget-moves';

import { useForeignViewCopies } from './useForeignViewCopies';
import { useSelectWidgetDatabase, WidgetDatabaseChoice } from './useSelectWidgetDatabase';
import { dashboardViewMetaLoader } from './viewMetaBatch';

/** A Chart default view refused by the workspace plan: the add flow retries it as a table (WP06 §1.2). */
export class DefaultWidgetPlanError extends Error {
  constructor(readonly cause: unknown) {
    super('Chart views cannot be created in this workspace');
    this.name = 'DefaultWidgetPlanError';
  }
}

/** Say why a widget did not get its new view. */
export function toastWidgetViewFailure(error: unknown, t: TFunction): void {
  toast.error(
    getErrorMessage(
      creationFailureReason(error),
      t('dashboard.picker.createFailed', { defaultValue: 'Could not create the view' })
    )
  );
}

export interface CreateWidgetViewParams {
  /** The database of the new view (the host's or another one). */
  databaseId: string;
  /** A view of that database the new view is placed next to. */
  anchorViewId: string;
  layout: DatabaseViewLayout;
  /** The name before numbering (the layout label). */
  baseName: string;
  /** Keep a user-entered name when replacing the flow's disposable view. */
  preserveName?: boolean;
}

interface WidgetViewSelection {
  widgetId: string;
  viewId: string;
  databaseId: string;
}

/** A tiny external store, so only the widget whose duplicate is in flight re-renders. */
export interface ValueStore<T> {
  get: () => T;
  subscribe: (listener: () => void) => () => void;
}

function createValueStore<T>(initial: T): ValueStore<T> & { set: (value: T) => void } {
  let value = initial;
  const listeners = new Set<() => void>();

  return {
    get: () => value,
    set: (next) => {
      if (Object.is(next, value)) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** What a dashboard does with the views it owns (WP05 §1, WP06 §1.1). Every member is stable. */
export interface OwnedWidgetViews {
  /** Create a view owned by this dashboard (the picker's "New view in {database}"). */
  createWidgetView: (params: CreateWidgetViewParams) => Promise<string>;
  /** Note a choice that needs no new view, such as another layout (`WidgetViewChoices.note`). */
  noteWidgetChoice: (widgetId: string) => () => boolean;
  /**
   * Create a view for a widget, and show it unless something else is chosen for the widget until
   * then: it is deleted in that case. Resolves to the view if it is shown.
   */
  chooseNewWidgetView: (
    widgetId: string,
    params: CreateWidgetViewParams,
    handlers: { show: (viewId: string) => boolean; fail: (error: unknown) => void }
  ) => Promise<string | undefined>;
  /** Copy a picked view and install it only if its target still exists. */
  selectWidgetView: (source: WidgetViewSelection, insert?: (copyId: string) => boolean) => Promise<void>;
  /** Show another database in a widget, in a new view with the layout that the widget has now. */
  selectWidgetDatabase: (choice: WidgetDatabaseChoice) => Promise<void>;
  /**
   * The add flow's default widget view on the host database, owned by this
   * dashboard and named `baseName` numbered; a Chart spec is seeded as a
   * compact Count all Number chart before it resolves. A plan refusal of the
   * Chart spec rejects with `DefaultWidgetPlanError`.
   */
  createDefaultWidgetView: (spec: DefaultWidgetSpecKind, baseName: string) => Promise<string>;
  /** Duplicate a widget with an owned copy of its view (WP05 §1.4). */
  duplicateWidget: (widgetId: string) => Promise<void>;
  /**
   * Rename the view a widget shows (folder and collab name, not an undo step).
   * Resolves to whether a rename was written: an empty name, the current
   * name or a mobile context write nothing.
   */
  renameWidgetView: (widgetId: string, name: string, current?: { name: string; doc?: YDoc | null }) => Promise<boolean>;
  /** Delete an owned view no widget ever showed (no queue, no undo step). */
  deleteOwnedViewNow: (viewId: string, databaseId: string) => Promise<void>;
  /** Queue an owned view the dashboard no longer shows. */
  enqueueOwnedViewDeletion: (viewId: string, databaseId: string) => void;
  /** Delete every queued view that is still unreferenced (Done, close). */
  flushOwnedViews: () => Promise<void>;
  /** The widget whose duplicate is in flight (its Duplicate entry is disabled meanwhile). */
  duplicatingWidget: ValueStore<string | null>;
}

/** Owned views that do nothing: for surfaces without a dashboard provider (published pages, tests). */
export function createInertOwnedWidgetViews(): OwnedWidgetViews {
  const unavailable = () => Promise.reject(new Error('Owned widget views are not available here'));

  return {
    createWidgetView: unavailable,
    noteWidgetChoice: () => () => true,
    chooseNewWidgetView: unavailable,
    selectWidgetView: unavailable,
    selectWidgetDatabase: unavailable,
    createDefaultWidgetView: unavailable,
    duplicateWidget: async () => undefined,
    renameWidgetView: async () => false,
    deleteOwnedViewNow: async () => undefined,
    enqueueOwnedViewDeletion: () => undefined,
    flushOwnedViews: async () => undefined,
    duplicatingWidget: createValueStore<string | null>(null),
  };
}

export interface UseOwnedWidgetViewsOptions {
  dashboardViewId: string;
  hostDatabaseId: string;
  /** Writers queue, sweep and repair; readers never do. */
  canEdit: boolean;
  /** Edit-only actions are refused in a mobile context. */
  mobileContext: boolean;
  isEditing?: boolean;
  /** Persist a row transformation; resolves to whether it wrote. */
  updateRows: (updater: (rows: DashboardRow[]) => DashboardRow[]) => boolean;
  /** Latest persisted rows. */
  getRows: () => DashboardRow[];
  /** The owner of a view as known right now (`useDashboardOwnerLookup`). */
  ownerOfNow: (viewId: string, databaseId?: string) => string | null;
  /** A registered source doc of a widget database, if any (read at call time). */
  getSourceDoc: (databaseId: string) => YDoc | undefined;
}

/**
 * Lives longer than an open dashboard: somebody who leaves it and comes back may choose the view
 * again that is still being made.
 */
const choices = new WidgetViewChoices();

function refuseOnMobile(mobileContext: boolean, action: DashboardEditOnlyAction) {
  if (!refusesEditOnlyAction(action, { mobileContext })) return false;
  Log.warn('[Dashboard] edit-only write refused on mobile', [action]);
  return true;
}

/**
 * Binds the owned-view operations (`dashboard-owned-view-ops.ts`) to the host
 * database and owns the dashboard's deletion queue (WP05 §1.5): every local
 * rows change (write, undo, redo) is reconciled, the queue is flushed by
 * `flushOwnedViews` (Done), when the dashboard closes or switches views, and
 * at each item's deadline. A writer's open sweeps this dashboard's
 * unreferenced owned views into the queue (a crash between creating a default
 * view and inserting its widget) and repairs half-written owner markers.
 */
export function useOwnedWidgetViews({
  dashboardViewId,
  hostDatabaseId,
  canEdit,
  mobileContext,
  isEditing = false,
  updateRows,
  getRows,
  ownerOfNow,
  getSourceDoc,
}: UseOwnedWidgetViewsOptions): OwnedWidgetViews {
  const confirmViewCreation = useAnchoredViewPrompt();
  const { t } = useTranslation();
  const context = useDatabaseContext();
  const latest = useRef({ context, t, canEdit, mobileContext, updateRows, getRows, ownerOfNow, getSourceDoc });

  latest.current = { context, t, canEdit, mobileContext, updateRows, getRows, ownerOfNow, getSourceDoc };
  const hostDoc = context.databaseDoc;
  // An async creation can finish after this hook starts serving another
  // dashboard. Its immediate cleanup keeps the originating services, while
  // still following service refreshes within that same scope.
  const canWrite = canEdit && !mobileContext;
  const scope = { context, workspaceId: context.workspaceId, dashboardViewId, hostDoc, isOpen: false, canWrite };
  const cleanupScopeRef = useRef(scope);

  if (
    cleanupScopeRef.current.workspaceId !== context.workspaceId ||
    cleanupScopeRef.current.dashboardViewId !== dashboardViewId ||
    cleanupScopeRef.current.hostDoc !== hostDoc
  ) {
    cleanupScopeRef.current = scope;
  }

  const cleanupScope = cleanupScopeRef.current;

  cleanupScope.context = context;
  cleanupScope.canWrite = canWrite;

  // The deps of every operation, read when it runs: the app rebuilds its
  // services, and a queue flush can run after the dashboard unmounted.
  const getDeps = useCallback((current = latest.current.context): DashboardOwnedViewDeps => {
    return {
      databaseDoc: current.databaseDoc,
      workspaceId: current.workspaceId,
      databasePageId: current.databasePageId,
      activeViewId: current.activeViewId,
      createDatabaseView: current.createDatabaseView,
      deletePage: current.deletePage,
      loadViewMeta: current.loadViewMeta,
      updatePage: current.updatePage,
      loadView: current.loadView,
      bindViewSync: current.bindViewSync,
      scheduleDeferredCleanup: current.scheduleDeferredCleanup,
      isDocumentBlock: current.isDocumentBlock,
      readOnly: current.readOnly,
      canWrite: current.canWrite,
    };
  }, []);

  const deleteOwnedViewNow = useCallback(
    async (viewId: string, databaseId: string) => {
      try {
        await deleteOwnedDatabaseView(getDeps(cleanupScope.context), { viewId, databaseId });
      } catch (error) {
        Log.warn('[Dashboard] could not delete an owned widget view', { viewId, error });
      }
    },
    [cleanupScope, getDeps]
  );

  const queue = useMemo(
    () =>
      new OwnedViewDeletionQueue({
        dashboardViewId,
        isReferenced: (viewId) => isShownByDashboard(getDatabaseFromDoc(latest.current.context.databaseDoc), viewId),
        ownerOfNow: (viewId, databaseId) => latest.current.ownerOfNow(viewId, databaseId),
        resolveOwner: async (viewId, databaseId) => {
          const deps = getDeps();
          const owner = await resolveDashboardViewOwner(deps, viewId, latest.current.getSourceDoc(databaseId));

          // Somebody else deleted it already.
          if (!owner) forgetDashboardViewCopy(deps.databaseDoc, viewId);
          return owner;
        },
        deleteView: (viewId, databaseId) => deleteOwnedDatabaseView(getDeps(), { viewId, databaseId }),
      }),
    [dashboardViewId, getDeps]
  );

  // Closing the dashboard (or switching to another dashboard view) flushes.
  useEffect(() => () => void queue.flush(), [queue]);

  // Only this client's own rows changes queue anything, and only for writers.
  useEffect(() => {
    if (!canEdit) return;
    return observeLocalDashboardRowsChanges(hostDoc, dashboardViewId, (before, after) => queue.reconcile(before, after));
  }, [canEdit, dashboardViewId, hostDoc, queue]);

  // Once per open of a writer: sweep and repair.
  const sweptRef = useRef<string | null>(null);

  useEffect(() => {
    if (!canEdit || sweptRef.current === dashboardViewId) return;
    sweptRef.current = dashboardViewId;
    const database = getDatabaseFromDoc(hostDoc);
    const widgets = readStoredDashboardWidgets(database, dashboardViewId);
    const shown = new Set(widgets.map((widget) => widget.viewId));

    database?.get(YjsDatabaseKey.views)?.forEach((view, viewId) => {
      if (shown.has(viewId) || readDashboardOwner(null, view) !== dashboardViewId) return;
      // Only at its deadline: a collaborator's add may be about to insert it.
      queue.enqueue(viewId, hostDatabaseId, { deadlineOnly: true });
    });
    if (widgets.length === 0) return;
    // Through the docs the dashboard has open: the repair never loads a source itself.
    const deps = getDeps();
    const workspaceId = latest.current.context.workspaceId;

    if (deps.loadViewMeta && workspaceId) {
      deps.loadViewMeta = dashboardViewMetaLoader(deps.loadViewMeta, workspaceId);
    }

    void repairDashboardOwnerMarkers(deps, dashboardViewId, latest.current.getRows(), {
      getOpenDoc: (databaseId) => latest.current.getSourceDoc(databaseId),
    }).catch((error) => Log.warn('[Dashboard] could not repair the owner markers', error));
  }, [canEdit, dashboardViewId, getDeps, hostDatabaseId, hostDoc, queue]);

  const createWidgetView = useCallback(
    async (params: CreateWidgetViewParams) => {
      if (refuseOnMobile(latest.current.mobileContext, 'addWidgetView')) {
        throw new Error('Widgets are added in Edit mode');
      }

      assertDashboardViewCreationOnline();
      return createOwnedDatabaseView(getDeps(), { ...params, owner: dashboardViewId });
    },
    [dashboardViewId, getDeps]
  );

  const createDefaultWidgetView = useCallback(
    async (spec: DefaultWidgetSpecKind, baseName: string) => {
      if (refuseOnMobile(latest.current.mobileContext, 'addWidgetView')) {
        throw new Error('Widgets are added in Edit mode');
      }

      try {
        assertDashboardViewCreationOnline();
        const viewId = await createOwnedDatabaseView(getDeps(), {
          databaseId: hostDatabaseId,
          anchorViewId: dashboardViewId,
          layout: DEFAULT_WIDGET_LAYOUTS[spec],
          baseName,
          owner: dashboardViewId,
        });

        if (spec === 'chart') {
          seedNumberWidgetChart(
            latest.current.context.databaseDoc.getMap(YjsEditorKey.data_section) as YSharedRoot,
            viewId
          );
        }

        return viewId;
      } catch (error) {
        // A known pre-commit plan refusal may fall back; an acknowledged view must recover its hydration.
        if (spec === 'chart' && isInvalidSubscriptionPlanError(creationFailureReason(error))) {
          throw new DefaultWidgetPlanError(error);
        }

        throw error;
      }
    },
    [dashboardViewId, getDeps, hostDatabaseId]
  );

  const duplicatingWidget = useMemo(() => createValueStore<string | null>(null), []);

  // The copy of a dashboard keeps the ids of its widgets.
  const choiceIdOf = useCallback((widgetId: string) => JSON.stringify([dashboardViewId, widgetId]), [dashboardViewId]);
  const noteWidgetChoice = useCallback((widgetId: string) => choices.note(choiceIdOf(widgetId)), [choiceIdOf]);

  const chooseNewWidgetView = useCallback<OwnedWidgetViews['chooseNewWidgetView']>(
    (widgetId, params, { show, fail }) =>
      choices.choose(choiceIdOf(widgetId), {
        key: JSON.stringify(['new', params.databaseId, params.layout, params.baseName]),
        create: () => createWidgetView(params),
        show: (viewId) => viewId !== null && show(viewId),
        discard: (viewId) => deleteOwnedViewNow(viewId, params.databaseId),
        fail,
      }),
    [choiceIdOf, createWidgetView, deleteOwnedViewNow]
  );

  // Unmounts invalidate an in-flight pick. Server creation may still complete,
  // so the originating dashboard must clean up the copy.
  useEffect(() => {
    cleanupScope.isOpen = true;
    return () => {
      cleanupScope.isOpen = false;
    };
  }, [cleanupScope]);

  const selectWidgetView = useCallback<OwnedWidgetViews['selectWidgetView']>(
    async ({ widgetId, viewId, databaseId }, insert) => {
      const current = latest.current;
      const previous = findDashboardWidget(current.getRows(), widgetId)?.widget;

      if (!current.canEdit || current.mobileContext || (!insert && !previous)) return;
      if (previous?.viewId === viewId && previous.databaseId === databaseId) {
        choices.note(choiceIdOf(widgetId));
        return;
      }

      await choices.choose(choiceIdOf(widgetId), {
        key: JSON.stringify(['copy', databaseId, viewId]),
        create: async () => {
          assertDashboardViewCreationOnline();
          return duplicateOwnedDatabaseView(getDeps(), {
            widgetId,
            sourceViewId: viewId,
            databaseId,
            owner: dashboardViewId,
          }).catch((error) => {
            // In a database that this person cannot change, the widget shows the picked view itself.
            if (isCreationForbidden(error)) return null;
            throw error;
          });
        },
        show: (copyId) => {
          if (!cleanupScope.isOpen || !latest.current.canEdit || latest.current.mobileContext) return false;
          const shownId = copyId ?? viewId;

          return insert ? insert(shownId) : latest.current.updateRows((rows) => {
            const target = findDashboardWidget(rows, widgetId)?.widget;

            if (!target || target.viewId !== previous?.viewId || target.databaseId !== previous.databaseId) return rows;
            return replaceDashboardWidgetView(rows, widgetId, shownId, databaseId);
          });
        },
        discard: (copyId) => deleteOwnedViewNow(copyId, databaseId),
        fail: (error) => {
          Log.warn('[Dashboard] could not copy the selected widget view', error);
          toastWidgetViewFailure(error, current.t);
        },
      });
    },
    [choiceIdOf, cleanupScope, dashboardViewId, deleteOwnedViewNow, getDeps]
  );

  const chooseDatabase = useSelectWidgetDatabase({
    dashboardViewId,
    latest,
    scope: cleanupScope,
    getDeps,
    noteWidgetChoice,
    deleteOwnedViewNow,
  });
  const selectWidgetDatabase = useCallback(
    (choice: WidgetDatabaseChoice) => choices.track(choiceIdOf(choice.widgetId), chooseDatabase(choice)),
    [choiceIdOf, chooseDatabase]
  );
  const isChoosing = useCallback((widgetId: string) => choices.isRunning(choiceIdOf(widgetId)), [choiceIdOf]);

  useForeignViewCopies({ scope: cleanupScope, isEditing, latest, queue, isChoosing, getDeps, deleteOwnedViewNow });

  const duplicateWidget = useCallback(
    async (widgetId: string) => {
      const { t: translate, mobileContext: mobile } = latest.current;

      if (duplicatingWidget.get() === widgetId || refuseOnMobile(mobile, 'duplicateWidget')) return;
      const rows = latest.current.getRows();
      const location = findDashboardWidget(rows, widgetId);

      if (!location || !canDuplicateWidget(rows, widgetId)) return;

      const { viewId, databaseId } = location.widget;
      const deps = getDeps();

      try {
        assertDashboardViewCreationOnline();
        const decision = confirmViewCreation();

        if (typeof decision === 'boolean' ? !decision : !(await decision)) return;
        if (!findDashboardWidget(latest.current.getRows(), widgetId)) return;
        duplicatingWidget.set(widgetId);
        const meta = await deps.loadViewMeta?.(viewId).catch(() => null);
        const doc = databaseId === hostDatabaseId ? deps.databaseDoc : latest.current.getSourceDoc(databaseId);
        const collabName = getDatabaseFromDoc(doc)?.get(YjsDatabaseKey.views)?.get(viewId)?.get(YjsDatabaseKey.name);
        const sourceName = (meta?.name || (typeof collabName === 'string' ? collabName : '') || '').trim();
        const copyId = await duplicateOwnedDatabaseView(deps, {
          sourceViewId: viewId,
          databaseId,
          owner: dashboardViewId,
          name: sourceName,
          numbered: true,
        });
        const written = latest.current.updateRows((current) =>
          duplicateDashboardWidget(current, widgetId, { viewId: copyId, databaseId })
        );

        if (!written) {
          // A concurrent edit removed the source widget or revoked write access.
          await deleteOwnedViewNow(copyId, databaseId);
        }
      } catch (error) {
        Log.warn('[Dashboard] could not duplicate a widget', error);
        toastWidgetViewFailure(error, translate);
      } finally {
        duplicatingWidget.set(null);
      }
    },
    [confirmViewCreation, dashboardViewId, deleteOwnedViewNow, duplicatingWidget, getDeps, hostDatabaseId]
  );

  const renameWidgetView = useCallback(
    async (widgetId: string, name: string, current?: { name: string; doc?: YDoc | null }) => {
      const trimmed = name.trim();

      if (
        !trimmed ||
        trimmed === current?.name.trim() ||
        refuseOnMobile(latest.current.mobileContext, 'renameWidgetView')
      ) {
        return false;
      }

      const widget = findDashboardWidget(latest.current.getRows(), widgetId)?.widget;

      if (!widget) return false;
      const deps = getDeps();

      if (widget.databaseId === hostDatabaseId) {
        // As a tab rename: the folder page, then the collab name (not an undo step).
        await deps.updatePage?.(widget.viewId, { name: trimmed });
        await renameDatabaseViewInDoc({ doc: deps.databaseDoc, viewId: widget.viewId, name: trimmed });
        return true;
      }

      const doc = current?.doc ?? latest.current.getSourceDoc(widget.databaseId);
      const renamed = doc
        ? await renameDatabaseViewInDoc({ doc, viewId: widget.viewId, name: trimmed, updatePage: deps.updatePage })
        : false;

      // The collab name already matched (or the doc is not open): the folder page still takes it.
      if (!renamed) await deps.updatePage?.(widget.viewId, { name: trimmed });
      return true;
    },
    [getDeps, hostDatabaseId]
  );

  const enqueueOwnedViewDeletion = useCallback(
    (viewId: string, databaseId: string) => queue.enqueue(viewId, databaseId),
    [queue]
  );
  const flushOwnedViews = useCallback(() => queue.flush(), [queue]);

  return useMemo<OwnedWidgetViews>(
    () => ({
      createWidgetView,
      noteWidgetChoice,
      chooseNewWidgetView,
      selectWidgetView,
      selectWidgetDatabase,
      createDefaultWidgetView,
      duplicateWidget,
      renameWidgetView,
      deleteOwnedViewNow,
      enqueueOwnedViewDeletion,
      flushOwnedViews,
      duplicatingWidget,
    }),
    [
      createDefaultWidgetView,
      createWidgetView,
      noteWidgetChoice,
      chooseNewWidgetView,
      selectWidgetView,
      selectWidgetDatabase,
      deleteOwnedViewNow,
      duplicateWidget,
      duplicatingWidget,
      enqueueOwnedViewDeletion,
      flushOwnedViews,
      renameWidgetView,
    ]
  );
}
