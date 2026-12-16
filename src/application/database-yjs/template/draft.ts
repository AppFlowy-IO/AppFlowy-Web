import { fromBase64 } from 'lib0/buffer';
import isEqual from 'lodash-es/isEqual';
import * as Y from 'yjs';

import type { AtomicCreationOwner } from '@/application/atomic-creation/owner';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { hasDirectBlockText, TEXT_BLOCK_TYPES } from '@/application/slate-yjs/command/const';
import { generateBlockId, getTextMap, initializeDocumentStructure } from '@/application/slate-yjs/utils/yjs';
import {
  BlockType,
  CreatePagePayload,
  DatabaseViewLayout,
  YDatabase,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey as Key,
} from '@/application/types';

import {
  blockData,
  blockViews,
  captureDatabaseArchive,
  DATABASE_BLOCKS,
  documentBlocks,
  FOLDER_LAYOUTS,
  parseArchive,
} from '../creation/row-template-graph-data';

import { initializeTemplateSourceRow, updateTemplateFromSourceRow } from './cell';
import {
  decodeTemplateDocumentSnapshot,
  encodeTemplateDocumentSnapshot,
  readTemplateDocumentEmptiness,
} from './document';
import { DraftDatabase } from './draft-database';
import { blankTemplateDatabase, makeDraftView } from './draft-layout';
import { checkNewChildTemplate, LinkedTemplateError } from './schedule';
import { DatabaseRowTemplateStore } from './store';

import type { DatabaseRowTemplate, TemplateEmbeddedDatabaseSnapshot } from './types';

export function blankTemplateBody(id: string) {
  const doc = new Y.Doc({ guid: id }) as YDoc;

  try {
    initializeDocumentStructure(doc, true, id);
    return encodeTemplateDocumentSnapshot(doc);
  } finally {
    doc.destroy();
  }
}

// Flutter can store a paragraph entirely in data.delta. Slate can render it
// that way, but its edit operations target a Y.Text. Prepare only the private
// draft, before observing changes, so opening a template never rewrites it.
function prepareDraftText(doc: YDoc) {
  const texts = getTextMap(doc.getMap(Key.data_section));

  doc.transact(() => {
    documentBlocks(doc).forEach((block, id) => {
      const type = block.get(Key.block_type) as BlockType;

      if (!TEXT_BLOCK_TYPES.includes(type) || !hasDirectBlockText(type)) return;
      const externalId = block.get(Key.block_external_id) as string | undefined;
      const externalType = block.get(Key.block_external_type);

      if (externalType && externalType !== Key.text) return;
      if (externalId && texts.has(externalId)) return;
      const { delta, ...data } = blockData(block);

      if (!Array.isArray(delta)) return;
      const textId = externalId || (texts.has(id) ? generateBlockId() : id);
      const text = new Y.Text();

      texts.set(textId, text);
      text.applyDelta(delta);
      block.set(Key.block_external_id, textId);
      block.set(Key.block_external_type, Key.text);
      block.set(Key.block_data, JSON.stringify(data));
    });
  });
}

// A preview has no Folder, provider, journal or IndexedDB ownership. Only the
// template metadata on the real source database crosses the sync boundary.
export class TemplateDraft {
  readonly doc: YDoc;
  readonly rowDoc: YDoc;
  readonly databaseId: string;
  private readonly databases = new Map<string, DraftDatabase>();
  private readonly store: DatabaseRowTemplateStore;
  private readonly lifetime = new AbortController();
  private baseline: DatabaseRowTemplate;
  private closed = false;
  private dirty = false;
  private propertiesChanged = false;
  private onChange?: () => void;

