import EventEmitter from 'events';

import { waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import { APP_EVENTS } from '@/application/constants';
import { createField, createFieldWithTypeOption, createRowDoc } from '@/application/database-yjs/__tests__/test-helpers';
import { FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import * as decode from '@/application/database-yjs/decode';
import { DatabaseHistoryRowStore } from '@/application/database-yjs/history-row-store';
import {
  MentionablePerson,
  YDatabase,
  YDatabaseField,
  YDatabaseFields,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';

import { createFeedSearchIndex, FeedSearchData } from '../feed-search';

// The shared helpers create fields in their own Y.Doc. Only a detached
// clone can be inserted into the fixture's database.
function addField(fields: YDatabaseFields, field: YDatabaseField) {
  fields.set(field.get(YjsDatabaseKey.id), field.clone() as YDatabaseField);
}

function databaseFixture() {
  const doc = new Y.Doc() as YDoc;
  const database = new Y.Map() as YDatabase;
  const fields = new Y.Map() as YDatabaseFields;

  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  database.set(YjsDatabaseKey.fields, fields);
  addField(fields, createField('title', FieldType.RichText));
  fields.get('title').set(YjsDatabaseKey.is_primary, true);
  return { doc, database, fields };
}

const users = [{ uid: '42', person_id: 'alice', name: 'Alice', email: 'alice@example.com' }] as MentionablePerson[];

it('indexes visible resolved values and metadata, observes edits, and releases removed source documents', async () => {
  const { database, fields } = databaseFixture();

  addField(fields, createField('person', FieldType.Person));
  addField(fields, createField('author', FieldType.CreatedBy));
  addField(fields, createField('editor', FieldType.LastEditedBy));
  addField(fields, createField('status', FieldType.SingleSelect, { options: [{ id: 'todo', name: 'Ready' }] }));
  const doc = createRowDoc('row', 'database', {
    title: { fieldType: FieldType.RichText, data: 'Post' },
    person: { fieldType: FieldType.Person, data: '["alice"]' },
    status: { fieldType: FieldType.SingleSelect, data: 'todo' },
  });
  const row = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row)!;

  row.set(YjsDatabaseKey.created_by, '42');
  row.set(YjsDatabaseKey.last_edited_by, '42');
  const index = createFeedSearchIndex();
  const input: FeedSearchData = {
    database,
    rows: { row: doc },
    fieldIds: ['title', 'person', 'author', 'editor', 'status'],
    users,
  };

  index.configure(input);
  expect(index.getSnapshot().get('row')).toBe(
    'post alice alice@example.com alice alice@example.com alice alice@example.com ready'
  );
  row.set(YjsDatabaseKey.created_by, '9007199254740991');
  await waitFor(() => expect(index.getSnapshot().get('row')).toContain('appflowy automation'));
  index.configure({ ...input, fieldIds: ['title', 'status'] });
  expect(index.getSnapshot().get('row')).toBe('post ready');
  row.get(YjsDatabaseKey.cells).get('title')!.set(YjsDatabaseKey.data, 'Changed');
  await waitFor(() => expect(index.getSnapshot().get('row')).toBe('changed ready'));
  const replacement = createRowDoc('row', 'database', { title: { fieldType: FieldType.RichText, data: 'Replacement' } });

  index.configure({ ...input, fieldIds: ['title'], rows: { row: replacement } });
  row.get(YjsDatabaseKey.cells).get('title')!.set(YjsDatabaseKey.data, 'Stale');
  await Promise.resolve();
  expect(index.getSnapshot().get('row')).toBe('replacement');
  index.dispose();
  expect(index.getSnapshot().size).toBe(0);
});

it('uses hydrated cached values until the live shell hydrates, without reconfiguration', async () => {
  const { database } = databaseFixture();
  const live = new Y.Doc() as YDoc;
  const cached = createRowDoc('row', 'database', { title: { fieldType: FieldType.RichText, data: 'Cached' } });
  const index = createFeedSearchIndex();

  index.configure({ database, rows: { row: live }, fallbackRows: { row: cached }, fieldIds: ['title'], users: [] });
  expect(index.getSnapshot().get('row')).toBe('cached');
  const hydrated = createRowDoc('row', 'database', { title: { fieldType: FieldType.RichText, data: 'Live' } });

  Y.applyUpdate(live, Y.encodeStateAsUpdate(hydrated));
  await waitFor(() => expect(index.getSnapshot().get('row')).toBe('live'));
  index.dispose();
});

it('indexes hydrated candidates once while unchanged sync registrations complete, and still observes edits', async () => {
  const { database } = databaseFixture();
  const rows = Object.fromEntries(
    Array.from({ length: 1000 }, (_, i) => [
      String(i),
      createRowDoc(String(i), 'database', { title: { fieldType: FieldType.RichText, data: 'Cached title' } }),
    ])
  );
  const ensureRow = jest.fn(async (rowId: string) => rows[rowId]);
  const decodeCell = jest.spyOn(decode, 'decodeCellToText');
  const index = createFeedSearchIndex();
  const input: FeedSearchData = { database, rows, fieldIds: ['title'], users: [], ensureRow };

  try {
    // Clearing and restarting a search must not reindex every row for each
    // batch of registrations that returns the documents already being observed.
    for (let session = 0; session < 2; session++) {
      ensureRow.mockClear();
      decodeCell.mockClear();
      index.configure(input);
      await waitFor(() => expect(ensureRow).toHaveBeenCalledTimes(1000));
      await Promise.all(ensureRow.mock.results.map(({ value }) => value));
      expect(index.getSnapshot().size).toBe(1000);
      expect(decodeCell).toHaveBeenCalledTimes(1000);
      if (session === 0) index.dispose();
    }

    rows['0']
      .getMap(YjsEditorKey.data_section)
      .get(YjsEditorKey.database_row)!
      .get(YjsDatabaseKey.cells)
      .get('title')!
      .set(YjsDatabaseKey.data, 'Changed remotely');
    await waitFor(() => expect(index.getSnapshot().get('0')).toBe('changed remotely'));
  } finally {
    index.dispose();
    decodeCell.mockRestore();
  }
});

function authorRollupFixture(mode = RollupDisplayMode.OriginalList) {
  const source = databaseFixture();
  const link = createFieldWithTypeOption('link', FieldType.Relation, { database_id: 'target' });
  const authors = createFieldWithTypeOption('authors', FieldType.Rollup, {
    relation_field_id: 'link',
    target_field_id: 'actor',
    show_as: mode,
  });

  addField(source.fields, link);
  addField(source.fields, authors);
  return source;
}

it('reads shared relation and rollup options once per rebuild and picks up in-place schema edits', () => {
  const { doc, database, fields } = authorRollupFixture();
  const link = fields.get('link').get(YjsDatabaseKey.type_option).get(String(FieldType.Relation));
  const authors = fields.get('authors').get(YjsDatabaseKey.type_option).get(String(FieldType.Rollup));
  const readLink = jest.spyOn(link, 'toJSON');
  const readAuthors = jest.spyOn(authors, 'toJSON');
  const rows = Object.fromEntries(
    Array.from({ length: 500 }, (_, i) => [
      String(i),
      createRowDoc(String(i), 'source', { link: { fieldType: FieldType.Relation, data: ['related'] } }),
    ])
  );
  const getViewIdFromDatabaseId = jest.fn();
  const index = createFeedSearchIndex();
  const input = { database, rows, fieldIds: ['authors', 'link'], users, getViewIdFromDatabaseId };

  try {
    index.configure(input);
    expect(index.getSnapshot().size).toBe(500);
    expect(readAuthors).toHaveBeenCalledTimes(1);
    expect(readLink).toHaveBeenCalledTimes(1);
    expect(getViewIdFromDatabaseId).toHaveBeenCalledWith('target');

    link.set('database_id', 'updated-target');
    index.configure({ ...input, fieldIds: ['authors'] });
    expect(readAuthors).toHaveBeenCalledTimes(2);
    expect(readLink).toHaveBeenCalledTimes(2);
    expect(getViewIdFromDatabaseId).toHaveBeenCalledWith('updated-target');
  } finally {
    index.dispose();
    readLink.mockRestore();
    readAuthors.mockRestore();
    Object.values(rows).forEach((row) => row.destroy());
    doc.destroy();
  }
});

it('keeps other fields searchable when a rollup has malformed options', () => {
  const { doc, database, fields } = authorRollupFixture();

  fields.get('authors').get(YjsDatabaseKey.type_option).set(String(FieldType.Rollup), 'invalid');
  const row = createRowDoc('card', 'source', { title: { fieldType: FieldType.RichText, data: 'Visible' } });
  const index = createFeedSearchIndex();

  index.configure({ database, rows: { card: row }, fieldIds: ['authors', 'title'], users });
  expect(index.getSnapshot().get('card')).toContain('visible');
  index.dispose();
  row.destroy();
  doc.destroy();
});

it.each([
  [FieldType.CreatedBy, RollupDisplayMode.OriginalList, YjsDatabaseKey.created_by],
  [FieldType.LastEditedBy, RollupDisplayMode.UniqueList, YjsDatabaseKey.last_edited_by],
] as const)('indexes a visible author rollup of type %s without exposing the related title', async (type, mode, key) => {
  const source = authorRollupFixture(mode);
  const target = databaseFixture();

  addField(target.fields, createField('actor', type));
  const relation = new Y.Array();

  relation.push(['related']);
  const doc = createRowDoc('card', 'source', { link: { fieldType: FieldType.Relation, data: relation } });
  const related = createRowDoc('related', 'target', { title: { fieldType: FieldType.RichText, data: 'Hidden title' } });
  const row = related.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row)!;

  row.set(key, '9007199254740991');
  const index = createFeedSearchIndex();
  const input: FeedSearchData = {
    database: source.database,
    rows: { card: doc },
    fieldIds: ['authors'],
    users: [],
    createRow: jest.fn().mockResolvedValue(related),
    loadView: jest.fn().mockResolvedValue(target.doc),
    getViewIdFromDatabaseId: jest.fn().mockResolvedValue('target-view'),
  };

  index.configure(input);
  await waitFor(() => expect(index.getSnapshot().get('card')).toBe('appflowy automation'));
  row.set(key, '42');
  await waitFor(() => expect(index.getSnapshot().get('card')).not.toContain('appflowy automation'));
  // Without a name the card shows the id, but not on a published page.
  expect(index.getSnapshot().get('card')).toBe('42');
  index.configure({ ...input, isPublished: true });
  expect(index.getSnapshot().get('card')).toBe('');
  index.configure({ ...input, users });
  expect(index.getSnapshot().get('card')).toBe('alice');
  index.dispose();
});

it('deduplicates relation targets and observes hydration, deletion, access loss and document reset', async () => {
  const source = databaseFixture();

  addField(source.fields, createFieldWithTypeOption('relation', FieldType.Relation, { database_id: 'target' }));
  const target = databaseFixture();
  const views = new Y.Map();
  const view = new Y.Map();
  const orders = new Y.Array();

  orders.push([{ id: 'related' }]);
  view.set(YjsDatabaseKey.row_orders, orders);
  views.set('view', view);
  target.database.set(YjsDatabaseKey.views, views as never);
  const targetRow = new Y.Doc() as YDoc;
  const createRow = jest.fn().mockResolvedValue(targetRow);
  const loadView = jest.fn().mockResolvedValue(target.doc);
  const getViewIdFromDatabaseId = jest.fn().mockResolvedValue('target-view');
  const eventEmitter = new EventEmitter();
  const rows = Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => {
      const relation = new Y.Array();

      relation.push(['related']);
      return [
        String(i),
        createRowDoc(String(i), 'source', { relation: { fieldType: FieldType.Relation, data: relation } }),
      ];
    })
  );
  const index = createFeedSearchIndex();

  index.configure({
    database: source.database,
    rows,
    fieldIds: ['relation'],
    users: [],
    createRow,
    loadView,
    getViewIdFromDatabaseId,
    eventEmitter,
  });
  await waitFor(() => expect(createRow).toHaveBeenCalledTimes(1));
  expect(loadView).toHaveBeenCalledTimes(1);
  const hydrated = createRowDoc('related', 'target', {
    title: { fieldType: FieldType.RichText, data: 'Related label' },
  });

  Y.applyUpdate(targetRow, Y.encodeStateAsUpdate(hydrated));
  await waitFor(() => expect(index.getSnapshot().get('0')).toBe('related label'));
  orders.delete(0);
  await waitFor(() => expect(index.getSnapshot().get('0')).toBe(''));
  orders.push([{ id: 'related' }]);
  await waitFor(() => expect(index.getSnapshot().get('0')).toBe('related label'));
  target.fields.get('title').set(YjsDatabaseKey.is_primary, false);
  await waitFor(() => expect(index.getSnapshot().get('0')).toBe(''));
  target.fields.get('title').set(YjsDatabaseKey.is_primary, true);
  await waitFor(() => expect(index.getSnapshot().get('0')).toBe('related label'));
  const replacement = new Y.Doc() as YDoc;

  eventEmitter.emit(APP_EVENTS.COLLAB_DOC_RESET, { objectId: 'related', doc: replacement });
  await waitFor(() => expect(index.getSnapshot().get('0')).toBe(''));
  Y.applyUpdate(
    replacement,
    Y.encodeStateAsUpdate(
      createRowDoc('related', 'target', { title: { fieldType: FieldType.RichText, data: 'Replacement' } })
    )
  );
  await waitFor(() => expect(index.getSnapshot().get('0')).toBe('replacement'));
  index.dispose();
  expect(eventEmitter.listenerCount(APP_EVENTS.COLLAB_DOC_RESET)).toBe(0);
});

