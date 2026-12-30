import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { v4 as uuid } from 'uuid';
import * as Y from 'yjs';

import { ERROR_CODE } from '@/application/constants';
import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import { captureDatabaseArchive, databaseDocument } from '@/application/database-yjs/creation/row-template-graph-data';
import { DraftDatabase } from '@/application/database-yjs/template/draft-database';
import { blankTemplateDatabase } from '@/application/database-yjs/template/draft-layout';
import * as api from '@/application/services/js-services/http/page-verification-api';
import {
  DatabaseViewLayout,
  YDatabase,
  YDatabaseFields,
  YDatabaseViews,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { updateServerInfo } from '@/utils/server-info';

import { useDatabaseVerification } from '../database';
import {
  createNativeVerificationField,
  findBoundVerificationFields,
  getVerificationPropertyId,
  getVerificationSourceType,
} from '../native';
import { verificationStore } from '../store';
import type { VerificationPropertyState } from '../types';

let mockUserId = 'user';

jest.mock('@/components/main/app.hooks', () => ({ useAuthenticatedUserIdOptional: () => mockUserId }));
jest.mock('@/application/publish', () => ({ usePublishContext: () => undefined }));
jest.mock('@/application/services/js-services/http/page-verification-api', () => ({
  getVerificationProperty: jest.fn(), createVerificationProperty: jest.fn(), deleteVerificationProperty: jest.fn(),
  clearVerificationProperty: jest.fn(), setVerificationViewSettings: jest.fn(), batchPageVerification: jest.fn(),
}));

let sequence = 0;

function fixture() {
  const databaseDoc = new Y.Doc() as YDoc;
  const database = new Y.Map() as YDatabase;
  const databaseId = `lifecycle-${++sequence}`;

  database.set(YjsDatabaseKey.id, databaseId);
  database.set(YjsDatabaseKey.fields, new Y.Map() as YDatabaseFields);
  database.set(YjsDatabaseKey.views, new Y.Map() as YDatabaseViews);
  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  let readOnly = false;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <DatabaseContext.Provider value={{ databaseDoc, databasePageId: 'view', activeViewId: 'view', workspaceId: 'workspace', rowMap: {}, readOnly } as DatabaseContextState}>
      {children}
    </DatabaseContext.Provider>
  );
  const property = { id: 'generation-a', database_id: databaseId, workspace_id: 'workspace' };
  const state = { eligible: true, can_edit: true, property: null, views: {} } as VerificationPropertyState;

  (api.getVerificationProperty as jest.Mock).mockImplementation(async () => state);
  return { database, databaseId, wrapper, property, state, setReadOnly: (value: boolean) => { readOnly = value; } };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUserId = 'user';
});

