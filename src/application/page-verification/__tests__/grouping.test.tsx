import { act, renderHook, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import * as Y from 'yjs';

import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import {
  useClearGroupByFieldDispatch,
  useGroupByFieldDispatch,
  useUpdateDatabaseLayout,
} from '@/application/database-yjs/dispatch';
import { createFields } from '@/application/database-yjs/fields/formula/__tests__/fixture';
import { useGroupsSelector } from '@/application/database-yjs/selector';
import {
  batchPageVerification,
  getVerificationProperty,
  setVerificationViewSettings,
} from '@/application/services/js-services/http/page-verification-api';
import {
  DatabaseViewLayout,
  YDatabase,
  YDatabaseField,
  YDatabaseFields,
  YDatabaseGroup,
  YDatabaseGroups,
  YDatabaseView,
  YDatabaseViews,
  YDoc,
  YjsDatabaseKey as K,
  YjsEditorKey,
} from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { VerificationDatabaseValues } from '@/components/page-verification/VerificationDatabaseValues';

import { useVerificationGroupActions, useVerificationGrouping } from '../grouping';
import { addNewPage, verificationStore } from '../store';
import { PageVerification } from '../types';

jest.mock('i18next', () => ({ ...jest.requireActual('i18next'), t: (key: string) => key }));
jest.mock('@/application/publish', () => ({ usePublishContext: () => undefined }));
jest.mock('@/components/main/app.hooks', () => ({ useAuthenticatedUserIdOptional: () => 'user' }));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));
jest.mock('@/application/services/js-services/http/page-verification-api', () => ({
  batchPageVerification: jest.fn(),
  getVerificationProperty: jest.fn(),
  setVerificationViewSettings: jest.fn(),
}));

const batch = batchPageVerification as jest.Mock;
const viewRows = ['a', 'b'].map((id) => ({ id, height: 36 }));
/** A row whose status has not arrived. */
const newRow = { id: 'new', height: 36 };

const groupedByStatus = { view: { grouping: { hidden: ['expired'], hide_empty: true } } };

function newDatabase() {
  const databaseDoc = new Y.Doc() as YDoc;
  const database = new Y.Map() as YDatabase;
  const databaseId = databaseDoc.guid;
  const view = new Y.Map() as YDatabaseView;
  const views = new Y.Map() as YDatabaseViews;

  view.set(K.row_orders, Y.Array.from(viewRows));
  view.set(K.field_orders, Y.Array.from([{ id: 'field' }]) as never);
  views.set('view', view);
  database.set(K.id, databaseId);
  database.set(
    K.fields,
    createFields([
      { id: 'field', name: 'Verification', type: FieldType.Verification, typeOption: { property_id: 'property' } },
    ]).clone() as YDatabaseFields
  );
  database.set(K.views, views);
  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  return databaseDoc;
}

/** A view grouped by Verification with the rows 'a' and 'b'; Cloud answers for the rows in `answers`. */
function open(
  answers: Record<string, 'verified' | 'unverified'> | Error | Promise<never>,
  rows = viewRows,
  databaseDoc = newDatabase(),
  settings: Promise<object> = Promise.resolve(groupedByStatus)
) {
  const databaseId = databaseDoc.guid;
  const property = { id: 'property', database_id: databaseId };

  (getVerificationProperty as jest.Mock).mockImplementation(async () => ({
    property,
    eligible: true,
    can_edit: true,
    views: await settings,
  }));
  batch.mockImplementation(() => {
    if (answers instanceof Error) return Promise.reject(answers);
    if (answers instanceof Promise) return answers;
    const items = Object.entries(answers).map(
      ([target_id, status]) =>
        ({
          target_id,
          database_id: databaseId,
          property,
          verification:
            status === 'verified'
              ? {
                  id: target_id,
                  verified_by: { uid: 1, name: 'Verifier' },
                  verified_at: '2026-01-01T00:00:00Z',
                  expires_at: null,
                }
              : null,
          status,
          eligible: true,
          can_edit: true,
        } as PageVerification)
    );

    return Promise.resolve({ items, targets: Object.fromEntries(items.map(({ target_id: id }) => [id, id])) });
  });

  // The store of a workspace outlives its views, so every test has a workspace of its own.
  const context = {
    databaseDoc,
    databasePageId: 'view',
    activeViewId: 'view',
    workspaceId: databaseId,
    readOnly: false,
    rowMap: {},
  } as DatabaseContextState;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <DatabaseContext.Provider value={context}>
      <VerificationDatabaseValues />
      {children}
    </DatabaseContext.Provider>
  );

  return {
    ...renderHook(
      ({ rows }) => ({
        ...useVerificationGroupActions(),
        clear: useClearGroupByFieldDispatch(),
        groupBy: useGroupByFieldDispatch(),
        updateLayout: useUpdateDatabaseLayout('view'),
        grouping: useVerificationGrouping(rows),
        groupIds: useGroupsSelector(),
      }),
      { initialProps: { rows }, wrapper }
    ),
    store: () => verificationStore(databaseId, 'user'),
  };
}