it('bounds related row requests and ignores pending completions after disposal', async () => {
  const source = databaseFixture();

  addField(source.fields, createFieldWithTypeOption('relation', FieldType.Relation, { database_id: 'target' }));
  const target = databaseFixture();
  const relation = new Y.Array();

  relation.push(Array.from({ length: 30 }, (_, i) => `related-${i}`));
  const row = createRowDoc('row', 'source', { relation: { fieldType: FieldType.Relation, data: relation } });
  const resolvers: Array<(doc: YDoc) => void> = [];
  const createRow = jest.fn(() => new Promise<YDoc>((resolve) => resolvers.push(resolve)));
  const index = createFeedSearchIndex();

  index.configure({
    database: source.database,
    rows: { row },
    fieldIds: ['relation'],
    users: [],
    createRow,
    loadView: jest.fn().mockResolvedValue(target.doc),
    getViewIdFromDatabaseId: jest.fn().mockResolvedValue('target-view'),
  });
  await waitFor(() => expect(createRow).toHaveBeenCalledTimes(8));
  index.dispose();
  resolvers.forEach((resolve) => resolve(new Y.Doc() as YDoc));
  await Promise.resolve();
  await Promise.resolve();
  expect(createRow).toHaveBeenCalledTimes(8);
  expect(index.getSnapshot().size).toBe(0);
});