describe('authenticated native Verification lifecycle', () => {
  it('supports ordinary page headers outside a database context', () => {
    const { result } = renderHook(useDatabaseVerification);

    expect(result.current.store).toBeUndefined();
    expect(result.current.field).toBeUndefined();
    expect(api.getVerificationProperty).not.toHaveBeenCalled();
  });

  it('does not ask an older server, but asks it after its update', async () => {
    const f = fixture();
    const say = (enable_page_verification?: boolean) =>
      updateServerInfo(getCloudBaseURL(), {
        status: 'available',
        info: { enable_page_history: true, enable_page_verification },
      });

    say();
    const { result } = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    expect(result.current.store).toBeUndefined();
    expect(api.getVerificationProperty).not.toHaveBeenCalled();
    act(() => say(true));
    await waitFor(() => expect(result.current.state?.can_edit).toBe(true));
    expect(api.getVerificationProperty).toHaveBeenCalledTimes(1);
  });

  it('does not commit a created Cloud binding after editing permission is lost', async () => {
    const f = fixture();
    let resolveCreate!: (property: typeof f.property) => void;

    (api.createVerificationProperty as jest.Mock).mockImplementation(() => new Promise((resolve) => { resolveCreate = resolve; }));
    const { result, rerender } = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    await waitFor(() => expect(result.current.state?.can_edit).toBe(true));
    let pending!: Promise<void>;

    act(() => { pending = result.current.create(); });
    f.setReadOnly(true);
    rerender();
    await act(async () => {
      resolveCreate(f.property);
      await expect(pending).rejects.toThrow('not editable');
    });
    expect(f.database.get(YjsDatabaseKey.fields).size).toBe(0);
  });

  it('rejects a captured dialog action after permission loss and recovery', async () => {
    const f = fixture();

    f.state.property = f.property as VerificationPropertyState['property'];
    const id = createNativeVerificationField(f.database, f.property.id);
    const { result, rerender } = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    await waitFor(() => expect(result.current.fieldId).toBe(id));
    const column = result.current.readColumn(id)!;
    const capturedRemove = result.current.remove;

    f.setReadOnly(true);
    rerender();
    f.setReadOnly(false);
    rerender();
    await expect(capturedRemove(column)).rejects.toThrow('Please reopen it');
    expect(api.deleteVerificationProperty).not.toHaveBeenCalled();
    expect(f.database.get(YjsDatabaseKey.fields).has(id)).toBe(true);
  });

  it('rejects a captured action after authenticated account changes', async () => {
    const f = fixture();

    f.state.property = f.property as VerificationPropertyState['property'];
    const id = createNativeVerificationField(f.database, f.property.id);
    const { result, rerender } = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    await waitFor(() => expect(result.current.field).toBeDefined());
    const column = result.current.readColumn(id)!;
    const capturedClear = result.current.clear;

    await act(async () => {
      mockUserId = 'other-user';
      rerender();
    });
    await expect(capturedClear(column)).rejects.toThrow('Please reopen it');
    expect(api.clearVerificationProperty).not.toHaveBeenCalled();
  });

  it('discards dormant property authorization and refetches after an in-flight teardown', async () => {
    const f = fixture();
    let completeOld!: (value: VerificationPropertyState) => void;
    let completeFresh!: (value: VerificationPropertyState) => void;

    (api.getVerificationProperty as jest.Mock)
      .mockImplementationOnce(() => new Promise((resolve) => { completeOld = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { completeFresh = resolve; }));
    const first = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    await waitFor(() => expect(api.getVerificationProperty).toHaveBeenCalledTimes(1));
    first.unmount();
    const reopened = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    expect(reopened.result.current.state).toBeUndefined();
    await act(async () => { completeOld({ ...f.state, can_edit: true }); });
    await waitFor(() => expect(api.getVerificationProperty).toHaveBeenCalledTimes(2));
    expect(reopened.result.current.state).toBeUndefined();
    await act(async () => { completeFresh({ ...f.state, can_edit: false }); });
    expect(reopened.result.current.state?.can_edit).toBe(false);
  });

  it('leaves the statuses on screen that arrived before the property', async () => {
    const f = fixture();
    const property = f.property as VerificationPropertyState['property'];
    const statuses: (string | undefined)[] = [];
    const claims = verificationStore('workspace', mockUserId);

    f.state.property = property;
    (api.batchPageVerification as jest.Mock).mockResolvedValue({
      items: [{ target_id: 'row', database_id: f.databaseId, property, verification: null, status: 'unverified' }],
      targets: { row: 'row' },
    });
    const stop = claims.subscribe('row', () => statuses.push(claims.snapshot('row').data?.status));

    await waitFor(() => expect(statuses).toEqual(['unverified']));
    const { result, unmount } = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    await waitFor(() => expect(result.current.state?.property).toEqual(property));
    expect(statuses).toEqual(['unverified']);
    stop();
    unmount();
  });

  describe('after a failed request', () => {
    const opened = async () => {
      const f = fixture();

      f.state.property = f.property as VerificationPropertyState['property'];
      f.state.views = { view: { grouping: { hidden: [] } } } as unknown as VerificationPropertyState['views'];
      const id = createNativeVerificationField(f.database, f.property.id);
      const { result } = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

      await waitFor(() => expect(result.current.fieldId).toBe(id));
      return { ...f, id, result };
    };

    it('keeps the property and its groups, and soon asks again', async () => {
      const { id, result } = await opened();
      const refresh = api.getVerificationProperty as jest.Mock;

      jest.useFakeTimers();
      try {
        refresh.mockRejectedValueOnce({ code: -1, message: 'Network Error' });
        await act(async () => { await result.current.store!.refresh().catch(() => undefined); });
        expect(result.current.fieldId).toBe(id);
        expect(result.current.settings.grouping).toEqual({ hidden: [] });
        const calls = refresh.mock.calls.length;

        await act(async () => { jest.advanceTimersByTime(5_000); });
        expect(refresh).toHaveBeenCalledTimes(calls + 1);
      } finally { jest.useRealTimers(); }
    });

    it('asks less often each time, and then only at the normal pace', async () => {
      const { result } = await opened();
      const refresh = api.getVerificationProperty as jest.Mock;

      // The regular check was started before and does not run on this clock.
      jest.useFakeTimers();
      try {
        refresh.mockRejectedValue({ code: -1, message: 'Not found' });
        await act(async () => { await result.current.store!.refresh().catch(() => undefined); });
        const calls = refresh.mock.calls.length;
        const after = async (ms: number) => {
          await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
          return refresh.mock.calls.length - calls;
        };

        expect(await after(5_000)).toBe(1);
        expect(await after(9_999)).toBe(1);
        expect(await after(1)).toBe(2);
        expect(await after(20_000)).toBe(3);
        expect(await after(60_000)).toBe(3);
      } finally { jest.useRealTimers(); }
    });

    it('drops the property when the server refuses access', async () => {
      const { result } = await opened();

      (api.getVerificationProperty as jest.Mock).mockRejectedValue({ code: ERROR_CODE.NOT_HAS_PERMISSION, message: 'No access' });
      await act(async () => { await result.current.store!.refresh().catch(() => undefined); });
      expect(result.current.fieldId).toBeUndefined();
      expect(result.current.state).toBeUndefined();
    });
  });

  it('repairs an unbound native field without replacing its ID or source options', async () => {
    const f = fixture();
    const id = createNativeVerificationField(f.database, 'old-generation');

    f.state.property = f.property as VerificationPropertyState['property'];
    (api.createVerificationProperty as jest.Mock).mockResolvedValue(f.property);
    const { result } = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    await waitFor(() => expect(result.current.state?.can_edit).toBe(true));
    expect(result.current.fieldId).toBeUndefined();
    expect(result.current.nativeFieldId).toBe(id);
    await act(async () => { await result.current.create(); });
    const field = f.database.get(YjsDatabaseKey.fields).get(id);

    expect(getVerificationPropertyId(field)).toBe(f.property.id);
    expect(getVerificationSourceType(field)).toBe(FieldType.RichText);
    expect(result.current.fieldId).toBe(id);
  });

  it('connects a column to the property that Cloud has now, not to the last known one', async () => {
    const f = fixture();
    const id = createNativeVerificationField(f.database, 'old-generation');
    const replacement = { ...f.property, id: 'generation-b' };

    // Somebody has deleted this property and added it again since the last answer.
    f.state.property = f.property as VerificationPropertyState['property'];
    (api.createVerificationProperty as jest.Mock).mockResolvedValue(replacement);
    const { result } = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    await waitFor(() => expect(result.current.state?.can_edit).toBe(true));
    await act(async () => { await result.current.create(); });
    expect(getVerificationPropertyId(f.database.get(YjsDatabaseKey.fields).get(id))).toBe(replacement.id);
  });

  it.each([
    { title: 'lost the connection to them', bound: 'old-generation', isCopy: false },
    // Cloud gives a copied database no property, and its column no longer names one.
    { title: 'belongs to a copied database', bound: '', isCopy: true },
  ])('leaves the records alone when the deleted column $title', async ({ bound, isCopy }) => {
    const f = fixture();
    const id = createNativeVerificationField(f.database, bound || 'original');

    if (isCopy) {
      f.database.get(YjsDatabaseKey.fields).get(id)
        .get(YjsDatabaseKey.type_option)
        .get(String(FieldType.Verification))
        .set(YjsDatabaseKey.property_id, '');
    }

    f.state.property = isCopy ? null : (f.property as VerificationPropertyState['property']);
    const { result } = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    await waitFor(() => expect(result.current.state?.can_edit).toBe(true));
    const column = result.current.readColumn(id)!;

    expect(column.keepsRecords).toBe(true);
    await act(async () => { await result.current.remove(column); });
    expect(api.deleteVerificationProperty).not.toHaveBeenCalled();
    expect(f.database.get(YjsDatabaseKey.fields).size).toBe(0);
  });
});

describe('a linked grid in a row template', () => {
  /** The template has its own copy of the columns. The rows and their records are the real ones. */
  async function open() {
    const archive = blankTemplateDatabase(DatabaseViewLayout.Grid, 'Policies');
    const viewId = archive.views[0].id;
    const source = databaseDocument(
      archive,
      archive.views,
      archive.database_id,
      new Map(archive.rows.map((row) => [String(row.id), String(row.id)]))
    ) as YDoc;
    const read = (doc: YDoc) => doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
    const id = createNativeVerificationField(read(source), 'generation-a');
    const preview = new DraftDatabase(captureDatabaseArchive(source, archive.database_id), uuid(), true, jest.fn());

    preview.connectSource(source, viewId);
    (api.getVerificationProperty as jest.Mock).mockResolvedValue({
      eligible: true,
      can_edit: true,
      property: { id: 'generation-a', database_id: archive.database_id, workspace_id: 'workspace' },
      views: {},
    });
    const context = { databaseDoc: preview.doc, databasePageId: viewId, activeViewId: viewId, workspaceId: 'workspace', rowMap: {}, readOnly: false };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DatabaseContext.Provider value={context as unknown as DatabaseContextState}>{children}</DatabaseContext.Provider>
    );
    const hook = renderHook(useDatabaseVerification, { wrapper });

    await waitFor(() => expect(hook.result.current.fieldId).toBe(id));
    return { id, hook, real: read(source).get(YjsDatabaseKey.fields), copy: read(preview.doc).get(YjsDatabaseKey.fields) };
  }

  it('deletes its column without the records of the real database', async () => {
    const f = await open();
    const column = f.hook.result.current.readColumn(f.id)!;

    expect(column.keepsRecords).toBe(true);
    await act(async () => { await f.hook.result.current.remove(column); });
    expect(api.deleteVerificationProperty).not.toHaveBeenCalled();
    expect(f.copy.has(f.id)).toBe(false);
    expect(getVerificationPropertyId(f.real.get(f.id))).toBe('generation-a');
  });

  it('changes its column without the records of the real database', async () => {
    const f = await open();

    await act(async () => { await f.hook.result.current.releaseRecords(f.hook.result.current.readColumn(f.id)!); });
    expect(api.deleteVerificationProperty).not.toHaveBeenCalled();
  });

  it('is not the place to add the property to the real database', async () => {
    const f = await open();

    expect(f.hook.result.current.isColumnCopy).toBe(true);
    await expect(f.hook.result.current.create()).rejects.toThrow('not editable');
    expect(api.createVerificationProperty).not.toHaveBeenCalled();
  });
});

