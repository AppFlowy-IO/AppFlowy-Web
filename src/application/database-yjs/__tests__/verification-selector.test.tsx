import { act, renderHook, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import * as Y from 'yjs';

import { DatabaseContext, DatabaseContextState } from '../context';
import { FieldType, FilterType, SortCondition } from '../database.type';
import { publishExternalDatabaseFields, registerExternalDatabaseFields } from '../external-fields';
import { createFields, createRow } from '../fields/formula/__tests__/fixture';
import {
  useAddAdvancedFilterAndRebuild,
  useRemoveAdvancedFilterAndRebuild,
  useUpdateAdvancedFilterAndRebuild,
} from '../dispatch';
import { NumberFilterCondition } from '../fields/number/number.type';
import { TextFilterCondition } from '../fields/text/text.type';
import { serializeVerificationFilter, VerificationFilterCondition, VerificationFilterStatus, VerificationSnapshot } from '../fields/verification';
import {
  useAdvancedFiltersSelector,
  useFieldCellsByRowsSelector,
  useProgressiveRowOrdersSelector,
  useRowOrdersSelector,
} from '../selector';
import { YDatabase, YDatabaseFields, YDatabaseFilters, YDatabaseSorts, YDatabaseView, YDatabaseViews, YDoc, YjsDatabaseKey as K, YjsEditorKey } from '@/application/types';

function fixture(withRows = true, isPending?: (rowId: string) => boolean) {
  const databaseDoc = new Y.Doc() as YDoc;
  const database = new Y.Map() as YDatabase;
  const fields = createFields([
    { id: 'number', name: 'Number', type: FieldType.Number },
    { id: 'verification', name: 'Verification', type: FieldType.Verification, typeOption: { property_id: 'generation' } },
  ]).clone() as YDatabaseFields;
  const rows = [1, 10, 3].map((value, i) => ({ id: `row-${i}`, ...createRow(`row-${i}`, {
    number: { type: FieldType.Number, data: String(value) },
    verification: { type: FieldType.RichText, data: 'preserved source' },
  }) }));
  const view = new Y.Map() as YDatabaseView;
  const views = new Y.Map() as YDatabaseViews;
  const filters = new Y.Array() as YDatabaseFilters;
  const sorts = new Y.Array() as YDatabaseSorts;

  filters.push([new Y.Map(Object.entries({
    id: 'verification-filter', field_id: 'verification', field_type: FieldType.Verification, filter_type: FilterType.Data,
    condition: VerificationFilterCondition.Is,
    content: serializeVerificationFilter({ condition: VerificationFilterCondition.Is, status: VerificationFilterStatus.Verified, expiresAfterMicros: null, expiresBeforeMicros: null }),
  })) as never]);
  sorts.push([new Y.Map(Object.entries({ id: 'sort', field_id: 'verification', condition: SortCondition.Ascending })) as never]);
  view.set(K.id, 'view');
  view.set(K.row_orders, Y.Array.from(rows.map(({ id }) => ({ id, height: 44 }))));
  view.set(K.filters, filters);
  view.set(K.sorts, sorts);
  views.set('view', view);
  database.set(K.id, 'database');
  database.set(K.fields, fields);
  database.set(K.views, views);
  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  const context: DatabaseContextState = {
    databaseDoc, databasePageId: 'view', activeViewId: 'view', readOnly: false, workspaceId: 'workspace',
    rowMap: withRows ? Object.fromEntries(rows.map(({ id, doc }) => [id, doc])) : {},
  };
  const wrapper = ({ children }: { children: ReactNode }) => <DatabaseContext.Provider value={context}>{children}</DatabaseContext.Provider>;
  const snapshots = new Map<string, VerificationSnapshot>([['row-0', { status: 'verified', expiresAtMicros: null }]]);
  const unregister = registerExternalDatabaseFields(fields, [{
    field: fields.get('verification'),
    isPending,
    readVerificationSnapshot: (id) => snapshots.get(id),
    readValue: (id) => { const value = snapshots.get(id);

 return value ? value.status === 'unverified' ? '' : value.status === 'verified' ? 'Verified' : 'Expired' : undefined; },
  }]);

  return { databaseDoc, fields, filters, sorts, rows, snapshots, unregister, wrapper };
}

const useIds = () => useRowOrdersSelector()?.map(({ id }) => id);

it.each([false, true])('evaluates Cloud-only filters before/after row document loading (loaded: %s)', async (withRows) => {
  const f = fixture(withRows);
  const opened = renderHook(useIds, { wrapper: f.wrapper });

  await waitFor(() => expect(opened.result.current).toEqual(['row-0']));
  await act(async () => {
    f.snapshots.set('row-2', { status: 'verified', expiresAtMicros: 10n });
    publishExternalDatabaseFields(f.fields);
    await Promise.resolve();
  });
  await waitFor(() => expect(opened.result.current).toEqual(['row-2', 'row-0']));
  await act(async () => { f.unregister(); await Promise.resolve(); });
  await waitFor(() => expect(opened.result.current).toEqual([]));
  opened.unmount();
});

describe('while the statuses are on their way', () => {
  const pending = new Set<string>();
  const arrive = (f: ReturnType<typeof fixture>, id: string, status: VerificationSnapshot['status']) =>
    act(async () => {
      f.snapshots.set(id, { status, expiresAtMicros: null });
      pending.delete(id);
      publishExternalDatabaseFields(f.fields);
      await Promise.resolve();
    });

  beforeEach(() => {
    pending.clear();
    ['row-0', 'row-1', 'row-2'].forEach((id) => pending.add(id));
  });

  it('shows the matches found so far and never an empty view', async () => {
    const f = fixture(true, (id) => pending.has(id));
    const opened = renderHook(() => useProgressiveRowOrdersSelector(), { wrapper: f.wrapper });
    const ids = () => opened.result.current.rows?.map(({ id }) => id);

    f.sorts.delete(0);
    f.snapshots.clear();
    await waitFor(() => expect(opened.result.current.hydrating).toEqual({ ready: 0, total: 3 }));
    await arrive(f, 'row-0', 'unverified');
    await waitFor(() => expect(opened.result.current.hydrating).toEqual({ ready: 1, total: 3 }));
    expect(ids()).toEqual([]);
    await arrive(f, 'row-1', 'verified');
    await waitFor(() => expect(ids()).toEqual(['row-1']));
    expect(opened.result.current.hydrating).toEqual({ ready: 2, total: 3 });
    await arrive(f, 'row-2', 'expired');
    await waitFor(() => expect(opened.result.current.hydrating).toBeUndefined());
    expect(ids()).toEqual(['row-1']);
    opened.unmount();
    f.unregister();
  });

  it('gives a view that needs every row nothing until then, and keeps its rows while a new one loads', async () => {
    const f = fixture(true, (id) => pending.has(id));
    const opened = renderHook(useIds, { wrapper: f.wrapper });

    await arrive(f, 'row-1', 'verified');
    await arrive(f, 'row-2', 'unverified');
    expect(opened.result.current).toBeUndefined();
    await arrive(f, 'row-0', 'verified');
    await waitFor(() => expect(opened.result.current).toEqual(['row-0', 'row-1']));

    pending.add('row-3');
    act(() => (f.databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase)
      .get(K.views).get('view').get(K.row_orders).push([{ id: 'row-3', height: 44 }]));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 250)); });
    expect(opened.result.current).toEqual(['row-0', 'row-1']);
    await arrive(f, 'row-3', 'verified');
    await waitFor(() => expect(opened.result.current).toHaveLength(3));
    opened.unmount();
    f.unregister();
  });
});

