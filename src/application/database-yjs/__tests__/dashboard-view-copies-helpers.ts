import * as Y from 'yjs';

import { YDatabase, YDatabaseView, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import {
  addDashboardWidget,
  createDashboardWidget,
  readDashboardLayoutSetting,
  removeDashboardWidget,
  replaceDashboardWidgetView,
  updateDashboardLayoutSetting,
} from '../dashboard-layout';
import { DashboardViewCopy, getDashboardViewCopies } from '../dashboard-view-copies';
import { DASHBOARD_LAYOUT_KEY, DashboardRow } from '../dashboard.type';
import { runDatabaseAction } from '../history';

/**
 * A copied dashboard shows the views of the original (`theirs-1`, `theirs-2`) until it has its own ones (`own-1`,
 * `own-2`). The rows are one value: of two people who store them at the same moment, the one with the higher client id
 * wins.
 */

export const DASHBOARD = 'copied-dashboard';
export const TASKS = 'tasks';
const ROWS_ACTION = { type: 'database.updateDashboardSetting' };

export const databaseOf = (doc: YDoc) => doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
export const viewOf = (doc: YDoc) => databaseOf(doc).get(YjsDatabaseKey.views).get(DASHBOARD);
export const rowsOf = (doc: YDoc) => readDashboardLayoutSetting(databaseOf(doc), DASHBOARD).rows;
export const viewIds = (doc: YDoc) => rowsOf(doc).flatMap((row) => row.widgets.map((widget) => widget.viewId));
export const settingOf = (doc: YDoc) =>
  viewOf(doc).get(YjsDatabaseKey.layout_settings)?.get(DASHBOARD_LAYOUT_KEY) as Y.Map<unknown>;

export function openCopy(clientId = 1, ids = ['1', '2']) {
  const doc = new Y.Doc() as unknown as YDoc;
  const database = new Y.Map() as YDatabase;
  const views = new Y.Map<YDatabaseView>();
  const view = new Y.Map() as YDatabaseView;

  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  database.set(YjsDatabaseKey.id, 'host');
  database.set(YjsDatabaseKey.views, views as never);
  views.set(DASHBOARD, view);
  doc.transact(() => updateDashboardLayoutSetting(view, {
    rows: ids.map((id) => ({
      id: `r${id}`, height: 360, widgets: [{ id: `w${id}`, viewId: `theirs-${id}`, databaseId: TASKS, width: 12 }],
    })),
  }), 'seed');
  doc.clientID = clientId;
  return doc;
}

/** The same dashboard in the app of somebody else. */
export function openForSomebodyElse(doc: YDoc, clientId: number) {
  const other = new Y.Doc() as unknown as YDoc;

  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc), 'remote');
  other.clientID = clientId;
  return other;
}

/** What each of them stored arrives at the other one. */
export function sync(one: YDoc, two: YDoc) {
  const toOne = Y.encodeStateAsUpdate(two, Y.encodeStateVector(one));
  const toTwo = Y.encodeStateAsUpdate(one, Y.encodeStateVector(two));

  Y.applyUpdate(one, toOne, 'remote');
  Y.applyUpdate(two, toTwo, 'remote');
}

/** What somebody stores from now on. Each change can arrive on its own. */
export function recordChanges(doc: YDoc) {
  const changes: Uint8Array[] = [];

  doc.on('update', (update: Uint8Array, _origin: unknown, _doc: Y.Doc, { local }: Y.Transaction) => {
    if (local) changes.push(update);
  });
  return changes;
}

export const deliver = (to: YDoc, changes: Uint8Array[], count = changes.length) =>
  changes.splice(0, count).forEach((update) => Y.applyUpdate(to, update, 'remote'));

export function change(doc: YDoc, update: (rows: DashboardRow[]) => DashboardRow[]) {
  runDatabaseAction(doc, ROWS_ACTION, () => {
    updateDashboardLayoutSetting(viewOf(doc), { rows: update(rowsOf(doc)) });
  });
}

export const add = (viewId: string) => (rows: DashboardRow[]) =>
  addDashboardWidget(rows, createDashboardWidget(viewId, TASKS, 12, `w-${viewId}`), { type: 'new_row' });
export const remove = (widgetId: string) => (rows: DashboardRow[]) => removeDashboardWidget(rows, widgetId);
export const pick = (widgetId: string, viewId: string) => (rows: DashboardRow[]) =>
  replaceDashboardWidgetView(rows, widgetId, viewId, TASKS);

export const copyOf = (id: string): DashboardViewCopy => ({
  widgetId: `w${id}`, databaseId: TASKS, sourceViewId: `theirs-${id}`, viewId: `own-${id}`,
});

export function hostOf(doc: YDoc) {
  const host = { canWrite: jest.fn(() => true), onShownChange: jest.fn() };
  const copies = getDashboardViewCopies(doc, DASHBOARD);

  return { host, copies, show: (id: string) => copies.show(copyOf(id), host) };
}

export function showOther(app: YDoc, id: string, viewId: string) {
  const { copies, host } = hostOf(app);

  copies.show({ ...copyOf(id), viewId }, host);
}
