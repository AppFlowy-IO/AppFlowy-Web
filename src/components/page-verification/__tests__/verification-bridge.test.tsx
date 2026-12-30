import { act, render, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import {
  isExternalFieldPending,
  readsExternalField,
  readVerificationFieldSnapshot,
} from '@/application/database-yjs/external-fields';
import { createFields } from '@/application/database-yjs/fields/formula/__tests__/fixture';
import { PageVerification } from '@/application/page-verification/types';
import { batchPageVerification, getVerificationProperty } from '@/application/services/js-services/http/page-verification-api';
import { YDatabase, YDatabaseFields, YDatabaseView, YDatabaseViews, YDoc, YjsDatabaseKey as K, YjsEditorKey } from '@/application/types';

import { VerificationDatabaseValues } from '../VerificationDatabaseValues';

jest.mock('@/application/publish', () => ({ usePublishContext: () => undefined }));
jest.mock('@/components/main/app.hooks', () => ({ useAuthenticatedUserIdOptional: () => 'bridge-user' }));
jest.mock('@/application/services/js-services/http/page-verification-api', () => ({
  batchPageVerification: jest.fn(), getVerificationProperty: jest.fn(),
}));

it('watches the raw row set, shares linked-view readers, and requires fresh authorization after closing', async () => {
  const databaseDoc = new Y.Doc() as YDoc;
  const database = new Y.Map() as YDatabase;
  const fields = createFields([{ id: 'field', name: 'Verification', type: FieldType.Verification, typeOption: { property_id: 'generation' } }]).clone() as YDatabaseFields;
  const view = new Y.Map() as YDatabaseView;
  const views = new Y.Map() as YDatabaseViews;

  view.set(K.row_orders, Y.Array.from([{ id: 'visible', height: 44 }, { id: 'filtered-out', height: 44 }]));
  views.set('view', view);
  database.set(K.id, databaseDoc.guid);
  database.set(K.fields, fields);
  database.set(K.views, views);
  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  const context: DatabaseContextState = { databaseDoc, databasePageId: 'view', activeViewId: 'view', workspaceId: 'workspace', readOnly: false, rowMap: {} };
  const property = { id: 'generation', database_id: databaseDoc.guid };
  const state = (target_id: string): PageVerification => ({ target_id, database_id: databaseDoc.guid, property, verification: null, status: 'unverified', eligible: true, can_edit: true });

  (getVerificationProperty as jest.Mock).mockResolvedValue({ property, eligible: true, can_edit: true });
  (batchPageVerification as jest.Mock).mockImplementation((_workspace, ids: string[]) => Promise.resolve({ items: ids.map(state), targets: Object.fromEntries(ids.map((id) => [id, id])) }));
  const host = (second: boolean) => <DatabaseContext.Provider value={context}>
    <VerificationDatabaseValues />
    {second && <VerificationDatabaseValues />}
  </DatabaseContext.Provider>;
  const mounted = render(host(true));
  const field = fields.get('field');
  const content = database.toJSON();

  await waitFor(() => expect(readVerificationFieldSnapshot(field, 'filtered-out')?.status).toBe('unverified'));
  expect(batchPageVerification).toHaveBeenCalledWith('workspace', expect.arrayContaining(['visible', 'filtered-out']));
  mounted.rerender(host(false));
  expect(readVerificationFieldSnapshot(field, 'visible')?.status).toBe('unverified');
  mounted.unmount();
  expect(readVerificationFieldSnapshot(field, 'visible')).toBeUndefined();

  let finish!: (value: unknown) => void;

  (batchPageVerification as jest.Mock).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const reopened = render(host(false));

  await waitFor(() => expect(finish).toBeDefined());
  expect(readVerificationFieldSnapshot(field, 'visible')).toBeUndefined();
  await act(async () => { finish({ items: [state('visible'), state('filtered-out')], targets: { visible: 'visible', 'filtered-out': 'filtered-out' } }); });
  await waitFor(() => expect(readVerificationFieldSnapshot(field, 'visible')?.status).toBe('unverified'));
  expect(database.toJSON()).toEqual(content);
  reopened.unmount();
});

it('preserves existing snapshots and subscriptions when rows are added or removed', async () => {
  const databaseDoc = new Y.Doc() as YDoc;
  const database = new Y.Map() as YDatabase;
  const fields = createFields([{ id: 'field', name: 'Verification', type: FieldType.Verification, typeOption: { property_id: 'generation' } }]).clone() as YDatabaseFields;
  const view = new Y.Map() as YDatabaseView;
  const views = new Y.Map() as YDatabaseViews;

  view.set(K.row_orders, Y.Array.from([{ id: 'existing', height: 44 }]));
  views.set('view', view);
  database.set(K.id, databaseDoc.guid);
  database.set(K.fields, fields);
  database.set(K.views, views);
  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  const context: DatabaseContextState = { databaseDoc, databasePageId: 'view', activeViewId: 'view', workspaceId: 'review-workspace', readOnly: false, rowMap: {} };
  const property = { id: 'generation', database_id: databaseDoc.guid };
  const state = (target_id: string): PageVerification => ({ target_id, database_id: databaseDoc.guid, property, verification: null, status: 'unverified', eligible: true, can_edit: true });

  (getVerificationProperty as jest.Mock).mockResolvedValue({ property, eligible: true, can_edit: true });
  (batchPageVerification as jest.Mock).mockImplementation((_workspace, ids: string[]) => Promise.resolve({ items: ids.map(state), targets: Object.fromEntries(ids.map((id) => [id, id])) }));
  const mounted = render(<DatabaseContext.Provider value={context}><VerificationDatabaseValues /></DatabaseContext.Provider>);
  const field = fields.get('field');

  try {
    await waitFor(() => expect(readVerificationFieldSnapshot(field, 'existing')?.status).toBe('unverified'));
    (batchPageVerification as jest.Mock).mockClear();
    (batchPageVerification as jest.Mock).mockImplementation(() => new Promise(() => undefined));
    await act(async () => { view.get(K.row_orders).push([{ id: 'new-row', height: 44 }]); });
    expect(readVerificationFieldSnapshot(field, 'existing')?.status).toBe('unverified');
    expect(batchPageVerification).toHaveBeenCalledTimes(1);
    expect(batchPageVerification).toHaveBeenCalledWith('review-workspace', ['new-row']);
    await act(async () => { view.get(K.row_orders).delete(1, 1); });
    expect(readVerificationFieldSnapshot(field, 'existing')?.status).toBe('unverified');
    expect(batchPageVerification).toHaveBeenCalledTimes(1);
  } finally { mounted.unmount(); }
});

describe('a status counts as on its way', () => {
  function open(workspaceId: string) {
    const databaseDoc = new Y.Doc() as YDoc;
    const database = new Y.Map() as YDatabase;
    // Two people who add the property at the same moment get two columns.
    const fields = createFields(
      ['first', 'second'].map((id) => ({
        id,
        name: 'Verification',
        type: FieldType.Verification,
        typeOption: { property_id: 'generation' },
      }))
    ).clone() as YDatabaseFields;
    const view = new Y.Map() as YDatabaseView;
    const views = new Y.Map() as YDatabaseViews;

    view.set(K.row_orders, Y.Array.from([{ id: 'row', height: 44 }]));
    views.set('view', view);
    database.set(K.id, databaseDoc.guid);
    database.set(K.fields, fields);
    database.set(K.views, views);
    databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
    const context: DatabaseContextState = { databaseDoc, databasePageId: 'view', activeViewId: 'view', workspaceId, readOnly: false, rowMap: {} };
    const isLoading = () =>
      ['first', 'second'].map((id) => {
        const field = fields.get(id);

        return readsExternalField(field) && isExternalFieldPending(field, 'row');
      });
    const mounted = render(<DatabaseContext.Provider value={context}><VerificationDatabaseValues /></DatabaseContext.Provider>);

    return { ...mounted, isLoading, property: { id: 'generation', database_id: databaseDoc.guid } };
  }

  it('from the start until the answer for the row', async () => {
    let answerProperty!: (value: unknown) => void;
    let answerRows!: (value: unknown) => void;

    (getVerificationProperty as jest.Mock).mockReturnValue(new Promise((resolve) => { answerProperty = resolve; }));
    (batchPageVerification as jest.Mock).mockReturnValue(new Promise((resolve) => { answerRows = resolve; }));
    const { isLoading, property, unmount } = open('loading-workspace');

    await waitFor(() => expect(answerProperty).toBeDefined());
    expect(isLoading()).toEqual([true, true]);
    await act(async () => answerProperty({ property, eligible: true, can_edit: true }));
    await waitFor(() => expect(answerRows).toBeDefined());
    expect(isLoading()).toEqual([true, true]);
    // The server leaves out a row that it does not know.
    await act(async () => answerRows({ items: [], targets: {} }));
    await waitFor(() => expect(isLoading()).toEqual([false, false]));
    unmount();
  });

  it('but not without the permission to read it', async () => {
    (getVerificationProperty as jest.Mock).mockRejectedValue({ code: 1012, message: 'Not enough permissions' });
    const { isLoading, unmount } = open('denied-workspace');

    await waitFor(() => expect(isLoading()).toEqual([false, false]));
    unmount();
  });
});

it('gives two columns of one property the same records, and keeps them when one column goes', async () => {
  const databaseDoc = new Y.Doc() as YDoc;
  const database = new Y.Map() as YDatabase;
  const column = (id: string, property_id: string) => ({ id, name: 'Verification', type: FieldType.Verification, typeOption: { property_id } });
  const fields = createFields([column('b', 'generation'), column('a', 'generation'), column('0', 'old-generation')]).clone() as YDatabaseFields;
  const view = new Y.Map() as YDatabaseView;
  const views = new Y.Map() as YDatabaseViews;

  view.set(K.row_orders, Y.Array.from([{ id: 'row', height: 44 }]));
  views.set('view', view);
  database.set(K.id, databaseDoc.guid);
  database.set(K.fields, fields);
  database.set(K.views, views);
  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  const context: DatabaseContextState = { databaseDoc, databasePageId: 'view', activeViewId: 'view', workspaceId: 'two-columns', readOnly: false, rowMap: {} };
  const property = { id: 'generation', database_id: databaseDoc.guid };
  const state = (target_id: string): PageVerification => ({ target_id, database_id: databaseDoc.guid, property, verification: null, status: 'unverified', eligible: true, can_edit: true });

  (getVerificationProperty as jest.Mock).mockResolvedValue({ property, eligible: true, can_edit: true });
  (batchPageVerification as jest.Mock).mockImplementation((_workspace, ids: string[]) => Promise.resolve({ items: ids.map(state), targets: Object.fromEntries(ids.map((id) => [id, id])) }));
  const mounted = render(<DatabaseContext.Provider value={context}><VerificationDatabaseValues /></DatabaseContext.Provider>);
  const [first, second, stale] = ['a', 'b', '0'].map((id) => fields.get(id));

  await waitFor(() => expect(readVerificationFieldSnapshot(first, 'row')?.status).toBe('unverified'));
  expect(readVerificationFieldSnapshot(second, 'row')?.status).toBe('unverified');
  expect(readVerificationFieldSnapshot(stale, 'row')).toBeUndefined();
  (batchPageVerification as jest.Mock).mockClear();
  await act(async () => { fields.delete('a'); });
  expect(readVerificationFieldSnapshot(second, 'row')?.status).toBe('unverified');
  expect(batchPageVerification).not.toHaveBeenCalled();
  mounted.unmount();
});