it('bounds candidate sync work and observes remote values without mounting a card', async () => {
  const { database } = databaseFixture();
  const rows = Object.fromEntries(
    Array.from({ length: 30 }, (_, i) => [
      String(i),
      createRowDoc(String(i), 'database', { title: { fieldType: FieldType.RichText, data: 'Seed' } }),
    ])
  );
  const pending: Array<(doc: YDoc) => void> = [];
  const ensureRow = jest.fn(() => new Promise<YDoc>((resolve) => pending.push(resolve)));
  const index = createFeedSearchIndex();

  index.configure({ database, rows, fieldIds: ['title'], users: [], ensureRow });
  expect(ensureRow).toHaveBeenCalledTimes(8);
  expect(index.getSnapshot().get('0')).toBe('seed');
  const canonical = createRowDoc('0', 'database', { title: { fieldType: FieldType.RichText, data: 'Remote' } });

  pending[0](canonical);
  await waitFor(() => expect(index.getSnapshot().get('0')).toBe('remote'));
  expect(ensureRow).toHaveBeenCalledTimes(9);
  canonical
    .getMap(YjsEditorKey.data_section)
    .get(YjsEditorKey.database_row)!
    .get(YjsDatabaseKey.cells)
    .get('title')!
    .set(YjsDatabaseKey.data, 'Changed remotely');
  await waitFor(() => expect(index.getSnapshot().get('0')).toBe('changed remotely'));
  index.dispose();
  pending.slice(1).forEach((resolve) => resolve(new Y.Doc() as YDoc));
  await Promise.resolve();
  await Promise.resolve();
  expect(ensureRow).toHaveBeenCalledTimes(9);
});

