import * as Y from 'yjs';

import { View, YDatabase, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import {
  archivedRowDocument,
  captureArchiveRows,
  captureDatabaseArchive,
  copyArchivedView,
  databaseDocument,
  FOLDER_LAYOUTS,
  linkedViewSettings,
  parseArchive,
  uuid as requireId,
} from '../creation/row-template-graph-data';
import { cloneYValue, sameLayoutValue } from '../layout-codec';
import { getRowKey } from '../row_meta';

import { makeDraftView } from './draft-layout';

import type { DatabaseContextState } from '../context';
import type { CloudRowCreationIntent } from '../creation/create-row';
import type { TemplateDatabaseArchive, TemplateDatabaseView } from '../creation/row-template-graph-types';
import type { DefaultDatabaseViewIntent } from '../creation/create-default-view';

// Identify a draft by the exact document, never by an ID copied out of an archive.
// Two editors of the same template must not share mutable state or a sync owner.
const linkedRefresh = Symbol('linked template membership');
const previews = new WeakMap<Y.Doc, DraftDatabase>();

export const templatePreview = (doc: Y.Doc) => previews.get(doc);

/** Whether the row or the database of this context exists only in the browser, so the server does not know it. */
export function isLocalDraft({
  databaseDoc,
  templateEditingRowId,
}: Pick<DatabaseContextState, 'databaseDoc' | 'templateEditingRowId'>) {
  return templateEditingRowId !== undefined || templatePreview(databaseDoc)?.linked === false;
}

export function linkedRowSource(doc: Y.Doc, viewId: string) {
  const preview = templatePreview(doc);

  return preview?.linked ? preview.linkedRowSource(viewId) : undefined;
}

// Preserve the author's sort-independent order, including the position of a
// trashed row. A restore should reveal it in place. Append only new IDs.
function syncOrders<T extends { id: string; is_deleted?: boolean }>(orders: Y.Array<T>, live: Map<string, T>) {
  const pending = new Map(live);
  let offset = 0;

  for (const current of orders.toArray()) {
    const next = pending.get(current.id);

    if (!next) {
      orders.delete(offset, 1);
      continue;
    }

    pending.delete(current.id);
    if (Boolean(next.is_deleted) !== Boolean(current.is_deleted)) {
      orders.delete(offset, 1);
      orders.insert(offset, [{ ...current, is_deleted: Boolean(next.is_deleted) }]);
    }

    offset++;
  }

  if (pending.size) orders.push([...pending.values()]);
}

// A preview may read a legacy template body and maintain reciprocal cells on
// creation. Its private field menus and row editors must never get those services.
type LinkedRowServices = Pick<DatabaseContextState, 'loadRowDocument' | 'getViewIdFromDatabaseId'>;

export class DraftDatabase {
  readonly doc: YDoc;
  readonly rows: Record<string, YDoc> = {};
  readonly id: string;
  private cached?: string;
  private closed = false;
  private readonly views: Y.Map<Y.Map<unknown>>;

  constructor(
    archive: TemplateDatabaseArchive,
    readonly parent: string,
    readonly linked: boolean,
    private changed: () => void,
    original?: string
  ) {
    // Editing the parent text can save the cached bytes without touching the grid.
    // Strip old source data before it can become either a default or a saved copy.
    const initial = linked ? linkedViewSettings(archive) : archive;

    this.cached = original && initial !== archive ? JSON.stringify(initial) : original;
    this.id = archive.database_id;
    const visible = archive.views.filter((view) => !view.is_inline);

    if (!visible.length) throw new Error('Missing template database view');
    const ids = new Map([...initial.rows, ...visible].map((item) => [String(item.id), String(item.id)]));

    this.doc = databaseDocument(
      initial,
      visible.map((view) => copyArchivedView(view, view.id, this.id)),
      this.id,
      ids
    ) as YDoc;
    const root = (this.doc as Y.Doc).getMap('data').get('database') as Y.Map<unknown>;

    this.views = root.get('views') as Y.Map<Y.Map<unknown>>;
    if (!linked)
      for (const row of archive.rows) {
        const id = requireId(row.id, 'row');

        this.watchRow(id, archivedRowDocument(row, archive.row_metas?.[id], id, this.id, ids, archive.fields) as YDoc);
      }

    this.doc.on('update', this.invalidate);
    previews.set(this.doc, this);
  }

  private readonly permissions = new Map<string, string>();
  private linkedSource?: { doc: YDoc; mounts: Map<string, Set<LinkedRowServices>>; release: () => void };

  setPermission(localId: string, sourceViewId: string) {
    this.permissions.set(localId, sourceViewId);
  }

  permission(localId: string) {
    return this.permissions.get(localId);
  }

  // Linked drafts own only their view settings. The real source owns its rows,
  // including rows added while the editor is open. Never publish these tabs.
  connectSource(doc: YDoc, viewId: string, services: LinkedRowServices = {}) {
    const database = (doc as Y.Doc).getMap('data').get('database') as Y.Map<unknown>;
    const views = database?.get('views') as Y.Map<Y.Map<unknown>>;

    if (!this.linked || this.closed || database?.get('id') !== this.id || !views?.has(viewId))
      throw new Error('Invalid linked template source');
    // Multiple blocks may share a database and even the same source view.
    // Observe the backing document once and release each mount independently.
    if (this.linkedSource && this.linkedSource.doc !== doc) throw new Error('Linked template source changed');
    const source = (this.linkedSource ??= {
      doc,
      mounts: new Map<string, Set<LinkedRowServices>>(),
      release: this.observeSource(database, views),
    });
    const handles = source.mounts.get(viewId) ?? new Set<LinkedRowServices>();
    const handle = {
      loadRowDocument: services.loadRowDocument,
      getViewIdFromDatabaseId: services.getViewIdFromDatabaseId,
    };

    handles.add(handle);
    source.mounts.set(viewId, handles);
    return () => {
      if (!handles.delete(handle) || handles.size || this.linkedSource !== source) return;
      source.mounts.delete(viewId);
      if (!source.mounts.size) this.disconnectSource();
    };
  }

  private disconnectSource = () => {
    this.linkedSource?.release();
    this.linkedSource = undefined;
  };

  private observeSource(database: Y.Map<unknown>, views: Y.Map<Y.Map<unknown>>) {
    const canonical = [...views.values()].find((view) => view.get('is_inline'));

    type RowOrder = TemplateDatabaseView['row_orders'][number];
    const membership = canonical?.get('row_orders') as Y.Array<RowOrder> | undefined;
    const fields = database.get('fields') as Y.Map<Y.Map<unknown>>;
    const target = (this.doc as Y.Doc).getMap('data').get('database') as Y.Map<unknown>;
    const previewFields = target.get('fields') as typeof fields;

    if (!membership || !fields) throw new Error('Incomplete linked template source');
    const refreshRows = () => {
      if (this.closed) return;
      const live = new Map(membership.toArray().map((row) => [row.id, row]));

      this.doc.transact(() => {
        this.views.forEach((view) => syncOrders(view.get('row_orders') as Y.Array<RowOrder>, live));
      }, linkedRefresh);
    };

    const refreshFields = () => {
      if (this.closed) return;
      const live = new Map([...fields.keys()].map((id) => [id, { id }]));

      this.doc.transact(() => {
        previewFields.forEach((_, id) => {
          if (!live.has(id)) previewFields.delete(id);
        });
        fields.forEach((field, id) => {
          // A native field may contain Yrs i64 values. Plain Y.Map.clone()
          // fails when Yjs tries to insert them into a detached preview.
          if (!sameLayoutValue(field, previewFields.get(id)))
            previewFields.set(id, cloneYValue(field) as Y.Map<unknown>);
        });
        this.views.forEach((view) => syncOrders(view.get('field_orders') as Y.Array<{ id: string }>, live));
      }, linkedRefresh);
    };

    refreshFields();
    refreshRows();
    fields.observeDeep(refreshFields);
    membership.observe(refreshRows);
    database.doc?.on('destroy', this.disconnectSource);
    return () => {
      database.doc?.off('destroy', this.disconnectSource);
      fields.unobserveDeep(refreshFields);
      membership.unobserve(refreshRows);
    };
  }

  // Pin the authorized mount before loading a template body. A replacement mount
  // must not publish a row prepared from the previous source.
  linkedRowSource(localId: string) {
    const source = this.linkedSource;
    const viewId = this.permission(localId);
    const handles = viewId && source?.mounts.get(viewId);

    if (!source || !viewId || !handles || !this.views.has(localId))
      throw new Error('Linked template source is unavailable');
    const database = source.doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
    const { version, databaseRestoreId } = source.doc;

    return {
      database,
      doc: source.doc,
      viewId,
      // Sibling blocks can independently unmount while a row is being created.
      get services(): LinkedRowServices | undefined {
        return handles.values().next().value;
      },
      assertCurrent: () => {
        if (
          this.closed ||
          this.linkedSource !== source ||
          source.doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) !== database ||
          database?.get(YjsDatabaseKey.id) !== this.id ||
          this.permission(localId) !== viewId ||
          source.mounts.get(viewId) !== handles ||
          !this.views.has(localId) ||
          !database.get(YjsDatabaseKey.views)?.has(viewId) ||
          source.doc.version !== version ||
          source.doc.databaseRestoreId !== databaseRestoreId
        )
          throw new Error('Linked template source changed');
      },
    };
  }

  linkedRowIntent(intent: CloudRowCreationIntent): CloudRowCreationIntent {
    const source = this.linkedRowSource(intent.sourceViewId);

    return {
      ...intent,
      databaseDoc: source.doc,
      sourceViewId: source.viewId,
      // The intent names a view of the draft, the page of the row names the view of the source.
      pageViewId: undefined,
      assertCurrent: () => {
        intent.assertCurrent();
        source.assertCurrent();
      },
    };
  }

  private invalidate = (_update: Uint8Array, origin: unknown) => {
    if (origin === linkedRefresh) return;
    this.cached = undefined;
    this.changed();
  };

  private watchRow(id: string, doc: YDoc) {
    this.rows[id] = doc;
    doc.on('update', this.invalidate);
  }

  row = async (key: string) => {
    const id = key.split('_rows_').pop()!;

    if (this.closed || !this.rows[id] || getRowKey(this.id, id) !== key) throw new Error('Unknown draft row');
    return this.rows[id];
  };

  get viewIds() {
    return [...this.views.keys()].filter((id) => !this.views.get(id)?.get('is_inline'));
  }

  view = (id: string): View | null => {
    const view = this.views.get(id);

    if (!view || this.closed) return null;
    return {
      view_id: id,
      name: String(view.get('name') ?? ''),
      parent_view_id: this.parent,
      layout: FOLDER_LAYOUTS[Number(view.get('layout'))],
      children: [],
      icon: null,
      is_published: false,
      is_private: true,
      extra: { database_id: this.id, is_space: false, embedded: true },
    };
  };

  // Local membership uses the prepared cells (including filters and defaults).
  // The caller discards its temporary document after the command returns.
  addRow(intent: CloudRowCreationIntent) {
    intent.assertCurrent();
    const { rowId, position, rowDoc } = intent;

    if (
      this.closed ||
      this.linked ||
      intent.databaseId !== this.id ||
      this.rows[rowId] ||
      !this.views.has(intent.sourceViewId)
    )
      throw new Error('Invalid template row owner');
    if (intent.documentState && !intent.template?.isDocumentEmpty)
      throw new Error('A draft row cannot own an external page');
    const row = new Y.Doc({ guid: rowId }) as YDoc;

    Y.applyUpdate(row, Y.encodeStateAsUpdate(rowDoc));
    this.watchRow(rowId, row);
    this.doc.transact(() => {
      this.views.forEach((view) => {
        const orders = view.get('row_orders') as Y.Array<{ id: string; height: number }>;
        const anchor = 'row_id' in position ? orders.toArray().findIndex((item) => item.id === position.row_id) : -1;
        const index =
          position.kind === 'start' ? 0 : anchor === -1 ? orders.length : anchor + Number(position.kind === 'after');

        orders.insert(index, [{ id: rowId, height: 36 }]);
      });
    });
    return rowId;
  }

  async addView(intent: DefaultDatabaseViewIntent) {
    intent.assertCurrent?.();
    if (this.closed || this.id !== intent.databaseId) throw new Error('Invalid template view owner');
    const archive = this.capture();
    const view = makeDraftView(archive, intent.layout, intent.name);
    const source = intent.sourceViewId && this.views.get(intent.sourceViewId);

    if (this.linked) {
      const canonical = [...this.views.values()].find((view) => view.get('is_inline'));

      view.row_orders = (canonical?.get('row_orders') as Y.Array<TemplateDatabaseView['row_orders'][number]>).toArray();
    }

    if (source && Number(source.get('layout')) === intent.layout) {
      const copy = source.clone() as Y.Map<unknown>;

      copy.set('id', view.id);
      copy.set('name', view.name);
      this.views.set(view.id, copy);
    } else this.insertView(view);
    return view.id;
  }

  insertView(view: TemplateDatabaseView) {
    const archive = this.capture();
    const temp = databaseDocument(
      archive,
      [view],
      this.id,
      new Map(archive.rows.map((row) => [String(row.id), String(row.id)]))
    );

    try {
      const root = temp.getMap('data').get('database') as Y.Map<unknown>;
      const views = root.get('views') as Y.Map<Y.Map<unknown>>;

      this.views.set(view.id, views.get(view.id)!.clone() as Y.Map<unknown>);
    } finally {
      temp.destroy();
    }
  }

  private capture() {
    const archive = captureDatabaseArchive(this.doc, this.id);
    const canonical = archive.views.find((view) => view.is_inline);

    // DatabaseData contains the user views. The private membership view is
    // reconstructed by each reader, and is never a visible tab.
    archive.views = archive.views
      .filter((view) => !view.is_inline)
      .map((view) => copyArchivedView(view, view.id, this.id));
    const metadata = archive.row_templates_meta;

    if (metadata) delete metadata.iid;
    // Avoid writing sidecars for the synthetic membership view into Desktop snapshots.
    if (canonical) {
      if (archive.form_field_settings) delete archive.form_field_settings[canonical.id];
      if (archive.calculations) delete archive.calculations[canonical.id];
    }

    if (this.linked) return linkedViewSettings(archive);

    if (!canonical) throw new Error('Missing template database membership');
    const rows = canonical.row_orders
      .filter((order) => !order.is_deleted)
      .map((order) => {
        const doc = this.rows[order.id];

        if (!doc) throw new Error('Incomplete draft row');
        return doc;
      });

    return captureArchiveRows(archive, rows);
  }

  snapshot() {
    if (this.closed) throw new Error('Template draft is closed');
    if (!this.cached) {
      const archive = this.capture();
      const raw = JSON.stringify(archive);

      parseArchive(raw, this.id);
      this.cached = raw;
    }

    return this.cached;
  }

  dispose() {
    this.closed = true;
    this.disconnectSource();
    this.doc.off('update', this.invalidate);
    this.doc.destroy();
    for (const doc of Object.values(this.rows)) {
      doc.off('update', this.invalidate);
      doc.destroy();
    }
  }
}
