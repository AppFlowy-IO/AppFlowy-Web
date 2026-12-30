import * as Y from 'yjs';

import { populateNewRowCells } from '@/application/database-yjs/dispatch/new-row-cells';
import { FieldType } from '@/application/database-yjs/database.type';
import { getOrCreateDatabaseHistoryManager } from '@/application/database-yjs/history';
import { applyTemplateCellsToRow, extractTemplateCellsFromRow } from '@/application/database-yjs/template/cell';
import {
  YDatabase,
  YDatabaseCell,
  YDatabaseCells,
  YDatabaseField,
  YDatabaseFields,
  YDatabaseRow,
  YDatabaseView,
  YDatabaseViews,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';

import {
  assertFieldMutation,
  bindVerificationField,
  createNativeVerificationField,
  deleteNativeVerificationField,
  findBoundVerificationFields,
  findVerificationField,
  getVerificationPropertyId,
  getVerificationSourceType,
  readVerificationColumn,
} from '../native';

function fixture(parent?: Y.Map<unknown>, key = 'database') {
  const doc = parent?.doc ?? new Y.Doc();
  const database = (parent ? parent.set(key, new Y.Map()) : doc.getMap('database')) as YDatabase;
  const fields = new Y.Map() as YDatabaseFields;
  const views = new Y.Map() as YDatabaseViews;
  const view = new Y.Map() as YDatabaseView;

  database.set(YjsDatabaseKey.fields, fields);
  database.set(YjsDatabaseKey.views, views);
  views.set('view', view);
  view.set(YjsDatabaseKey.field_orders, new Y.Array());
  view.set(YjsDatabaseKey.field_settings, new Y.Map());
  view.set(YjsDatabaseKey.filters, new Y.Array());
  view.set(YjsDatabaseKey.sorts, new Y.Array());
  return { doc, database, fields, view };
}

function addTextField(fields: YDatabaseFields, id = 'text') {
  const field = new Y.Map() as YDatabaseField;

  field.set(YjsDatabaseKey.id, id);
  field.set(YjsDatabaseKey.type, FieldType.RichText);
  const options = new Y.Map();

  options.set('0', new Y.Map([['original', 'preserved']]));
  field.set(YjsDatabaseKey.type_option, options);
  fields.set(id, field);
  return field;
}

describe('native Verification lifecycle', () => {
  it('creates exactly one real field in native field orders, with Cloud binding and no cells', () => {
    const f = fixture();
    const id = createNativeVerificationField(f.database, 'generation-a');
    const field = findVerificationField(f.database)!;

    expect(field.get(YjsDatabaseKey.id)).toBe(id);
    expect(Number(field.get(YjsDatabaseKey.type))).toBe(FieldType.Verification);
    expect(getVerificationPropertyId(field)).toBe('generation-a');
    expect(f.view.get(YjsDatabaseKey.field_orders).toJSON()).toEqual([{ id }]);
    expect(() => createNativeVerificationField(f.database, 'generation-b')).toThrow('already exists');
    expect(f.fields.size).toBe(1);
  });

  it('preserves original options, field identity and the source hint across rebinding', () => {
    const f = fixture();
    const field = addTextField(f.fields);
    const original = field.get(YjsDatabaseKey.type_option).get('0');

    bindVerificationField(f.database, field, 'a');
    bindVerificationField(f.database, field, 'b');
    expect(f.fields.get('text')).toBe(field);
    expect(field.get(YjsDatabaseKey.type_option).get('0')).toBe(original);
    expect(original.toJSON()).toEqual({ original: 'preserved' });
    expect(getVerificationSourceType(field)).toBe(FieldType.RichText);
    expect(getVerificationPropertyId(field)).toBe('b');
  });

  it('rejects stale or unguarded mutations without deleting a rebound generation', () => {
    const f = fixture();
    const field = addTextField(f.fields);

    bindVerificationField(f.database, field, 'b');
    expect(() => assertFieldMutation(field)).toThrow('changed');
    const column = { fieldId: 'text', propertyId: 'b', keepsRecords: false };

    expect(() => deleteNativeVerificationField(f.database, { ...column, propertyId: 'a' })).toThrow('changed');
    expect(f.fields.get('text')).toBe(field);
    deleteNativeVerificationField(f.database, column);
    expect(f.fields.has('text')).toBe(false);
  });

  it.each([
    { title: 'brings back a column whose records were kept', keepsRecords: true },
    { title: 'cannot bring back a column whose records are gone', keepsRecords: false },
  ])('undo $title', ({ keepsRecords }) => {
    const doc = new Y.Doc() as YDoc;
    const { database, fields, view } = fixture(doc.getMap(YjsEditorKey.data_section), YjsEditorKey.database);
    const fieldId = createNativeVerificationField(database, 'a');

    addTextField(fields);
    view.get(YjsDatabaseKey.field_orders).push([{ id: 'text' }]);
    const history = getOrCreateDatabaseHistoryManager(doc);

    deleteNativeVerificationField(database, { fieldId, propertyId: 'a', keepsRecords });
    expect([...fields.keys()]).toEqual(['text']);
    history.undo();
    expect(getVerificationPropertyId(fields.get(fieldId))).toBe(keepsRecords ? 'a' : '');
    expect(view.get(YjsDatabaseKey.field_orders).toJSON()).toEqual([...(keepsRecords ? [{ id: fieldId }] : []), { id: 'text' }]);
  });

  it('agrees on one column when two people add the property at the same moment', () => {
    const mine = fixture();
    const theirs = new Y.Doc();

    Y.applyUpdate(theirs, Y.encodeStateAsUpdate(mine.doc));
    const theirDatabase = theirs.getMap('database') as YDatabase;
    // Cloud gives both people the same property. Neither document knows about the other column yet.
    const ids = [createNativeVerificationField(mine.database, 'a'), createNativeVerificationField(theirDatabase, 'a')];

    Y.applyUpdate(theirs, Y.encodeStateAsUpdate(mine.doc));
    Y.applyUpdate(mine.doc, Y.encodeStateAsUpdate(theirs));
    const [first, second] = [...ids].sort();

    for (const database of [mine.database, theirDatabase]) {
      expect(findBoundVerificationFields(database, 'a').map((field) => field.get(YjsDatabaseKey.id))).toEqual([first, second]);
      expect(findVerificationField(database, 'a')?.get(YjsDatabaseKey.id)).toBe(first);
      expect(() => createNativeVerificationField(database, 'a')).toThrow('already exists');
    }
  });

  it('prefers a column of the current property to one that lost it, whatever their IDs are', () => {
    const f = fixture();
    const [stale, bound] = ['1', '2'].map((id) => addTextField(f.fields, id));

    bindVerificationField(f.database, stale, 'old');
    // The other column came from another client.
    f.doc.transact(() => {
      bound.get(YjsDatabaseKey.type_option).set(String(FieldType.Verification), new Y.Map([[YjsDatabaseKey.property_id, 'current']]));
      bound.set(YjsDatabaseKey.type, FieldType.Verification);
    });
    expect(findVerificationField(f.database, 'current')).toBe(bound);
    expect(findBoundVerificationFields(f.database, 'current')).toEqual([bound]);
    // Without a bound column the first one is the one to reconnect, also beside another.
    expect(findVerificationField(f.database, 'next')).toBe(stale);
    bindVerificationField(f.database, stale, 'next');
    expect(findVerificationField(f.database, 'next')).toBe(stale);
    expect(findBoundVerificationFields(f.database, undefined)).toEqual([]);
  });

  it.each([
    { title: 'the only column', columns: ['current'], keepsRecords: false },
    { title: 'a column beside one with the same property', columns: ['current', 'current'], keepsRecords: true },
    { title: 'a column beside one that lost its property', columns: ['current', 'old'], keepsRecords: false },
    { title: 'a column beside one that was never connected', columns: ['current', ''], keepsRecords: false },
    { title: 'a column that lost its property', columns: ['old'], keepsRecords: true },
    { title: 'a column that lost its property beside a connected one', columns: ['old', 'current'], keepsRecords: true },
    { title: 'a column that was never connected', columns: [''], keepsRecords: true },
    { title: 'the column of a copied database', columns: [''], current: '', keepsRecords: true },
    { title: 'a column whose property is gone', columns: ['old'], current: '', keepsRecords: true },
    // As long as the current property is not known, only the columns can tell.
    { title: 'the only column, without an answer from Cloud', columns: ['a'], current: undefined, keepsRecords: false },
    { title: 'one of two equal columns, without an answer', columns: ['a', 'a'], current: undefined, keepsRecords: true },
    { title: 'an empty column, without an answer', columns: [''], current: undefined, keepsRecords: true },
  ])('knows whether the records outlive $title', ({ columns, keepsRecords, ...rest }) => {
    const current = 'current' in rest ? rest.current : 'current';
    const f = fixture();

    columns.forEach((propertyId, index) => {
      const field = addTextField(f.fields, `column-${index}`);

      field.get(YjsDatabaseKey.type_option).set(String(FieldType.Verification), new Y.Map([[YjsDatabaseKey.property_id, propertyId]]));
      field.set(YjsDatabaseKey.type, FieldType.Verification);
    });
    expect(readVerificationColumn(f.database, 'column-0', current)).toEqual({
      fieldId: 'column-0',
      propertyId: columns[0],
      keepsRecords,
    });
    addTextField(f.fields);
    expect(readVerificationColumn(f.database, 'text', 'current')).toBeUndefined();
  });

  it('does not write or export Verification values through templates and defaults', () => {
    const f = fixture();
    const id = createNativeVerificationField(f.database, 'a');
    const row = new Y.Doc().getMap('row') as YDatabaseRow;

    row.set(YjsDatabaseKey.cells, new Y.Map());
    const values = { [id]: { type: 'text' as const, value: 'Verified' } };

    expect(applyTemplateCellsToRow(row, f.database, values)).toEqual({});
    expect(row.get(YjsDatabaseKey.cells).size).toBe(0);
    expect(extractTemplateCellsFromRow(row, f.database)).toEqual({});
  });
});


it('ignores Verification values in raw row creation and calendar draft snapshots', () => {
  const f = fixture();
  const id = createNativeVerificationField(f.database, 'a');
  const row = new Y.Doc().getMap('row') as YDatabaseRow;

  row.set(YjsDatabaseKey.cells, new Y.Map());
  populateNewRowCells({ row, database: f.database, cellsData: { [id]: 'Verified' } });
  expect(row.get(YjsDatabaseKey.cells).size).toBe(0);
  const draft = new Y.Doc().getMap('cells') as YDatabaseCells;
  const cell = new Y.Map() as YDatabaseCell;

  cell.set(YjsDatabaseKey.field_type, FieldType.RichText);
  cell.set(YjsDatabaseKey.data, 'Preserved source data');
  draft.set(id, cell);
  populateNewRowCells({ row, database: f.database, initialCells: draft });
  expect(row.get(YjsDatabaseKey.cells).size).toBe(0);
});
