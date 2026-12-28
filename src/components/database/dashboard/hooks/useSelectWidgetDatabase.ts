import { TFunction } from 'i18next';
import { useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';

import { AtomicCreationPendingError } from '@/application/atomic-creation';
import { findDashboardWidget, replaceDashboardWidgetView } from '@/application/database-yjs/dashboard-layout';
import { DashboardOwnedViewDeps } from '@/application/database-yjs/dashboard-owned-view-ops';
import {
  createReplacementWidgetView,
  readWidgetViewKind,
  WidgetViewKind,
} from '@/application/database-yjs/dashboard-replacement-view';
import { DashboardRow, DashboardWidget } from '@/application/database-yjs/dashboard.type';
import { getDatabaseFromDoc } from '@/application/database-yjs/database-view-doc-ops';
import { readErrorIdentity } from '@/application/errors/error-message';
import { YDoc } from '@/application/types';
import { getErrorMessage } from '@/utils/errors';
import { Log } from '@/utils/log';

import { NEW_VIEW_LAYOUT_LABELS } from '../add-widget/picker-sections';

/** A database that a widget is to show. */
export interface WidgetDatabaseChoice {
  widgetId: string;
  databaseId: string;
  /** A view of that database. */
  viewId: string;
  /** The page of that database, if it has one: the new view goes there. */
  containerViewId?: string;
}

/** The dashboard as it is at the moment. */
interface DashboardState {
  canEdit: boolean;
  mobileContext: boolean;
  getRows: () => DashboardRow[];
  updateRows: (updater: (rows: DashboardRow[]) => DashboardRow[]) => boolean;
  getSourceDoc: (databaseId: string) => YDoc | undefined;
  t: TFunction;
}

interface DashboardServices {
  dashboardViewId: string;
  latest: { readonly current: DashboardState };
  getDeps: () => DashboardOwnedViewDeps;
  deleteOwnedViewNow: (viewId: string, databaseId: string) => Promise<void>;
}

interface UseSelectWidgetDatabaseOptions extends DashboardServices {
  /** Another object as soon as the hook serves another dashboard. */
  scope: object;
  /** Note a choice for a widget. The result tells whether it is still the newest one. */
  noteWidgetChoice: (widgetId: string) => () => boolean;
}

/** A choice whose view is being created. */
interface PendingChoice {
  choice: WidgetDatabaseChoice;
  /** What the new view keeps of the old one. */
  kind: WidgetViewKind | null;
  /** What the widget shows until then. */
  previous: DashboardWidget;
  isNewest: () => boolean;
}

/** Whether the widget can still get the view that is created for it. */
function canShow({ canEdit, mobileContext, getRows }: DashboardState, { previous, isNewest }: PendingChoice) {
  const widget = findDashboardWidget(getRows(), previous.id)?.widget;

  return (
    canEdit &&
    !mobileContext &&
    isNewest() &&
    widget?.viewId === previous.viewId &&
    widget.databaseId === previous.databaseId
  );
}

/** The answer of the server, if it refused the view. After any other failure the creation can still be finished. */
function failureReason(error: unknown): unknown {
  const answer = error instanceof AtomicCreationPendingError && !error.committed ? error.cause : undefined;

  return readErrorIdentity(answer).sourceDomain === 'appflowy.server' ? answer : error;
}

/**
 * Create the view of a choice, and show it or delete it. A choice is pending
 * until `end`, or until the dashboard is closed.
 */
async function createAndShow(
  { dashboardViewId, latest, getDeps, deleteOwnedViewNow }: DashboardServices,
  pending: PendingChoice,
  { isPending, end }: { isPending: () => boolean; end: () => void }
) {
  const { choice, kind } = pending;
  const { widgetId, databaseId } = choice;
  const { t } = latest.current;
  const isWanted = () => isPending() && canShow(latest.current, pending);

  try {
    if (!kind) throw new Error('The view of the widget is not open');
    const label = NEW_VIEW_LAYOUT_LABELS[kind.layout];
    const viewId = await createReplacementWidgetView(getDeps(), {
      ...choice,
      kind,
      isWanted,
      owner: dashboardViewId,
      baseName: t(label.key, { defaultValue: label.defaultValue }),
    });

    if (viewId === null) return;
    const isShown =
      isWanted() && latest.current.updateRows((rows) => replaceDashboardWidgetView(rows, widgetId, viewId, databaseId));

    // The same choice needs another view from now on.
    end();
    if (!isShown) await deleteOwnedViewNow(viewId, databaseId);
  } catch (error) {
    Log.warn('[Dashboard] could not show another database in a widget', error);
    if (!isWanted()) return;
    toast.error(
      getErrorMessage(
        failureReason(error),
        t('dashboard.picker.createFailed', { defaultValue: 'Could not create the view' })
      )
    );
  } finally {
    end();
  }
}

/**
 * Show another database in a widget: create a view of it that the dashboard
 * owns, with the layout that the widget has now, and put it in the place of the
 * old view (one undo step). Only the newest choice counts, and only as long as
 * the widget still shows the old view. A view that comes too late is deleted.
 */
export function useSelectWidgetDatabase({
  dashboardViewId,
  latest,
  scope,
  getDeps,
  noteWidgetChoice,
  deleteOwnedViewNow,
}: UseSelectWidgetDatabaseOptions): (choice: WidgetDatabaseChoice) => Promise<void> {
  const pendingChoices = useRef(new Map<string, PendingChoice>()).current;

  // A closed dashboard shows nothing any more.
  useEffect(() => () => pendingChoices.clear(), [pendingChoices, scope]);

  return useCallback(
    async (choice) => {
      const { widgetId, databaseId } = choice;
      const { canEdit, mobileContext, getRows, getSourceDoc } = latest.current;
      const previous = findDashboardWidget(getRows(), widgetId)?.widget;

      if (!canEdit || mobileContext || !previous) return;
      const isNewest = noteWidgetChoice(widgetId);

      // The widget keeps its view. One that is still being created is not wanted any more.
      if (previous.databaseId === databaseId) return;
      const kind = readWidgetViewKind(getDatabaseFromDoc(getSourceDoc(previous.databaseId)), previous.viewId);
      const key = JSON.stringify([widgetId, databaseId, kind]);
      const running = pendingChoices.get(key);

      // Chosen once more: its view is on the way already.
      if (running) {
        Object.assign(running, { previous, isNewest });
        return;
      }

      const pending: PendingChoice = { choice, kind, previous, isNewest };
      const isPending = () => pendingChoices.get(key) === pending;
      const end = () => {
        if (isPending()) pendingChoices.delete(key);
      };

      pendingChoices.set(key, pending);
      await createAndShow({ dashboardViewId, latest, getDeps, deleteOwnedViewNow }, pending, { isPending, end });
    },
    [dashboardViewId, deleteOwnedViewNow, getDeps, latest, noteWidgetChoice, pendingChoices]
  );
}