it('resolves relation labels before draining the candidate sync queue', async () => {
  const source = databaseFixture();
  const target = databaseFixture();

  addField(source.fields, createFieldWithTypeOption('relation', FieldType.Relation, { database_id: 'target' }));
  const rows = Object.fromEntries(
    Array.from({ length: 30 }, (_, i) => {
      const relation = new Y.Array();

      relation.push(['related']);
      return [
        String(i),
        createRowDoc(String(i), 'source', { relation: { fieldType: FieldType.Relation, data: relation } }),
      ];
    })
  );
  const pending: Array<(doc: YDoc) => void> = [];
  const ensureRow = jest.fn(() => new Promise<YDoc>((resolve) => pending.push(resolve)));
  const targetRow = createRowDoc('related', 'target', { title: { fieldType: FieldType.RichText, data: 'Related' } });
  const createRow = jest.fn().mockResolvedValue(targetRow);
  const index = createFeedSearchIndex();

  index.configure({
    database: source.database,
    rows,
    fieldIds: ['relation'],
    users: [],
    ensureRow,
    createRow,
    loadView: jest.fn().mockResolvedValue(target.doc),
    getViewIdFromDatabaseId: jest.fn().mockResolvedValue('view'),
  });
  expect(ensureRow).toHaveBeenCalledTimes(8);
  pending[0](rows['0']);
  await waitFor(() => expect(index.getSnapshot().get('0')).toBe('related'));
  expect(createRow).toHaveBeenCalledTimes(1);
  expect(ensureRow.mock.calls.length).toBeLessThan(30);
  index.dispose();
  pending.slice(1).forEach((resolve) => resolve(new Y.Doc() as YDoc));
});