it('recomputes the complete OR tree on claim changes and after reopening', async () => {
  const f = fixture();
  const leaf = f.filters.get(0).toJSON();

  f.filters.delete(0);
  f.filters.push([new Y.Map(Object.entries({ id: 'or', filter_type: FilterType.Or, children: [leaf, {
    id: 'number-filter', field_id: 'number', field_type: FieldType.Number, filter_type: FilterType.Data,
    condition: NumberFilterCondition.GreaterThan, content: '5',
  }] })) as never]);
  const before = f.databaseDoc.toJSON();
  const opened = renderHook(useIds, { wrapper: f.wrapper });

  await waitFor(() => expect(opened.result.current).toEqual(['row-0', 'row-1']));
  await act(async () => {
    f.snapshots.delete('row-0');
    f.snapshots.set('row-2', { status: 'verified', expiresAtMicros: null });
    publishExternalDatabaseFields(f.fields);
    await Promise.resolve();
  });
  await waitFor(() => expect(opened.result.current).toEqual(['row-2', 'row-1']));
  opened.unmount();
  const reopened = renderHook(useIds, { wrapper: f.wrapper });

  await waitFor(() => expect(reopened.result.current).toEqual(['row-2', 'row-1']));
  expect(f.databaseDoc.toJSON()).toEqual(before);
  reopened.unmount();
  f.unregister();
});

