import { DatabaseViewLayout, YDatabase, YjsDatabaseKey, YjsEditorKey, YSharedRoot } from '@/application/types';
import { assertDashboardViewCreationOnline } from '@/application/view-online-policy';

import { ChartType } from './chart.type';
import { createOwnedDefaultDatabaseView } from './creation/create-owned-view';
import {
  anchoredDeps,
  createDatabaseDocCache,
  DashboardOwnedViewDeps,
  folderNamesAround,
} from './dashboard-owned-view-ops';
import { collectDatabaseViewNames, nextViewName } from './dashboard-owned-views';
import { readChartType, seedChartType } from './dashboard-widget-seed';

/**
 * What a widget keeps when it shows another database. The filters, the sorts and
 * the other settings of its old view can name properties of the old database.
 */
export interface WidgetViewKind {
  layout: DatabaseViewLayout;
  /** Of a chart. */
  chartType?: ChartType;
}

export function readWidgetViewKind(database: YDatabase | undefined, viewId: string): WidgetViewKind | null {
  const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
  const layout = Number(view?.get(YjsDatabaseKey.layout));

  if (!view || !Number.isInteger(layout)) return null;
  return layout === DatabaseViewLayout.Chart ? { layout, chartType: readChartType(view) } : { layout };
}

export interface CreateReplacementWidgetViewParams {
  widgetId: string;
  /** The dashboard that owns the new view. */
  owner: string;
  databaseId: string;
  /** A view of that database. */
  viewId: string;
  /** The page of that database, if it has one. */
  containerViewId?: string;
  kind: WidgetViewKind;
  /** The name before numbering: "Board", then "Board (1)". */
  baseName: string;
  /** Asked right before the view is created. */
  isWanted: () => boolean;
}

/**
 * Create a view of a database for a widget that showed another one. The new
 * view goes to the page of its database: a view of the database can also be in
 * a document that has nothing to do with the dashboard, and a new view next to
 * that one would be deleted together with the document. Without a page, the new
 * view goes next to `viewId`. Resolves to `null`, and creates nothing, if the
 * view is not wanted any more.
 */
export async function createReplacementWidgetView(
  deps: DashboardOwnedViewDeps,
  { widgetId, owner, databaseId, viewId, containerViewId, kind, baseName, isWanted }: CreateReplacementWidgetViewParams
): Promise<string | null> {
  assertDashboardViewCreationOnline();
  const docs = createDatabaseDocCache(deps);
  const anchorViewId = containerViewId ?? viewId;

  try {
    const opened = await docs.open(databaseId, viewId);
    const names = collectDatabaseViewNames(opened.database, await folderNamesAround(deps, anchorViewId));

    if (!isWanted()) return null;
    const createdId = await createOwnedDefaultDatabaseView(anchoredDeps(deps, opened, anchorViewId), {
      anchorViewId,
      databaseId,
      owner,
      layout: kind.layout,
      name: nextViewName(baseName, names),
      recoveryKey: JSON.stringify(['dashboard-source', owner, widgetId, kind]),
    });

    if (kind.chartType !== undefined) {
      seedChartType(opened.doc.getMap(YjsEditorKey.data_section) as YSharedRoot, createdId, kind.chartType);
    }

    await docs.flush();
    return createdId;
  } finally {
    docs.release();
  }
}
