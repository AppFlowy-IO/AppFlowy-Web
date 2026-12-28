import * as Y from 'yjs';

import { isStoredWidget, parseStoredRows, sameDashboardRows, storedWidgetId } from './dashboard-layout';
import { isPlainRecord } from './layout-codec';

/** The rows with other views in some widgets, or the same rows if no widget gets another one. */
export function replaceStoredViews(
  rows: unknown[],
  findView: (widgetId: string, viewId: string) => string | undefined
): unknown[] {
  let changed = false;
  const next = rows.map((row, rowIndex) => {
    if (!isPlainRecord(row) || !Array.isArray(row.widgets)) return row;
    const widgets = row.widgets.map((widget: unknown, index) => {
      const viewId = isStoredWidget(widget) && findView(storedWidgetId(widget, rowIndex, index), widget.view_id);

      if (!viewId) return widget;
      changed = true;
      return { ...(widget as Record<string, unknown>), view_id: viewId };
    });

    return { ...row, widgets };
  });

  return changed ? next : rows;
}

/** The rows of a Yjs item. If it was replaced, they can be read until the transaction ends. */
function readRows({ content }: Y.Item): unknown[] | undefined {
  const rows: unknown = content.getContent().slice(-1)[0];

  return Array.isArray(rows) ? rows : undefined;
}

const sameRows = (rows: unknown[], others: unknown[]) =>
  sameDashboardRows(parseStoredRows(rows), parseStoredRows(others));

/** The view of each widget before and after a change, or undefined if anything but views changed. */
function findChangedViews(before: unknown[], after: unknown[]): Map<string, { from: string; to: string }> | undefined {
  const old = parseStoredRows(before);
  const views = new Map<string, { from: string; to: string }>();
  const withOldViews = parseStoredRows(after).map((row, rowIndex) => ({
    ...row,
    widgets: row.widgets.map((widget, index) => {
      const from = old[rowIndex]?.widgets[index]?.viewId ?? '';

      if (from !== widget.viewId) views.set(widget.id, { from, to: widget.viewId });
      return { ...widget, viewId: from };
    }),
  }));

  return sameDashboardRows(old, withOldViews) ? views : undefined;
}

const idKey = ({ client, clock }: Y.ID) => `${client}:${clock}`;

/** Yjs joins the items of rows that were replaced. */
const hasId = (item: Y.Item, { client, clock }: Y.ID) =>
  item.id.client === client && item.id.clock <= clock && item.lastId.clock >= clock;
const isNewIn = ({ beforeState }: Y.Transaction, { lastId }: Y.Item) =>
  lastId.clock >= (beforeState.get(lastId.client) ?? 0);

/**
 * Whether the view that our rows show in a widget gives way, because in the rows of somebody else another view took
 * the place of `from`.
 */
type GivesWay = (widgetId: string, viewId: string, from: string) => boolean;

/**
 * Rows that this app stored by itself, since a person stored the ones before them. Somebody else can store rows at the
 * same moment. Yjs keeps only one of the two, and nobody asked for ours. So these rows take in what the others stored.
 */
export class OwnDashboardRows {
  /** What the rows should be by now. */
  rows: unknown[];

  /** The rows of the person before ours. */
  private readonly base: Y.ID;

  private last: Y.ID;

  /**
   * Our last rows, if another app put its copies on top of them. That app looks after everything that came later, but
   * it does not know what our rows hide: changes of people that arrive late.
   */
  private covered: Y.ID | null = null;

  /** Everything that was stored since `base`. */
  private readonly known = new Map<string, unknown[]>();

  constructor(before: Y.Item, rows: unknown[], private readonly givesWay: GivesWay) {
    this.rows = rows;
    this.base = this.last = before.lastId;
    this.known.set(idKey(this.base), rows);
  }

  /** The app has just stored these rows. */
  store({ lastId }: Y.Item, rows: unknown[]) {
    this.rows = rows;
    this.last = lastId;
    this.covered = null;
    this.known.set(idKey(lastId), rows);
  }

  /**
   * Take in what others stored at the same time. False if there is nothing to take in, because the rows of a person are
   * the ones that Yjs kept.
   */
  include(current: Y.Item, transaction: Y.Transaction): boolean {
    // A person's change, or what we just stored.
    if (transaction.local) return hasId(current, this.last);
    const { covered } = this;
    const items: Y.Item[] = [];
    let isOurJob = !covered;

    for (let item: Y.Item | null = current; item && !hasId(item, this.base); item = item.left) {
      isOurJob ||= covered !== null && hasId(item, covered);
      if (isNewIn(transaction, item) && (isOurJob || item === current)) items.unshift(item);
    }

    const isOnlyViews = items.map((item) => this.includeItem(item)).pop();
    const rows = readRows(current);

    if (hasId(current, this.last)) return true;
    const isOnTop = isOnlyViews && Y.compareIDs(current.origin, this.last);

    if (!rows || (covered && !isOnTop)) return false;
    if (!sameRows(this.rows, rows)) return true;
    if (!isOnTop) return false;
    const ours = covered ?? this.last;

    this.store(current, rows);
    this.covered = ours;
    return true;
  }

  /**
   * The rows of another person count. But the other app stores copies by itself, too, and it can put them into rows that
   * are old by now. So of rows that differ only in views, only these views count. True for such rows.
   */
  private includeItem(item: Y.Item): boolean {
    const rows = readRows(item);
    const before = item.origin && this.known.get(idKey(item.origin));

    // Yjs drops what was replaced already when it was sent.
    if (!rows) return false;
    this.known.set(idKey(item.lastId), rows);
    const views = before && findChangedViews(before, rows);

    this.rows = views
      ? replaceStoredViews(this.rows, (widgetId, viewId) => {
          const { from, to } = views.get(widgetId) ?? {};

          return from && this.givesWay(widgetId, viewId, from) ? to : undefined;
        })
      : rows;
    return views !== undefined;
  }
}