describe('two columns of one Cloud property', () => {
  /** Another client added its own column before it saw ours. */
  function addSecondColumn(database: YDatabase, id: string) {
    const fields = database.get(YjsDatabaseKey.fields);
    const first = Array.from(fields.values())[0];

    database.doc!.transact(() => {
      const copy = first.clone();

      copy.set(YjsDatabaseKey.id, id);
      fields.set(id, copy);
    });
    return id;
  }

  async function open() {
    const f = fixture();

    f.state.property = f.property as VerificationPropertyState['property'];
    const first = createNativeVerificationField(f.database, f.property.id);
    const second = addSecondColumn(f.database, 'zzzzzz');
    const hook = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    await waitFor(() => expect(hook.result.current.fieldId).toBe(first));
    return { ...f, first, second, hook, fields: f.database.get(YjsDatabaseKey.fields) };
  }

  it('deletes one column without touching the records, and the records with the last one', async () => {
    const f = await open();
    const column = f.hook.result.current.readColumn(f.first)!;

    expect(column.keepsRecords).toBe(true);
    await act(async () => { await f.hook.result.current.remove(column); });
    expect(api.deleteVerificationProperty).not.toHaveBeenCalled();
    expect([...f.fields.keys()]).toEqual([f.second]);
    // Views and setup go on with the remaining column.
    expect(f.hook.result.current.fieldId).toBe(f.second);

    const last = f.hook.result.current.readColumn(f.second)!;

    expect(last.keepsRecords).toBe(false);
    await act(async () => { await f.hook.result.current.remove(last); });
    expect(api.deleteVerificationProperty).toHaveBeenCalledTimes(1);
    expect(api.deleteVerificationProperty).toHaveBeenCalledWith('workspace', f.databaseId, f.property.id);
    expect(f.fields.size).toBe(0);
  });

  it('are both connected again with one retry after a restored version', async () => {
    const f = await open();
    const replacement = { ...f.property, id: 'generation-b' };

    (api.getVerificationProperty as jest.Mock).mockResolvedValue({ ...f.state, property: replacement });
    (api.createVerificationProperty as jest.Mock).mockResolvedValue(replacement);
    await act(async () => { await f.hook.result.current.store!.refresh(); });
    expect(f.hook.result.current.fieldId).toBeUndefined();
    await act(async () => { await f.hook.result.current.create(); });
    expect([...f.fields.values()].map(getVerificationPropertyId)).toEqual([replacement.id, replacement.id]);
  });

  it('never deletes records that the confirmation promised to keep', async () => {
    const f = await open();
    const { remove, readColumn } = f.hook.result.current;
    const column = readColumn(f.first)!;

    // While the user reads the question, somebody else deletes the other column.
    act(() => { f.fields.delete(f.second); });
    await expect(remove(column)).rejects.toThrow('Please reopen it');
    expect(api.deleteVerificationProperty).not.toHaveBeenCalled();
    expect([...f.fields.keys()]).toEqual([f.first]);
  });

  it('keeps the records when a second column arrived after the question', async () => {
    const f = await open();

    act(() => { f.fields.delete(f.second); });
    const { remove, readColumn } = f.hook.result.current;
    const column = readColumn(f.first)!;

    expect(column.keepsRecords).toBe(false);
    act(() => { addSecondColumn(f.database, f.second); });
    await act(async () => { await remove(column); });
    expect(api.deleteVerificationProperty).not.toHaveBeenCalled();
    expect(findBoundVerificationFields(f.database, f.property.id).map((field) => field.get(YjsDatabaseKey.id))).toEqual([f.second]);
  });
});

