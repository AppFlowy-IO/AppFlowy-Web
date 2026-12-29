import * as Y from 'yjs';

import { YDatabaseDashboardLayoutSetting, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import { DASHBOARD_LAYOUT_ORIGIN, readStoredDashboardWidgets, touchesDashboardSetting } from './dashboard-layout';
import { OwnDashboardRows, replaceStoredViews } from './dashboard-own-rows';
import { DASHBOARD_LAYOUT_KEY } from './dashboard.type';
import { getDatabaseFromDoc } from './database-view-doc-ops';
import { toPlainValue } from './layout-codec';

/** A view of a copied dashboard that takes the place of a view of the original. */
export interface DashboardViewCopy {
  widgetId: string;
  databaseId: string;
  /** The view of the original dashboard. */
  sourceViewId: string;
  viewId: string;
}

/** The open dashboard. It is still asked after it was closed, as long as its document is open. */
export interface DashboardViewCopiesHost {
  canWrite: () => boolean;
  /** The dashboard does not show a copy any more, or shows it again. */
  onShownChange: (copy: DashboardViewCopy, isShown: boolean) => void;
}

const copyKey = (widgetId: string, sourceViewId: string) => JSON.stringify([widgetId, sourceViewId]);

function getSetting(doc: YDoc, dashboardViewId: string): YDatabaseDashboardLayoutSetting | undefined {
  const view = getDatabaseFromDoc(doc)?.get(YjsDatabaseKey.views)?.get(dashboardViewId);

  return view?.get(YjsDatabaseKey.layout_settings)?.get(DASHBOARD_LAYOUT_KEY);
}

/**
 * The views that a copied dashboard got for its widgets. The app stores them in the rows by itself, so this is no undo
 * step. The rows are one value, and as long as the document is open two things can happen:
 * - Undo, Redo or older rows of somebody else bring a view of the original back. Its copy takes the place again.
 * - Somebody else stores rows at the same moment. Yjs keeps only one of the two, and nobody asked for ours. If it kept
 *   ours, the other ones are stored again, with the copies in them.
 */
export class DashboardViewCopies {
  private readonly copies = new Map<string, DashboardViewCopy>();

  private readonly shown = new Set<DashboardViewCopy>();

  private host: DashboardViewCopiesHost | null = null;

  private isObserving = false;

  /** Set as long as nobody else stored newer rows. */
  private own: OwnDashboardRows | null = null;

  constructor(private readonly doc: YDoc, private readonly dashboardViewId: string) {}

  /** Show a copy in its widget. False if that is not possible any more, so nobody needs the copy. */
  show(copy: DashboardViewCopy, host: DashboardViewCopiesHost): boolean {
    this.host = host;
    this.copies.set(copyKey(copy.widgetId, copy.sourceViewId), copy);
    if (!this.isObserving) this.doc.getMap(YjsEditorKey.data_section).observeDeep(this.handleChange);
    this.isObserving = true;
    this.storeCopies();
    return this.shown.has(copy);
  }

  /** The dashboard was opened again: the copies that it has already need not be made once more. */
  resume(host: DashboardViewCopiesHost) {
    if (this.copies.size === 0) return;
    this.host = host;
    this.storeCopies();
  }

  /** The view is deleted, so it takes the place of no other one. */
  forget(viewId: string) {
    this.copies.forEach((copy, key) => {
      if (copy.viewId !== viewId) return;
      this.copies.delete(key);
      this.shown.delete(copy);
    });
  }

  private readonly handleChange: Parameters<Y.Map<unknown>['observeDeep']>[0] = (events, transaction) => {
    if (!touchesDashboardSetting(events, this.dashboardViewId)) return;
    const current = getSetting(this.doc, this.dashboardViewId)?._map.get(YjsDatabaseKey.dashboard_rows);

    if (!current || !this.own?.include(current, transaction)) this.own = null;
    this.storeCopies();
  };

  private storeCopies() {
    const setting = getSetting(this.doc, this.dashboardViewId);
    const stored = toPlainValue(setting?.get(YjsDatabaseKey.dashboard_rows));
    const canWrite = this.host?.canWrite();

    // It is too late for other rows when the access comes back: their views can be deleted by then.
    if (!canWrite) this.own = null;
    if (setting && Array.isArray(stored) && canWrite) {
      const rows = this.own?.rows ?? stored;
      const next = replaceStoredViews(rows, (widgetId, viewId) => this.findCopy(widgetId, viewId));

      if (next !== stored) this.write(setting, stored, next);
    }

    this.reportShown();
  }

  /** Only people choose another view instead of one of our copies, so that always counts. */
  private readonly givesWay = (widgetId: string, viewId: string, from: string) =>
    [from, this.findCopy(widgetId, from)].includes(viewId) ||
    Array.from(this.copies.values()).some((copy) => copy.viewId === from);

  private findCopy(widgetId: string, sourceViewId: string) {
    return this.copies.get(copyKey(widgetId, sourceViewId))?.viewId;
  }

  private write(setting: YDatabaseDashboardLayoutSetting, stored: unknown[], rows: unknown[]) {
    const readItem = () => setting._map.get(YjsDatabaseKey.dashboard_rows) as Y.Item;

    this.doc.transact(() => {
      const own = (this.own ??= new OwnDashboardRows(readItem(), stored, this.givesWay));

      setting.set(YjsDatabaseKey.dashboard_rows, rows);
      own.store(readItem(), rows);
    }, DASHBOARD_LAYOUT_ORIGIN.ownViews);
  }

  private reportShown() {
    const database = getDatabaseFromDoc(this.doc);

    // A deleted dashboard leaves its views in other databases alone: a copy of its page can show them, too.
    if (!database?.get(YjsDatabaseKey.views)?.has(this.dashboardViewId)) return;
    const widgets = readStoredDashboardWidgets(database, this.dashboardViewId);
    const viewIds = new Set(widgets.map((widget) => widget.viewId));

    this.copies.forEach((copy) => {
      const isShown = viewIds.has(copy.viewId);

      if (isShown === this.shown.has(copy)) return;
      if (isShown) this.shown.add(copy);
      else this.shown.delete(copy);
      this.host?.onShownChange(copy, isShown);
    });
  }
}

/** By document, as the undo history: a dashboard that is closed and opened again finds its copies. */
const copiesByDoc = new WeakMap<YDoc, Map<string, DashboardViewCopies>>();

export function getDashboardViewCopies(doc: YDoc, dashboardViewId: string): DashboardViewCopies {
  const dashboards = copiesByDoc.get(doc) ?? new Map<string, DashboardViewCopies>();
  const copies = dashboards.get(dashboardViewId) ?? new DashboardViewCopies(doc, dashboardViewId);

  copiesByDoc.set(doc, dashboards.set(dashboardViewId, copies));
  return copies;
}

/** Call it when a view is deleted, so that Undo does not bring it back in the place of another one. */
export function forgetDashboardViewCopy(doc: YDoc, viewId: string) {
  copiesByDoc.get(doc)?.forEach((copies) => copies.forget(viewId));
}