const shown = (grouping: ReturnType<typeof useVerificationGrouping>) =>
  grouping?.visibleGroups.map((group) => [group.id, group.rows.map((row) => row.id)]);
const shownIds = (view: ReturnType<typeof open>) =>
  view.result.current.grouping?.visibleGroups.map((group) => group.id);

describe('groups by Verification', () => {
  it('has no groups to show while the first statuses load', async () => {
    const { result, unmount } = open(new Promise<never>(() => undefined));

    await waitFor(() => expect(batch).toHaveBeenCalled());
    await waitFor(() => expect(result.current.grouping).toBeDefined());
    expect(result.current.grouping?.ready).toBe(false);
    // Like rows that are still being read, so that every layout shows its own loading state.
    expect(result.current.grouping?.rowOrders).toBeUndefined();
    expect(shown(result.current.grouping)).toEqual([]);
    // The settings keep listing the groups with the visibility the person chose.
    expect(result.current.grouping?.groups.map(({ id, visible }) => [id, visible])).toEqual([
      ['verified', true],
      ['expired', false],
      ['unverified', true],
    ]);
    unmount();
  });

  it('says that the statuses are unavailable when none of them could be read', async () => {
    const { result, unmount } = open(new Error('Request failed with status code 503'));

    await waitFor(() => expect(result.current.grouping?.unavailable).toBe(true));
    expect(result.current.grouping?.ready).toBe(true);
    unmount();
  });

  it('shows the groups when every status is known', async () => {
    const { result, unmount } = open({ a: 'verified', b: 'verified' });

    await waitFor(() => expect(result.current.grouping?.ready).toBe(true));
    expect(result.current.grouping?.unavailable).toBeFalsy();
    expect(result.current.grouping?.rowOrders?.map((row) => row.id)).toEqual(['a', 'b']);
    // "Unverified" is empty and the empty groups are hidden.
    expect(shown(result.current.grouping)).toEqual([['verified', ['a', 'b']]]);
    unmount();
  });

  it('keeps the groups for a row that Cloud does not know yet', async () => {
    const { result, unmount } = open({ a: 'verified' });

    await waitFor(() => expect(result.current.grouping?.ready).toBe(true));
    expect(result.current.grouping?.unavailable).toBeFalsy();
    expect(shown(result.current.grouping)).toEqual([['verified', ['a']]]);
    unmount();
  });

  it('waits until the status of every row has arrived', async () => {
    const { result, rerender, unmount } = open({ a: 'verified', b: 'unverified' }, [...viewRows, newRow]);

    await waitFor(() => expect(result.current.grouping?.groups[0].rows).toHaveLength(1));
    expect(result.current.grouping?.ready).toBe(false);
    rerender({ rows: viewRows });
    expect(result.current.grouping?.ready).toBe(true);
    unmount();
  });

  it('keeps the groups on screen while the status of a new row loads', async () => {
    const { result, rerender, unmount } = open({ a: 'verified', b: 'unverified' });

    await waitFor(() => expect(result.current.grouping?.ready).toBe(true));
    rerender({ rows: [...viewRows, newRow] });
    expect(result.current.grouping?.ready).toBe(true);
    expect(shown(result.current.grouping)).toEqual([
      ['verified', ['a']],
      ['unverified', ['b']],
    ]);
    unmount();
  });

  it('keeps the groups on screen while the statuses load again, unless permissions changed', async () => {
    const { result, store, unmount } = open({ a: 'verified', b: 'unverified' });

    await waitFor(() => expect(result.current.grouping?.ready).toBe(true));
    batch.mockReturnValue(new Promise(() => undefined));
    await act(async () => store().invalidate());
    expect(result.current.grouping?.ready).toBe(true);
    act(() => store().invalidate(true));
    await waitFor(() => expect(result.current.grouping?.ready).toBe(false));
    unmount();
  });

  it('keeps the groups when Cloud does not know any of the rows yet', async () => {
    const { result, unmount } = open({});

    await waitFor(() => expect(result.current.grouping?.ready).toBe(true));
    expect(result.current.grouping?.unavailable).toBeFalsy();
    unmount();
  });

  it('keeps the groups of a view without rows, also while its first one loads', async () => {
    const { result, rerender, store, unmount } = open(new Promise<never>(() => undefined));

    rerender({ rows: [] });
    await waitFor(() => expect(result.current.grouping?.ready).toBe(true));
    expect(result.current.grouping?.unavailable).toBeFalsy();
    expect(result.current.grouping?.rowOrders).toEqual([]);

    // Somebody else has added it.
    rerender({ rows: [viewRows[0]] });
    expect(result.current.grouping).toMatchObject({ ready: true, unavailable: false });
    await act(async () => store().invalidate());
    expect(result.current.grouping?.ready).toBe(true);
    unmount();
  });

  describe('a page that this client has created', () => {
    it('stands in "Unverified" until Cloud has answered for it', async () => {
      const mine = { id: 'mine', height: 36 };
      const answers: Record<string, 'verified' | 'unverified'> = { a: 'verified', b: 'unverified' };
      const databaseDoc = newDatabase();
      const { result, rerender, store, unmount } = open(answers, viewRows, databaseDoc);

      await waitFor(() => expect(result.current.grouping?.ready).toBe(true));
      addNewPage(mine.id);
      await act(async () => {
        const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;

        database.get(K.views).get('view').get(K.row_orders).push([mine]);
        rerender({ rows: [...viewRows, mine] });
      });
      // The answer left it out, as it does for a row that Cloud does not know yet.
      expect(shown(result.current.grouping)).toEqual([
        ['verified', ['a']],
        ['unverified', ['b', 'mine']],
      ]);

      answers.mine = 'verified';
      await act(async () => store().invalidate());
      await waitFor(() =>
        expect(shown(result.current.grouping)).toEqual([
          ['verified', ['a', 'mine']],
          ['unverified', ['b']],
        ])
      );

      // From then on, a missing answer means for it what it means for the others.
      batch.mockReturnValue(new Promise(() => undefined));
      act(() => store().invalidate(true));
      await waitFor(() => expect(result.current.grouping?.ready).toBe(false));
      expect(result.current.grouping?.groups.flatMap(({ rows }) => rows)).toEqual([]);
      unmount();
    });

    it('leaves the groups of an empty view where they are', async () => {
      const mine = { id: 'first', height: 36 };
      const { result, rerender, unmount } = open(new Error('Request failed with status code 503'));

      rerender({ rows: [] });
      await waitFor(() => expect(result.current.grouping?.ready).toBe(true));
      addNewPage(mine.id);
      rerender({ rows: [mine] });
      expect(result.current.grouping).toMatchObject({ ready: true, unavailable: false });
      expect(shown(result.current.grouping)).toEqual([['unverified', ['first']]]);
      unmount();
    });
  });

  describe('when a view opens again', () => {
    const statuses = { a: 'verified', b: 'unverified' } as const;
    const openOnce = async (databaseDoc: YDoc) => {
      const view = open(statuses, viewRows, databaseDoc);

      await waitFor(() => expect(view.result.current.grouping?.ready).toBe(true));
      view.unmount();
    };

    it('waits for its groups instead of showing another grouping first', async () => {
      const databaseDoc = newDatabase();
      let answer!: (settings: object) => void;

      await openOnce(databaseDoc);
      const view = open(statuses, viewRows, databaseDoc, new Promise((resolve) => { answer = resolve; }));

      // Known from the first moment, and already the group that stays.
      expect(view.result.current.grouping?.ready).toBe(false);
      expect(view.result.current.grouping?.rowOrders).toBeUndefined();
      expect(view.result.current.groupIds).toEqual(['field']);
      await act(async () => answer(groupedByStatus));
      await waitFor(() => expect(shownIds(view)).toEqual(['verified', 'unverified']));
      expect(view.result.current.groupIds).toEqual(['field']);
      view.unmount();
    });

    it('does not wait when it was not grouped by status', () => {
      const view = open(statuses, viewRows, newDatabase(), new Promise(() => undefined));

      expect(view.result.current.grouping).toBeUndefined();
      expect(view.result.current.groupIds).toEqual([]);
      view.unmount();
    });

    it('shows its other grouping when Cloud cannot be reached', async () => {
      const databaseDoc = newDatabase();
      let fail!: (error: Error) => void;

      await openOnce(databaseDoc);
      const view = open(statuses, viewRows, databaseDoc, new Promise((_, reject) => { fail = reject; }));

      expect(view.result.current.grouping?.ready).toBe(false);
      await act(async () => fail(new Error('Request failed with status code 503')));
      await waitFor(() => expect(view.result.current.grouping).toBeUndefined());
      view.unmount();
    });

    it('waits two seconds at most', async () => {
      const databaseDoc = newDatabase();

      await openOnce(databaseDoc);
      jest.useFakeTimers();
      const view = open(statuses, viewRows, databaseDoc, new Promise(() => undefined));

      act(() => { jest.advanceTimersByTime(1_900); });
      expect(view.result.current.grouping?.ready).toBe(false);
      act(() => { jest.advanceTimersByTime(200); });
      expect(view.result.current.grouping).toBeUndefined();
      view.unmount();
      jest.useRealTimers();
    });

    it('no longer waits after the groups were removed', async () => {
      const databaseDoc = newDatabase();

      await openOnce(databaseDoc);
      const without = open(statuses, viewRows, databaseDoc, Promise.resolve({}));

      await waitFor(() => expect(without.result.current.grouping).toBeUndefined());
      without.unmount();
      const view = open(statuses, viewRows, databaseDoc, new Promise(() => undefined));

      expect(view.result.current.grouping).toBeUndefined();
      view.unmount();
    });
  });

  describe('when the property that groups the view became Verification', () => {
    /** The groups that Yjs keeps still name the column. */
    function convertedDatabase(databaseDoc = newDatabase()) {
      const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
      const groups = new Y.Array() as YDatabaseGroups;
      const group = new Y.Map() as YDatabaseGroup;

      group.set(K.id, 'group');
      group.set(K.field_id, 'field');
      groups.push([group]);
      database.get(K.views).get('view')?.set(K.groups, groups);
      return databaseDoc;
    }

    const answers = { a: 'verified', b: 'unverified' } as const;

    it('shows all groups by status, and nothing else before', async () => {
      const { result } = open(answers, viewRows, convertedDatabase(), Promise.resolve({}));

      expect(result.current.grouping).toMatchObject({ isGrouped: true, ready: false });
      await waitFor(() => expect(result.current.grouping?.ready).toBe(true));
      expect(result.current.grouping?.visibleGroups.map(({ id, rows }) => [id, rows.length])).toEqual([
        ['verified', 1],
        ['expired', 0],
        ['unverified', 1],
      ]);
      expect(result.current.groupIds).toEqual(['field']);
    });

    it('keeps its groups as a board', async () => {
      const databaseDoc = convertedDatabase();
      const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
      const { result } = open(answers, viewRows, databaseDoc, Promise.resolve({}));

      await waitFor(() => expect(result.current.grouping?.ready).toBe(true));
      await act(async () => result.current.updateLayout(DatabaseViewLayout.Board));
      expect(database.get(K.views).get('view').get(K.layout)).toBe(DatabaseViewLayout.Board);
      expect(shownIds({ result } as ReturnType<typeof open>)).toEqual(['verified', 'expired', 'unverified']);
      // A board without a property for its groups would get "Status".
      expect([...database.get(K.fields).keys()]).toEqual(['field']);
    });

    it('gives a board other groups if the property has no connection to Cloud', async () => {
      const databaseDoc = convertedDatabase();
      const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
      const field = database.get(K.fields).get('field');
      const groupedBy = () => database.get(K.views).get('view').get(K.groups).toArray().map((group) => group.get(K.field_id));

      // As in a copy of the database, which names no property.
      field.get(K.type_option).get(String(FieldType.Verification)).set(K.property_id, '');
      const { result } = open(answers, viewRows, databaseDoc, Promise.resolve({}));

      await waitFor(() => expect(getVerificationProperty).toHaveBeenCalled());
      await act(async () => undefined);
      expect(result.current.grouping).toBeUndefined();
      await act(async () => result.current.updateLayout(DatabaseViewLayout.Board));
      expect(groupedBy()).toEqual([]);
    });

    it('is an ordinary grouping again when that property has another type again', async () => {
      const databaseDoc = convertedDatabase();
      const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
      const fields = database.get(K.fields);
      const other = createFields([
        { id: 'other', name: 'Verification', type: FieldType.Verification, typeOption: { property_id: 'property' } },
      ]).get('other');

      // Somebody else had added the property, too. The options of the first column stay in it.
      fields.set('other', other.clone() as YDatabaseField);
      fields.get('field').set(K.type, FieldType.SingleSelect);
      const { result } = open(answers, viewRows, databaseDoc, Promise.resolve({}));

      expect(result.current.grouping).toBeUndefined();
      await waitFor(() => expect(getVerificationProperty).toHaveBeenCalled());
      await act(async () => undefined);
      expect(result.current.grouping).toBeUndefined();
      expect(result.current.groupIds).toEqual(['group']);
    });

    it('can be changed and removed like any other grouping', async () => {
      const { result } = open(answers, viewRows, convertedDatabase(), Promise.resolve({}));

      await waitFor(() => expect(result.current.grouping?.ready).toBe(true));
      await act(async () => result.current.update({ hide_empty: true }));
      expect(setVerificationViewSettings).toHaveBeenLastCalledWith(
        expect.anything(), expect.anything(), 'property', 'view', { grouping: { hide_empty: true } }
      );

      (setVerificationViewSettings as jest.Mock).mockClear();
      await act(async () => result.current.clear());
      await waitFor(() => expect(result.current.grouping).toBeUndefined());
      expect(result.current.groupIds).toEqual([]);
    });
  });

  it('shows a choice at once and builds the next one on it while the first is being saved', async () => {
    const view = open({ a: 'verified', b: 'unverified' });
    const save = setVerificationViewSettings as jest.Mock;
    const answers: Array<() => void> = [];

    save.mockReset().mockImplementation(() => new Promise<void>((resolve) => answers.push(resolve)));
    await waitFor(() => expect(shownIds(view)).toEqual(['verified', 'unverified']));

    act(() => view.result.current.setVisible(['verified'], false));
    expect(shownIds(view)).toEqual(['unverified']);
    act(() => view.result.current.setVisible(['unverified'], false));
    expect(shownIds(view)).toEqual([]);

    // Two requests at the same time could arrive in the wrong order.
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await act(async () => answers[0]());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls.map((call) => call[4].grouping.hidden)).toEqual([
      ['expired', 'verified'],
      ['expired', 'verified', 'unverified'],
    ]);
    // Cloud still answers with the settings from before.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(shownIds(view)).toEqual([]);
    view.unmount();
  });

  it('takes back a choice that could not be saved', async () => {
    const view = open({ a: 'verified', b: 'unverified' });

    (setVerificationViewSettings as jest.Mock).mockReset().mockRejectedValue(new Error('offline'));
    await waitFor(() => expect(shownIds(view)).toEqual(['verified', 'unverified']));
    act(() => view.result.current.setVisible(['verified'], false));
    expect(shownIds(view)).toEqual(['unverified']);
    await waitFor(() => expect(shownIds(view)).toEqual(['verified', 'unverified']));
    view.unmount();
  });

  it.each([
    ['a group is hidden', (view: ReturnType<typeof open>) => view.result.current.setVisible(['verified'], false)],
    ['Verification is chosen', (view: ReturnType<typeof open>) => view.result.current.groupBy('field')],
    ['the groups are removed', (view: ReturnType<typeof open>) => view.result.current.clear()],
  ])('explains in words of the app that nothing was saved when %s', async (_, change) => {
    const view = open({ a: 'verified', b: 'verified' });

    (notify.error as jest.Mock).mockClear();
    (setVerificationViewSettings as jest.Mock).mockRejectedValue(new Error('Request failed with status code 503'));
    await waitFor(() => expect(view.result.current.active).toBe(true));
    act(() => {
      change(view);
    });
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('grid.verification.updateFailed'));
    view.unmount();
  });
});