describe('rules without effect in advanced filters', () => {
  const textRule = {
    id: 'text', field_id: 'verification', ty: FieldType.RichText, filter_type: FilterType.Data,
    condition: TextFilterCondition.TextContains, content: 'hello',
  };
  const other = {
    id: 'other', field_id: 'number', ty: FieldType.Number, filter_type: FilterType.Data,
    condition: NumberFilterCondition.GreaterThan, content: '0',
  };
  const open = (propertyType: FieldType, rule: Record<string, unknown>) => {
    const f = fixture();

    f.fields.get('verification').set(K.type, propertyType);
    f.filters.delete(0);
    f.filters.push([new Y.Map(Object.entries({ id: 'and', filter_type: FilterType.And, children: [rule, other] })) as never]);
    const hook = renderHook(() => ({
      ids: useIds(),
      rules: useAdvancedFiltersSelector(),
      add: useAddAdvancedFilterAndRebuild(),
      remove: useRemoveAdvancedFilterAndRebuild(),
      update: useUpdateAdvancedFilterAndRebuild(),
    }), { wrapper: f.wrapper });
    const find = (nodes: unknown[]): Record<string, unknown> | undefined => (nodes as Record<string, unknown>[])
      .flatMap((node) => Array.isArray(node.children) ? [find(node.children)] : [node])
      .find((node) => node?.id === rule.id);

    return { hook, raw: () => find(f.filters.toJSON()), close: () => { hook.unmount(); f.unregister(); } };
  };

  const verificationRule = { ...fixture().filters.get(0).toJSON(), id: 'verified', ty: FieldType.Verification };

  delete (verificationRule as Record<string, unknown>).field_type;
  it.each([
    ['a text rule on a Verification property', FieldType.Verification, textRule, FieldType.RichText],
    ['a verification rule on a text property', FieldType.RichText, verificationRule, FieldType.Verification],
    ['a verification rule that a released app saved again', FieldType.RichText, { ...verificationRule, ty: 0 }, FieldType.Verification],
  ])('%s stays without effect when another rule is added or removed', async (_name, propertyType, rule, ty) => {
    const { hook, raw, close } = open(propertyType, rule);

    await waitFor(() => expect(hook.result.current.ids).toHaveLength(3));
    let added: string | undefined;

    await act(async () => { added = hook.result.current.add('number'); await Promise.resolve(); });
    expect(raw()).toMatchObject({ ty, condition: rule.condition, content: rule.content });
    await act(async () => { hook.result.current.remove(added!); await Promise.resolve(); });
    expect(raw()).toMatchObject({ ty, condition: rule.condition, content: rule.content });
    await waitFor(() => expect(hook.result.current.ids).toHaveLength(3));
    close();
  });

  it('apply again as soon as somebody chooses another property for them', async () => {
    const { hook, raw, close } = open(FieldType.Verification, textRule);

    await waitFor(() => expect(hook.result.current.rules).toHaveLength(2));
    await act(async () => { hook.result.current.update({ filterId: 'text', fieldId: 'number' }); await Promise.resolve(); });
    expect(raw()).toMatchObject({ ty: FieldType.Number, field_id: 'number' });
    close();
  });
});

it('keeps unavailable calculations unknown instead of using preserved source cells', async () => {
  const f = fixture();
  const rows = f.rows.map(({ id }) => ({ id, height: 44 }));
  const opened = renderHook(() => useFieldCellsByRowsSelector('verification', rows), { wrapper: f.wrapper });

  await waitFor(() => expect(opened.result.current.cells).toBeNull());
  await act(async () => {
    f.snapshots.set('row-1', { status: 'expired', expiresAtMicros: 1n });
    f.snapshots.set('row-2', { status: 'unverified', expiresAtMicros: null });
    publishExternalDatabaseFields(f.fields);
    await Promise.resolve();
  });
  await waitFor(() => expect([...opened.result.current.cells!.values()]).toEqual(['Verified', 'Expired', '']));
  await act(async () => { f.unregister(); await Promise.resolve(); });
  await waitFor(() => expect(opened.result.current.cells).toBeNull());
  expect(f.rows[0].row.get(K.cells).get('verification').get(K.data)).toBe('preserved source');
  opened.unmount();
});
