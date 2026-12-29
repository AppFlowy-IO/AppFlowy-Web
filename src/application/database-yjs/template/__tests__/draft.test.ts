import { createEditor, Editor, Transforms } from 'slate';
import { v4 as uuid } from 'uuid';
import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs/database.type';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { getTextMap } from '@/application/slate-yjs/utils/yjs';
import {
  CollabOrigin,
  DatabaseViewLayout as Layout,
  YDatabase,
  YDatabaseField,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';

import { createDefaultDatabaseView } from '../../creation/create-default-view';
import { createCloudRow } from '../../creation/create-row';
import { blockData, databaseDocument, documentBlocks, parseArchive } from '../../creation/row-template-graph-data';
import { initialDatabaseRow } from '../../row';
import { getRowKey } from '../../row_meta';
import { setYMapBigInt } from '../../yjs-bigint';
import { decodeTemplateDocumentSnapshot, encodeTemplateDocumentSnapshot } from '../document';
import { blankTemplateBody, TemplateDraft } from '../draft';
import { duplicateTemplateArchive } from '../duplicate';
import { DraftDatabase, isLocalDraft, templatePreview } from '../draft-database';
import { blankTemplateDatabase } from '../draft-layout';
import { writeTemplateRecords } from '../storage';
import { DatabaseRowTemplateStore } from '../store';

import desktop from './fixtures/desktop_owned_grid.json';

jest.unmock('lodash-es/isEqual');

function setup() {
  const doc = new Y.Doc();
  const database = new Y.Map() as YDatabase;
  database.set(YjsDatabaseKey.id, uuid());
  database.set(YjsDatabaseKey.fields, new Y.Map());
  const metas = new Y.Map();
  metas.set('row_templates', JSON.stringify(desktop));
  database.set(YjsDatabaseKey.metas, metas);
  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  const store = new DatabaseRowTemplateStore(database);
  const read = () => store.read().templates[0];
  const open = () => new TemplateDraft(database, read(), () => undefined);
  return { doc, database, store, read, open, metas };
}

const [fixture] = desktop;
const [grid] = fixture.embedded_databases;
const raw = JSON.parse(grid.raw_data);
const viewId = grid.source_view_id;

function decodeBody(bytes: number[] | undefined) {
  const doc = new Y.Doc() as YDoc;

  Y.applyUpdate(doc, Buffer.from(decodeTemplateDocumentSnapshot(bytes)!.encodedState, 'base64'));
  return doc;
}

function paragraph(doc: YDoc) {
  return [...documentBlocks(doc).values()].find((block) => block.get('ty') === 'paragraph')!;
}

function primary(preview: DraftDatabase) {
  const row = preview.rows[raw.rows[0].id];
  const data = (row as Y.Doc).getMap('data').get('data') as Y.Map<unknown>;
  return (data.get('cells') as Y.Map<Y.Map<string>>).get(
    raw.fields.find((field: { is_primary: boolean }) => field.is_primary).id
  )!;
}

describe('Desktop-compatible template drafts', () => {
  it('keeps single-writer ownership local to the draft when its snapshot is applied', () => {
    const { doc, open } = setup();
    const draft = open();
    const applied = decodeBody(encodeTemplateDocumentSnapshot(draft.doc));

    try {
      expect(draft.doc.isIsolatedDraft).toBe(true);
      expect(applied.isIsolatedDraft).toBeUndefined();
    } finally {
      applied.destroy();
      draft.dispose();
      doc.destroy();
    }
  });

  it('edits a legacy template without timestamps and still detects a real conflict', () => {
    const { doc, metas, open, read, store } = setup();
    const legacy = { template_id: uuid(), doc_view_id: uuid(), name: 'Old template' };

    metas.set('row_templates', JSON.stringify([legacy]));
    const time = jest.spyOn(Date, 'now').mockReturnValue(1000);
    const draft = open();

    try {
      time.mockReturnValue(2000);
      draft.save();
      expect(read()).toMatchObject({ createdAtMs: 0, updatedAtMs: 2000, name: legacy.name });
      store.upsert({ ...read(), name: 'Edited elsewhere' });
      draft.changed();
      expect(() => draft.save()).toThrow('Template changed on another device');
    } finally {
      time.mockRestore();
      draft.dispose();
      doc.destroy();
    }
  });

  it.each(['Web edited', ''])('saves a Slate edit of a Flutter inline paragraph as %j', (next) => {
    const { doc, open, read } = setup();
    const draft = open();
    const editor = withYjs(createEditor(), draft.doc, { readOnly: false, localOrigin: CollabOrigin.Local });

    editor.connect();
    try {
      expect(Editor.string(editor, [0])).toBe('Priorities');
      Transforms.select(editor, Editor.range(editor, [0, 0]));
      if (next) editor.insertText(next);
      else editor.deleteFragment();
      expect(Editor.string(editor, [0])).toBe(next);
      editor.flushLocalChanges();
      draft.save();
    } finally {
      editor.disconnect();
      draft.dispose();
    }

    // Read the stored protobuf without going through the editable draft again.
    const saved = decodeBody(read().documentData);

    try {
      const block = paragraph(saved);
      const textId = block.get('external_id') as string;

      expect(block.get('external_type')).toBe('text');
      expect(getTextMap(saved.getMap(YjsEditorKey.data_section)).get(textId)?.toString()).toBe(next);
      expect(blockData(block).delta).toBeUndefined();
    } finally {
      saved.destroy();
      doc.destroy();
    }
  });

  it('promotes rich inline text without changing non-text blocks or unrelated text entries', () => {
    const { doc, open, read, metas } = setup();
    const source = decodeBody(read().documentData);
    const delta = [{ insert: 'Bold', attributes: { bold: true } }, { insert: ' text' }];
    const block = paragraph(source);
    const blockId = block.get('id') as string;

    block.set('data', JSON.stringify({ delta, align: 'center' }));
    getTextMap(source.getMap(YjsEditorKey.data_section)).set(blockId, new Y.Text('Unrelated'));
    const gridBlock = [...documentBlocks(source).values()].find((item) => item.get('ty') === 'grid')!;

    gridBlock.set('data', JSON.stringify({ ...blockData(gridBlock), delta: [] }));
    const bytes = encodeTemplateDocumentSnapshot(source);

    metas.set('row_templates', JSON.stringify([{ ...fixture, doc_data: bytes }]));
    const draft = open();

    try {
      const promoted = paragraph(draft.doc);
      const texts = getTextMap(draft.doc.getMap(YjsEditorKey.data_section));

      expect(texts.get(promoted.get('external_id') as string).toDelta()).toEqual(delta);
      expect(texts.get(blockId).toString()).toBe('Unrelated');
      expect(blockData(promoted)).toEqual({ align: 'center' });
      for (const [id, original] of documentBlocks(source).entries()) {
        if (id !== blockId) expect(documentBlocks(draft.doc).get(id)?.toJSON()).toEqual(original.toJSON());
      }

      draft.save();
      expect(read().documentData).toEqual(bytes);
    } finally {
      draft.dispose();
      source.destroy();
      doc.destroy();
    }
  });

  it.each(['Newer text', ''])('respects existing external text %j over stale inline data', (value) => {
    const { doc, open, read, metas } = setup();
    const source = decodeBody(read().documentData);

    paragraph(source).set('external_id', 'external');
    paragraph(source).set('external_type', 'text');
    getTextMap(source.getMap(YjsEditorKey.data_section)).set('external', new Y.Text(value));
    metas.set('row_templates', JSON.stringify([{ ...fixture, doc_data: encodeTemplateDocumentSnapshot(source) }]));
    source.destroy();
    const draft = open();
    const editor = withYjs(createEditor(), draft.doc, { readOnly: false, localOrigin: CollabOrigin.Local });

    editor.connect();
    try {
      expect(Editor.string(editor, [0])).toBe(value);
      expect(paragraph(draft.doc).get('external_id')).toBe('external');
    } finally {
      editor.disconnect();
      draft.dispose();
      doc.destroy();
    }
  });

  it('preserves both i64 attribution fields without changing safe integers or JSON in cell text', () => {
    const text = '{"created_by":9223372036854775807,"last_edited_by":9223372036854775806}';
    const archive = parseArchive(`{
      "database_id":"${grid.source_database_id}", "views":[], "fields":[],
      "rows":[
        { "created_by" : 9223372036854775807, "last_edited_by": 9223372036854775806, "id":"${uuid()}",
          "cells":{"notes":{"data":${JSON.stringify(text)}}} },
        { "id":"${uuid()}", "created_by":9007199254740991, "last_edited_by":null }
      ]
    }`);

    expect(archive.rows[0]).toMatchObject({
      created_by: '9223372036854775807',
      last_edited_by: '9223372036854775806',
      cells: { notes: { data: text } },
    });
    expect(archive.rows[1]).toMatchObject({ created_by: Number.MAX_SAFE_INTEGER, last_edited_by: null });
  });

  it('preserves the identity of a Flutter document and nested Rust database through a Web edit', () => {
    const { doc, open, read, metas } = setup();
    const draft = open();
    const preview = draft.preview(viewId)!;
    expect(preview.doc.guid).toBe(grid.source_database_id);
    expect(templatePreview(preview.doc)).toBe(preview);
    expect(templatePreview(new Y.Doc({ guid: preview.id }))).toBeUndefined();
    expect(Object.keys(preview.rows)).toHaveLength(4);
    expect(primary(preview).get('data')).toBe('First task');
    const before = metas.toJSON();
    draft.save();
    expect(metas.toJSON()).toEqual(before);
    primary(preview).set('data', 'Updated on Web');
    draft.save();
    draft.dispose();
    expect(read()).toMatchObject({ templateId: fixture.template_id, docViewId: fixture.doc_view_id });
    expect(read().embeddedDatabases[0].rawData).toContain('Desktop task');
    expect(read().embeddedDatabases[0].rawData).toContain('668572805830283264');
    const saved = parseArchive(read().embeddedDatabases[0].rawData);
    expect(saved.rows[0].last_edited_by).toBe('668572805830283264');
    expect(saved.rows[3]).toMatchObject({ created_by: '668572805830283264', last_edited_by: '668572805830283264' });
    const reopened = open();
    expect(primary(reopened.preview(viewId)!).get('data')).toBe('Updated on Web');
    reopened.dispose();
    doc.destroy();
  });

  it('supports a legacy snapshot without a backing page or explicit database ID', () => {
    const { doc, open, read, metas } = setup();
    metas.set(
      'row_templates',
      JSON.stringify([{ ...fixture, doc_view_id: '', embedded_databases: [{ ...grid, source_database_id: '' }] }])
    );
    const draft = open();
    primary(draft.preview(viewId)!).set('data', 'From a legacy client');
    draft.save();
    expect(read().docViewId).toBeTruthy();
    expect(read().embeddedDatabases[0]).toMatchObject({
      sourceDatabaseId: grid.source_database_id,
      sourceViewId: viewId,
    });
    expect(read().embeddedDatabases[0].rawData).toContain('From a legacy client');
    draft.dispose();
    doc.destroy();
  });

  it('does not silently replace unreadable bytes when an older client set the empty flag', () => {
    const { doc, open, metas } = setup();
    metas.set('row_templates', JSON.stringify([{ ...fixture, is_document_empty: true, doc_data: [255] }]));
    const before = metas.toJSON();
    expect(open).toThrow();
    expect(metas.toJSON()).toEqual(before);
    doc.destroy();
  });

  it('adds a private tab sharing the same database rows without activating a live view', async () => {
    const { doc, open } = setup();
    const draft = open();
    const preview = draft.preview(viewId)!;
    const activate = jest.fn();
    const copyId = await createDefaultDatabaseView({
      workspaceId: uuid(),
      parentViewId: viewId,
      sourceViewId: viewId,
      databaseId: preview.id,
      databaseDoc: preview.doc,
      layout: Layout.Grid,
      embedded: true,
      name: 'Another grid',
      activate,
    });
    expect(copyId).not.toBe(viewId);
    expect(draft.preview(copyId)).toBe(preview);
    expect(activate).not.toHaveBeenCalled();
    const [original, copy] = parseArchive(preview.snapshot()).views;
    expect(copy).toMatchObject({ id: copyId, name: 'Another grid', row_orders: original.row_orders });
    draft.dispose();
    doc.destroy();
  });

  it('keeps the settings of its views that this version does not know through an edit', async () => {
    const { doc, open, read } = setup();
    const settings = { one: { about: { size: 1 }, steps: ['a', { b: true }] }, two: 'text' };
    const withSettings = parseArchive(grid.raw_data);
    const source = read();

    withSettings.views = withSettings.views.map((view) => ({ ...view, ...settings, empty: null }));
    source.embeddedDatabases[0].rawData = JSON.stringify(withSettings);
    new DatabaseRowTemplateStore(doc.getMap(YjsEditorKey.data_section).get('database') as YDatabase).upsert(source);
    const draft = open();
    const preview = draft.preview(viewId)!;
    const stored = (preview.doc.getMap(YjsEditorKey.data_section) as unknown as Y.Map<YDatabase>)
      .get('database')!
      .get(YjsDatabaseKey.views)
      .get(viewId) as unknown as Y.Map<Y.Map<unknown>>;

    // In the draft they are shared, as in a live database.
    expect(stored.get('one')!.get('about')).toBeInstanceOf(Y.Map);
    primary(preview).set('data', 'Updated on Web');
    draft.save();
    const [saved] = parseArchive(read().embeddedDatabases[0].rawData).views;

    expect(saved).toMatchObject(settings);
    expect(saved).not.toHaveProperty('empty');

    const [copy] = parseArchive(duplicateTemplateArchive(read(), uuid(), uuid()).embeddedDatabases[0].rawData).views;

    expect(copy.id).not.toBe(viewId);
    expect(copy).toMatchObject(settings);
    draft.dispose();
    doc.destroy();
  });

  it('saves Web edits after Desktop closes with a newer timestamp on the same snapshot', () => {
    const { doc, open, read, metas } = setup();
    const draft = open();
    const updated = fixture.updated_at_ms + 1;

    writeTemplateRecords(metas, [{ ...fixture, updated_at_ms: updated }]);
    expect(read().updatedAtMs).toBe(updated);
    primary(draft.preview(viewId)!).set('data', 'Edited after Desktop closed');
    draft.save();
    expect(read().embeddedDatabases[0].rawData).toContain('Edited after Desktop closed');
    expect(read().createdAtMs).toBe(fixture.created_at_ms);
    draft.dispose();
    doc.destroy();
  });

  it.each([
    ['an older revision', { updated_at_ms: fixture.updated_at_ms - 1 }],
    ['a replacement with the same ID', { created_at_ms: fixture.created_at_ms + 1 }],
    ['a changed body', { doc_data: blankTemplateBody(fixture.doc_view_id) }],
    ['a cleared property', { default_cells: [] }],
    ['a different icon', { icon: '📘' }],
  ] as const)('rejects %s even when the template title is unchanged', (_, change) => {
    const { doc, open, metas, database } = setup();
    const field = new Y.Map() as YDatabaseField;

    field.set(YjsDatabaseKey.type, FieldType.RichText);
    database.get(YjsDatabaseKey.fields).set(fixture.default_cells[0].field_id, field);
    const draft = open();

    primary(draft.preview(viewId)!).set('data', 'Local edit');
    writeTemplateRecords(metas, [{ ...fixture, updated_at_ms: fixture.updated_at_ms + 1, ...change }]);
    const before = metas.toJSON();

    expect(() => draft.save()).toThrow(/another device/);
    expect(metas.toJSON()).toEqual(before);
    draft.dispose();
    doc.destroy();
  });

  it('cannot overwrite another editor or resurrect a deleted record', () => {
    const { doc, open, store, read } = setup();
    const first = open();
    const other = open();
    primary(first.preview(viewId)!).set('data', 'Concurrent');
    expect(primary(other.preview(viewId)!).get('data')).toBe('First task');
    primary(other.preview(viewId)!).set('data', 'Saved elsewhere');
    other.save();
    expect(() => first.save()).toThrow(/another device/);
    expect(read().embeddedDatabases[0].rawData).toContain('Saved elsewhere');
    store.delete(first.templateId);
    expect(() => first.save()).toThrow(/another device/);
    expect(read()).toBeUndefined();
    first.dispose();
    other.dispose();
    doc.destroy();
  });

  it('reparents duplicated blocks without creating live resources or editing the original', () => {
    const { doc, database, read } = setup();
    const source = read();
    const id = uuid();
    const archive = parseArchive(grid.raw_data);
    const rule = 'row_template_repeat:' + uuid();

    archive.row_templates_meta = {
      ['default_row_template_view:' + viewId]: '',
      [rule]: JSON.stringify({ view_id: viewId, settings: { frequency: 'monthly' } }),
    };
    source.embeddedDatabases[0].rawData = JSON.stringify(archive);
    const copy = {
      ...source,
      docViewId: id,
      templateId: uuid(),
      ...duplicateTemplateArchive(source, id, database.get(YjsDatabaseKey.id)),
    };
    const draft = new TemplateDraft(database, copy, () => undefined);
    const block = [...documentBlocks(draft.doc).values()].find((block) => block.get('ty') === 'grid')!;
    const [{ sourceDatabaseId, sourceViewId, rawData }] = copy.embeddedDatabases;
    const child = parseArchive(rawData, sourceDatabaseId);

    expect(sourceDatabaseId).not.toBe(grid.source_database_id);
    expect(sourceViewId).not.toBe(viewId);
    expect(child.row_templates_meta).toEqual({
      ['default_row_template_view:' + sourceViewId]: '',
      [rule]: JSON.stringify({ view_id: sourceViewId, settings: { frequency: 'monthly' } }),
    });
    expect(blockData(block)).toMatchObject({
      parent_id: id,
      database_id: sourceDatabaseId,
      view_id: sourceViewId,
      view_ids: [sourceViewId],
    });
    expect(primary(draft.preview(sourceViewId)!).get('data')).toBe('First task');
    expect(source.documentData).toEqual(fixture.doc_data);
    draft.dispose();
    doc.destroy();
  });

  it('rejects malformed dormant rule JSON before saving a copy', () => {
    const { doc, read, metas } = setup();
    const source = read();
    const archive = parseArchive(grid.raw_data);

    archive.row_templates_meta = { ['row_template_repeat:' + uuid()]: '{' };
    source.embeddedDatabases[0].rawData = JSON.stringify(archive);
    const before = metas.toJSON();

    expect(() => duplicateTemplateArchive(source, uuid(), uuid())).toThrow();
    expect(metas.toJSON()).toEqual(before);
    doc.destroy();
  });

  it.each([false, true])('drops legacy source templates on parent edits and duplicates (self-link=%s)', (self) => {
    const { doc, database, read, open, metas } = setup();
    const archive = parseArchive(grid.raw_data);

    if (self) database.set(YjsDatabaseKey.id, archive.database_id);
    const old = { ...fixture, template_id: uuid(), name: 'Retired review', embedded_databases: [] };

    archive.row_templates_meta = {
      row_templates: JSON.stringify([old]),
      default_row_template: old.template_id,
      ['row_template_repeat:' + old.template_id]: '{"settings":{"frequency":"weekly"}}',
    };
    const rawData = JSON.stringify(archive);
    const link = { ...grid, is_linked: self ? undefined : true, raw_data: rawData };

    metas.set('row_templates', JSON.stringify([{ ...fixture, embedded_databases: [link] }]));
    const draft = open();

    try {
      const original = read();

      expect(original.embeddedDatabases[0].rawData).toBe(rawData);
      const copy = duplicateTemplateArchive(original, uuid(), database.get(YjsDatabaseKey.id)).embeddedDatabases[0];

      // An edit outside the grid saves the cached archive without an update to the preview.
      const text = getTextMap(draft.doc.getMap(YjsEditorKey.data_section)).get(
        paragraph(draft.doc).get('external_id') as string
      )!;

      text.insert(0, 'Handover: ');
      draft.save();
      const saved = read().embeddedDatabases[0];

      expect(saved.sourceViewId).toBe(viewId);
      expect(copy.sourceViewId).not.toBe(viewId);
      for (const item of [saved, copy]) {
        const next = parseArchive(item.rawData, archive.database_id);

        expect(item.isLinked).toBe(true);
        expect(item.permissionSourceViewId).toBe(viewId);
        expect(next.row_templates_meta).toBeUndefined();
        expect(next.row_metas).toBeUndefined();
        expect(next.rows).toEqual([]);
        expect(next.views[0].row_orders).toEqual(archive.views[0].row_orders);
        expect(next.fields).toEqual(archive.fields);
      }
      expect(original.embeddedDatabases[0].rawData).toBe(rawData);
    } finally {
      draft.dispose();
      doc.destroy();
    }
  });

  it('gives a duplicated linked tab new settings while retaining the original permission source', () => {
    const { doc, read } = setup();
    const source = read();
    const archive = parseArchive(grid.raw_data);
    const original = source.embeddedDatabases[0];

    archive.rows = [];
    delete archive.row_metas;
    original.rawData = JSON.stringify(archive);
    original.isLinked = true;
    const copy = duplicateTemplateArchive(source, uuid(), uuid()).embeddedDatabases[0];

    expect(copy.sourceViewId).not.toBe(viewId);
    expect(copy.permissionSourceViewId).toBe(viewId);
    expect(copy.sourceDatabaseId).toBe(grid.source_database_id);
    expect(parseArchive(copy.rawData).rows).toEqual([]);
    expect(original.sourceViewId).toBe(viewId);
    doc.destroy();
  });

  it('retains nested defaults and dormant schedules without remapping their identities', () => {
    const archive = parseArchive(grid.raw_data);
    const id = uuid();
    const metadata = {
      ['row_template_v2:' + id]: JSON.stringify({ ...fixture, template_id: id, embedded_databases: [] }),
      ['row_template_repeat:' + id]: '{"settings":{"frequency":"monthly"}}',
      ['default_row_template_view:' + viewId]: id,
      default_row_template: id,
    };
    const preview = new DraftDatabase({ ...archive, row_templates_meta: metadata }, uuid(), false, jest.fn());
    expect(JSON.parse(preview.snapshot()).row_templates_meta).toEqual(metadata);
    preview.dispose();
  });

  it.each([
    Layout.Grid,
    Layout.Board,
    Layout.Calendar,
    Layout.Timeline,
    Layout.Form,
    Layout.List,
    Layout.Gallery,
    Layout.Feed,
    Layout.Chart,
  ])('opens layout %i from its own settings and row bodies', (layout) => {
    const archive = blankTemplateDatabase(layout, 'Example');
    const preview = new DraftDatabase(archive, uuid(), false, jest.fn());
    const snapshot = parseArchive(preview.snapshot(), archive.database_id);
    expect(snapshot.views[0]).toMatchObject({ id: archive.views[0].id, layout, embedded: true, is_inline: false });
    expect(snapshot.rows.map((row) => row.id)).toEqual(snapshot.views[0].row_orders.map((row) => row.id));
    expect(snapshot.fields.filter((field) => field.is_primary)).toHaveLength(1);
    expect(snapshot.views.every((view) => !view.is_inline)).toBe(true);
    preview.dispose();
  });

  it('keeps the prepared row in the draft after the creation command releases its document', async () => {
    const archive = blankTemplateDatabase(Layout.Grid, 'Grid');
    const preview = new DraftDatabase(archive, uuid(), false, jest.fn());
    const rowId = uuid();
    const rowDoc = new Y.Doc({ guid: rowId }) as YDoc;
    initialDatabaseRow(rowId, preview.id, rowDoc);
    const rowKey = getRowKey(preview.id, rowId);
    const registerRow = jest.fn(() => preview.row(rowKey));
    await createCloudRow({
      databaseDoc: preview.doc,
      databaseId: preview.id,
      workspaceId: uuid(),
      sourceViewId: preview.viewIds[0],
      rowKey,
      rowDoc,
      rowId,
      assertCurrent: jest.fn(),
      registerRow,
      position: { kind: 'start' },
    });
    rowDoc.destroy();
    expect(registerRow).toHaveBeenCalledTimes(1);
    const registered = await preview.row(rowKey);
    expect(registered).not.toBe(rowDoc);
    expect(registered.guid).toBe(rowId);
    const saved = parseArchive(preview.snapshot());
    expect(saved.views[0].row_orders[0].id).toBe(rowId);
    expect(saved.rows[0].id).toBe(rowId);
    preview.dispose();
    await expect(preview.row(rowKey)).rejects.toThrow();
  });

  it.each([
    { sameView: true, firstRemoved: 0 },
    { sameView: true, firstRemoved: 1 },
    { sameView: false, firstRemoved: 0 },
    { sameView: false, firstRemoved: 1 },
  ])('keeps sibling links usable and tied to their own permission source %j', ({ sameView, firstRemoved }) => {
    const archive = blankTemplateDatabase(Layout.Grid, 'Source');
    const first = archive.views[0];

    archive.views.push({ ...first, id: uuid() });
    const source = databaseDocument(
      archive,
      archive.views,
      archive.database_id,
      new Map(archive.rows.map((row) => [String(row.id), String(row.id)]))
    ) as YDoc;
    const { open, doc } = setup();
    const draft = open();
    const sources = [first.id, sameView ? first.id : archive.views[1].id];
    const ids = sources.map((id) => draft.addLink(source, archive.database_id, id, Layout.Grid, 'Linked'));
    const preview = draft.preview(ids[0])!;
    const fields = source.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database).get(YjsDatabaseKey.fields);
    const observe = jest.spyOn(fields, 'observeDeep');
    const unobserve = jest.spyOn(fields, 'unobserveDeep');
    const release = sources.map((id) => preview.connectSource(source, id));
    const rowDoc = new Y.Doc() as YDoc;
    const create = (index: number) =>
      preview.linkedRowIntent({
        databaseDoc: preview.doc,
        databaseId: preview.id,
        workspaceId: uuid(),
        sourceViewId: ids[index],
        pageViewId: ids[index],
        rowKey: getRowKey(preview.id, rowDoc.guid),
        rowDoc,
        rowId: rowDoc.guid,
        assertCurrent: jest.fn(),
        registerRow: async () => rowDoc,
        position: { kind: 'end' },
      });

    try {
      expect(preview).toBe(draft.preview(ids[1]));
      expect(observe).toHaveBeenCalledTimes(1);
      const pending = [create(0), create(1)];

      expect(pending.map((intent) => intent.sourceViewId)).toEqual(sources);
      expect(pending.map((intent) => intent.pageViewId ?? intent.sourceViewId)).toEqual(sources);
      const remaining = 1 - firstRemoved;

      release[firstRemoved]();
      expect(unobserve).not.toHaveBeenCalled();
      if (!sameView) expect(pending[firstRemoved].assertCurrent).toThrow();
      pending[remaining].assertCurrent();
      expect(create(remaining).sourceViewId).toBe(sources[remaining]);
      release[remaining]();
      expect(unobserve).toHaveBeenCalledTimes(1);
      expect(pending[remaining].assertCurrent).toThrow();
      expect(() => create(remaining)).toThrow();
    } finally {
      draft.dispose();
      rowDoc.destroy();
      source.destroy();
      doc.destroy();
    }
  });

  it('is a local draft for a database that a template owns and for the row being edited, not for a linked database', () => {
    const [owned, linked] = [false, true].map((isLinked) => {
      return new DraftDatabase(parseArchive(grid.raw_data), 'draft', isLinked, jest.fn()).doc;
    });
    const server = new Y.Doc() as YDoc;

    expect([owned, linked, server].map((databaseDoc) => isLocalDraft({ databaseDoc }))).toEqual([true, false, false]);
    expect(isLocalDraft({ databaseDoc: server, templateEditingRowId: 'draft-row' })).toBe(true);
  });

  it('cancels pending row creation when a linked source is destroyed', () => {
    const archive = blankTemplateDatabase(Layout.Grid, 'Release notes');
    const id = archive.views[0].id;
    const source = databaseDocument(
      archive,
      archive.views,
      archive.database_id,
      new Map(archive.rows.map((row) => [String(row.id), String(row.id)]))
    ) as YDoc;
    const draft = new DraftDatabase(archive, uuid(), true, jest.fn());

    draft.setPermission(id, id);
    const disconnect = draft.connectSource(source, id);
    const pending = draft.linkedRowSource(id);

    pending.assertCurrent();
    source.destroy();
    expect(pending.assertCurrent).toThrow('Linked template source changed');
    expect(() => draft.linkedRowSource(id)).toThrow('Linked template source is unavailable');
    disconnect();
    draft.dispose();
  });

  it('follows linked row membership without writing the source, copying row contents or activating rules', () => {
    const archive = blankTemplateDatabase(Layout.Grid, 'Linked');
    const sourceId = archive.views[0].id;
    const source = databaseDocument(
      archive,
      archive.views,
      archive.database_id,
      new Map(archive.rows.map((row) => [String(row.id), String(row.id)]))
    ) as YDoc;
    const localId = uuid();
    const changed = jest.fn();
    const linked = new DraftDatabase(
      { ...archive, rows: [], views: [{ ...archive.views[0], row_orders: [], id: localId }] },
      uuid(),
      true,
      changed
    );
    const original = Y.encodeStateAsUpdate(source);
    const disconnect = linked.connectSource(source, sourceId);
    expect(Y.encodeStateAsUpdate(source)).toEqual(original);
    const root = (source as Y.Doc).getMap('data').get('database') as Y.Map<unknown>;
    const views = root.get('views') as Y.Map<Y.Map<unknown>>;
    const canonical = [...views.values()].find((view) => view.get('is_inline'))!;
    const membership = canonical.get('row_orders') as Y.Array<{ id: string; height: number; is_deleted?: boolean }>;
    const originalRow = membership.get(0);
    const changeTrash = (deleted: boolean) =>
      source.transact(() => {
        membership.delete(0, 1);
        membership.insert(0, [{ ...originalRow, is_deleted: deleted }]);
      });
    const local = (linked.doc as Y.Doc).getMap('data').get('database') as Y.Map<unknown>;
    const tab = (local.get('views') as typeof views).get(localId)!;
    const rows = tab.get('row_orders') as typeof membership;

    changeTrash(true);
    expect(rows.get(0)).toMatchObject({ id: originalRow.id, is_deleted: true });
    membership.push([{ id: uuid(), height: 60 }]);
    changeTrash(false);
    expect(rows.get(0)).toMatchObject({ id: originalRow.id, is_deleted: false });
    const fields = root.get('fields') as Y.Map<Y.Map<unknown>>;
    const firstField = String(archive.fields[0].id);
    const added = fields.get(firstField)!.clone() as Y.Map<unknown>;

    // Native sources store field types as Yrs i64, which Y.Map.clone cannot reinsert.
    setYMapBigInt(fields.get(firstField)!, 'ty', BigInt(0));
    fields.get(firstField)!.set('name', 'Renamed');
    fields.delete(String(archive.fields[1].id));
    added.set('id', 'extra');
    added.set('is_primary', false);
    fields.set('extra', added);
    expect(changed).not.toHaveBeenCalled();
    const saved = parseArchive(linked.snapshot());
    expect(saved.views[0].row_orders).toHaveLength(4);
    expect(saved.fields.find((field) => field.id === firstField)).toMatchObject({ name: 'Renamed', field_type: 0 });
    expect(fields.get(firstField)!.get('ty')).toBe(BigInt(0));
    expect(saved.views[0].field_orders.map((field) => field.id)).toEqual([
      firstField,
      ...archive.fields.slice(2).map((field) => field.id),
      'extra',
    ]);
    expect(saved.rows).toEqual([]);
    expect(saved.row_templates_meta).toBeUndefined();
    expect(views.has(localId)).toBe(false);
    disconnect();
    fields.get(firstField)!.set('name', 'Detached');
    expect((local.get('fields') as typeof fields).get(firstField)!.get('name')).toBe('Renamed');
    linked.dispose();
    source.destroy();
  });
});