describe('deleting the column after its records', () => {
  async function open() {
    const f = fixture();

    f.state.property = f.property as VerificationPropertyState['property'];
    const id = createNativeVerificationField(f.database, f.property.id);
    const hook = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    await waitFor(() => expect(hook.result.current.fieldId).toBe(id));
    return { ...f, id, hook, fields: f.database.get(YjsDatabaseKey.fields) };
  }

  it('finishes when the database is closed while Cloud answers', async () => {
    const f = await open();
    let answer!: () => void;

    (api.deleteVerificationProperty as jest.Mock).mockImplementationOnce(() => new Promise<void>((resolve) => { answer = resolve; }));
    const removing = f.hook.result.current.remove(f.hook.result.current.readColumn(f.id)!);

    f.hook.unmount();
    answer();
    await removing;
    expect(f.fields.has(f.id)).toBe(false);
  });

  it('goes on after the question when its menu is gone, but not without the database', async () => {
    const f = await open();
    const { assertEditable } = f.hook.result.current;
    const table = renderHook(useDatabaseVerification, { wrapper: f.wrapper });

    f.hook.unmount();
    expect(() => assertEditable()).toThrow('not editable');
    expect(() => assertEditable(true)).not.toThrow();
    table.unmount();
    expect(() => assertEditable(true)).toThrow('not editable');
  });

  it('ignores what Cloud answered before it deleted the property', async () => {
    const f = await open();
    let deleted!: () => void;
    let answer!: (state: VerificationPropertyState) => void;

    (api.deleteVerificationProperty as jest.Mock).mockImplementationOnce(() => new Promise<void>((resolve) => { deleted = resolve; }));
    const removing = f.hook.result.current.remove(f.hook.result.current.readColumn(f.id)!);

    (api.getVerificationProperty as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    void f.hook.result.current.store!.refresh();
    (api.getVerificationProperty as jest.Mock).mockImplementation(() => new Promise(() => undefined));
    await act(async () => {
      deleted();
      await removing;
      answer({ ...f.state });
      await Promise.resolve();
    });
    expect(f.hook.result.current.state).toMatchObject({ property: null });
  });

  it('does not wait for another answer, and binds no new column to the deleted property', async () => {
    const f = await open();

    (api.getVerificationProperty as jest.Mock).mockImplementation(() => new Promise(() => undefined));
    (api.createVerificationProperty as jest.Mock).mockResolvedValue({ ...f.property, id: 'generation-b' });
    await act(async () => { await f.hook.result.current.remove(f.hook.result.current.readColumn(f.id)!); });
    expect(f.fields.size).toBe(0);
    expect(f.hook.result.current.property).toBeUndefined();
    expect(f.hook.result.current.state).toMatchObject({ property: null, can_edit: true });

    act(() => { void f.hook.result.current.create(); });
    expect(api.createVerificationProperty).toHaveBeenCalledTimes(1);
  });

  it.each(['saved', 'refused'])('stays without the property when a setting on its way is %s later', async (outcome) => {
    const f = await open();
    const { store, readColumn, remove } = f.hook.result.current;
    let answer!: () => void;
    let saving!: Promise<void>;

    (api.getVerificationProperty as jest.Mock).mockImplementation(() => new Promise(() => undefined));
    (api.setVerificationViewSettings as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<void>((resolve, reject) => {
          answer = () => (outcome === 'saved' ? resolve() : reject(new Error('Property not found')));
        })
    );
    await act(async () => { saving = store!.updateSettings('view', { grouping: { hidden: [] } }, f.property.id); });
    await act(async () => { await remove(readColumn(f.id)!); });
    await act(async () => {
      answer();
      await saving.catch(() => undefined);
    });
    expect(f.hook.result.current.state).toMatchObject({ property: null, views: {} });
  });

  it('keeps the column when Cloud refuses', async () => {
    const f = await open();

    (api.deleteVerificationProperty as jest.Mock).mockRejectedValueOnce(new Error('Connection lost'));
    await expect(f.hook.result.current.remove(f.hook.result.current.readColumn(f.id)!)).rejects.toThrow('Connection lost');
    expect(f.fields.has(f.id)).toBe(true);
    expect(f.hook.result.current.fieldId).toBe(f.id);
  });
});