it('searches complete immutable snapshots without retaining row subscriptions or resolving live relations', () => {
  const { doc, database, fields } = databaseFixture();

  database.set(YjsDatabaseKey.id, 'database');
  addField(fields, createFieldWithTypeOption('relation', FieldType.Relation, { database_id: 'external' }));
  const store = new DatabaseHistoryRowStore('history:search');

  for (let i = 0; i < 400; i++) {
    const row = createRowDoc(String(i), 'database', {
      title: { fieldType: FieldType.RichText, data: `Saved ${i}` },
      relation: { fieldType: FieldType.Relation, data: ['external-row'] },
    });

    store.add(String(i), Y.encodeStateAsUpdate(row), 1);
    row.destroy();
  }

  const ensureRow = jest.fn();
  const loadView = jest.fn();
  const createRow = jest.fn();
  const index = createFeedSearchIndex();

  index.configure({ immutable: true, database, rows: store.rows, fieldIds: ['title', 'relation'], users: [], ensureRow, loadView, createRow });
  expect(index.getSnapshot().size).toBe(400);
  expect(index.getSnapshot().get('399')).toContain('saved 399');
  expect(index.getSnapshot().get('399')).toContain('external-row');
  addField(fields, createFieldWithTypeOption('relation', FieldType.Relation, { database_id: 'database' }));
  const sourceRow = createRowDoc('source', 'database', { relation: { fieldType: FieldType.Relation, data: ['399'] } });

  store.add('source', Y.encodeStateAsUpdate(sourceRow), 1);
  sourceRow.destroy();
  index.configure({ immutable: true, database, rows: store.rows, fieldIds: ['relation'], users: [], ensureRow, loadView, createRow });
  expect(index.getSnapshot().get('source')).toBe('saved 399');
  expect(ensureRow).not.toHaveBeenCalled();
  expect(loadView).not.toHaveBeenCalled();
  expect(createRow).not.toHaveBeenCalled();
  expect(store.cachedDocumentCount).toBeLessThanOrEqual(128);
  index.dispose();
  store.destroy();
  doc.destroy();
});
