import { DashboardViewCopies, DashboardViewCopiesHost } from '@/application/database-yjs/dashboard-view-copies';
import { DashboardWidget } from '@/application/database-yjs/dashboard.type';
import { Log } from '@/utils/log';

/** What the copies need from the open dashboard. */
export interface ForeignViewServices extends DashboardViewCopiesHost {
  dashboardViewId: string;
  isOpen: () => boolean;
  /** Every stored widget, read now. */
  getWidgets: () => DashboardWidget[];
  /** The owner of a view as known right now, without a request. */
  ownerOfNow: (viewId: string, databaseId: string) => string | null;
  resolveOwner: (widget: DashboardWidget) => Promise<string | null>;
  /** Whether another view is being made for the widget, because somebody chose it here. */
  isChoosing: (widgetId: string) => boolean;
  copyView: (widget: DashboardWidget) => Promise<string>;
  /** Delete a copy that the server makes although its request failed. */
  abandonCopy: (widget: DashboardWidget, error: unknown) => Promise<void>;
  deleteView: (viewId: string, databaseId: string) => Promise<void>;
}

/** The last run of each dashboard. A document can show the same dashboard twice. */
const runs = new WeakMap<DashboardViewCopies, Promise<void>>();

/**
 * A copied page still shows the views that its original dashboard owns in databases that were not copied with it. The
 * original deletes them with its own widgets, so each of these widgets gets its own copy, one after the other. A copy
 * that fails is made in a later run.
 */
export function copyForeignViews(copies: DashboardViewCopies, services: ForeignViewServices): Promise<void> {
  const run = (runs.get(copies) ?? Promise.resolve())
    .then(() => copyAll(copies, services))
    .catch((error) => Log.warn('[Dashboard] could not copy the views of the original dashboard', error));

  runs.set(copies, run);
  return run;
}

async function copyAll(copies: DashboardViewCopies, services: ForeignViewServices) {
  copies.resume(services);
  const { dashboardViewId } = services;
  const widgets = services
    .getWidgets()
    .filter(({ viewId, databaseId }) => services.ownerOfNow(viewId, databaseId) !== dashboardViewId);
  const owners = await Promise.all(widgets.map((widget) => services.resolveOwner(widget)));

  for (const [index, widget] of widgets.entries()) {
    const owner = owners[index];

    if (!owner || owner === dashboardViewId) continue;
    try {
      await copyForWidget(copies, services, widget);
    } catch (error) {
      Log.warn('[Dashboard] could not copy a view of the original dashboard', { widgetId: widget.id, error });
    }
  }
}

async function copyForWidget(copies: DashboardViewCopies, services: ForeignViewServices, widget: DashboardWidget) {
  const { id: widgetId, viewId: sourceViewId, databaseId } = widget;
  const isWanted = () =>
    services.isOpen() &&
    services.canWrite() &&
    !services.isChoosing(widgetId) &&
    // The original was deleted meanwhile, and this dashboard took the view over.
    services.ownerOfNow(sourceViewId, databaseId) !== services.dashboardViewId &&
    services.getWidgets().some((current) => current.id === widgetId && current.viewId === sourceViewId);

  if (!isWanted()) return;
  const viewId = await services.copyView(widget).catch(async (error) => {
    // The next run asks for the same copy, but only if the widget still needs it.
    if (!isWanted()) await services.abandonCopy(widget, error);
    throw error;
  });
  let isShown = false;

  try {
    isShown = isWanted() && copies.show({ widgetId, databaseId, sourceViewId, viewId }, services);
  } finally {
    if (!isShown) await services.deleteView(viewId, databaseId);
  }
}