  constructor(
    private database: YDatabase,
    source: DatabaseRowTemplate,
    private readonly assertWritable: () => void,
    original = source
  ) {
    this.databaseId = database.get(YjsDatabaseKey.id);
    this.store = new DatabaseRowTemplateStore(database);
    this.baseline = original;
    this.template = source;
    const snapshot = decodeTemplateDocumentSnapshot(source.documentData);

    this.doc = new Y.Doc({ guid: source.docViewId || rowDocumentIdFromRowId(source.templateId) }) as YDoc;
    this.rowDoc = new Y.Doc({ guid: source.templateId }) as YDoc;
    try {
      if (snapshot) {
        Y.applyUpdate(this.doc, fromBase64(snapshot.encodedState));
        prepareDraftText(this.doc);
      } else if (source.isDocumentEmpty && !source.documentData?.length)
        initializeDocumentStructure(this.doc, true, this.doc.guid);
      else throw new Error('Template archive is incomplete');
      initializeTemplateSourceRow(this.rowDoc, database, source);
      const archives = new Map<string, string>();

      for (const item of source.embeddedDatabases) {
        const id = item.sourceDatabaseId || parseArchive(item.rawData).database_id;
        const linked = item.isLinked === true || id === this.databaseId;
        let db = this.databases.get(id);

        if (!db) {
          const archive = parseArchive(item.rawData, id);

          db = new DraftDatabase(archive, this.doc.guid, linked, this.changed, item.rawData);
          this.databases.set(id, db);
          archives.set(id, item.rawData);
        } else if (
          archives.get(id) !== item.rawData &&
          !isEqual(parseArchive(archives.get(id)!, id), parseArchive(item.rawData, id))
        ) {
          throw new Error('Conflicting template database snapshots');
        }

        if (db.linked !== linked || !db.view(item.sourceViewId)) throw new Error('Missing template database view');
        if (linked) db.setPermission(item.sourceViewId, item.permissionSourceViewId ?? item.sourceViewId);
      }

      this.rowDoc.on('update', this.rowChanged);
      this.doc.on('update', this.changed);
      this.dirty = !snapshot || original !== source;
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  private template: DatabaseRowTemplate;
  get templateId() {
    return this.template.templateId;
  }
  get rowId() {
    return this.templateId;
  }

  subscribe(listener: () => void) {
    this.onChange = listener;
    return () => {
      this.onChange = undefined;
    };
  }

  changed = () => {
    if (this.closed) return;
    this.dirty = true;
    this.onChange?.();
  };

  private rowChanged = () => {
    this.propertiesChanged = true;
    this.changed();
  };

  preview = (id: string) => {
    for (const database of this.databases.values()) if (database.view(id)) return database;
  };

  private check() {
    this.assertWritable();
    if (this.closed) throw new Error('Template draft closed');
  }

  // New and Duplicate both enter through the owning draft. Check the
  // parent before writing any child metadata, including the initial blank
  // template that would otherwise trigger the parent's autosave.
  async addChildTemplate(owner: AtomicCreationOwner, depth: number, database: YDatabase, child: DatabaseRowTemplate) {
    this.check();
    const preview = this.databases.get(database.get(YjsDatabaseKey.id));

    if (!preview || preview.linked || preview.doc !== database.doc) throw new LinkedTemplateError();
    await checkNewChildTemplate(owner, this.database, this.templateId, depth, child, this.lifetime.signal);
    this.check();
    return new DatabaseRowTemplateStore(database).upsert(child);
  }

  addPage = async (parent: string, payload: CreatePagePayload) => {
    this.check();
    const layout = FOLDER_LAYOUTS.indexOf(payload.layout);

    if (parent !== this.doc.guid || layout < 0 || payload.page_data !== undefined)
      throw new Error('Unsupported draft page');
    const archive = blankTemplateDatabase(layout, payload.name ?? '');
    const preview = new DraftDatabase(archive, parent, false, this.changed);

    this.databases.set(preview.id, preview);
    return { database_id: preview.id, view_id: archive.views[0].id };
  };

  addLink(source: YDoc, databaseId: string, sourceViewId: string, layout: DatabaseViewLayout, name: string) {
    this.check();
    const archive = captureDatabaseArchive(source, databaseId);
    const canonical =
      archive.views.find((item) => item.is_inline) ?? archive.views.find((item) => item.id === sourceViewId);

    if (!canonical || !archive.views.some((item) => item.id === sourceViewId))
      throw new Error('Missing linked database');
    const view = makeDraftView(archive, layout, name);

    view.row_orders = canonical.row_orders;
    let preview = this.databases.get(databaseId);

    if (!preview) {
      preview = new DraftDatabase(
        { ...archive, views: [view], row_templates_meta: undefined },
        this.doc.guid,
        true,
        this.changed
      );
      this.databases.set(preview.id, preview);
    } else {
      if (!preview.linked) throw new Error('Cannot link an owned template draft');
      preview.insertView(view);
    }

    preview.setPermission(view.id, sourceViewId);
    return view.id;
  }

  private snapshots() {
    const mounted = new Map<string, TemplateEmbeddedDatabaseSnapshot>();

    for (const block of documentBlocks(this.doc).values()) {
      if (!DATABASE_BLOCKS.has(String(block.get('ty')))) continue;
      const data = blockData(block);
      const ids = blockViews(data);

      if (!ids.length) throw new Error('Unfinished template block');
      for (const id of ids) {
        const db = this.preview(id);
        const view = db?.view(id);

        if (!view || !db || (data.database_id && data.database_id !== db.id))
          throw new Error('Missing template database');
        mounted.set(id, {
          sourceViewId: id,
          sourceDatabaseId: db.id,
          layoutType: view.layout,
          name: view.name,
          rawData: db.snapshot(),
          isLinked: db.linked,
          permissionSourceViewId: db.permission(id),
        });
      }
    }

    return [...mounted.values()];
  }

  save() {
    if (!this.dirty) return;
    this.check();
    const current = this.store.read().templates.find((item) => item.templateId === this.templateId);

    // Desktop saves a final snapshot on close, even after autosave. Only an
    // advance of its update time may differ from the draft's original state.
    if (
      !current ||
      current.updatedAtMs < this.baseline.updatedAtMs ||
      !isEqual(current, { ...this.baseline, updatedAtMs: current.updatedAtMs })
    )
      throw new Error('Template changed on another device');
    const updated = this.propertiesChanged
      ? updateTemplateFromSourceRow(this.template, this.rowDoc, this.database)
      : this.template;
    const embeddedDatabases = this.snapshots();
    const documentData = encodeTemplateDocumentSnapshot(this.doc);

    if (
      embeddedDatabases.length > 64 ||
      embeddedDatabases.reduce((n, db) => n + new TextEncoder().encode(db.rawData).length, documentData.length) >
        2 * 1024 * 1024
    )
      throw new Error('Template archive is too large');
    const saved = this.store.upsert({
      ...updated,
      docViewId: this.doc.guid,
      embeddedDatabases,
      documentData,
      isDocumentEmpty: readTemplateDocumentEmptiness(this.doc) === true,
    });

    this.template = saved;
    this.baseline = this.store.read().templates.find((item) => item.templateId === saved.templateId)!;
    this.propertiesChanged = false;
    this.dirty = false;
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.lifetime.abort();
    this.doc.off('update', this.changed);
    this.rowDoc.off('update', this.rowChanged);
    this.doc.destroy();
    this.rowDoc.destroy();
    this.databases.forEach((db) => db.dispose());
    this.databases.clear();
  }
}
