import EventEmitter from 'events';

import { act, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import { APP_EVENTS } from '@/application/constants';
import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { CalculationType, FieldType } from '@/application/database-yjs/database.type';
import { createFields, createRow, FieldSpec } from '@/application/database-yjs/fields/formula/__tests__/fixture';
import { TimelineRowValuesProvider } from '@/application/database-yjs/hooks/TimelineRowValuesProvider';
import { getRowKey } from '@/application/database-yjs/row_meta';
import {
  YDatabase,
  YDatabaseCalculation,
  YDatabaseFields,
  YDatabaseView,
  YDatabaseViews,
  YDoc,
  YjsDatabaseKey as K,
  YjsEditorKey as E,
} from '@/application/types';
import { TimelineCalculation } from '@/components/database/timeline/TimelineCalculation';

import { GridCalculateRowCell } from '../GridCalculateRowCell';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: () => 'Total' }) }));
jest.mock('@/components/database/components/grid/grid-calculation-cell/CalcationMenu', () => ({
  __esModule: true,
  default: () => null,
}));

function database(id: string, fields: FieldSpec[], rowIds: string[]) {
  const doc = new Y.Doc({ guid: id }) as YDoc;
  const db = new Y.Map() as YDatabase;
  const view = new Y.Map() as YDatabaseView;
  const views = new Y.Map() as YDatabaseViews;
  const orders = rowIds.map((id) => ({ id, height: 36 }));

  view.set(K.is_inline, true);
  view.set(K.row_orders, Y.Array.from(orders));
  views.set(id, view);
  db.set(K.id, id);
  db.set(K.views, views);
  db.set(K.fields, createFields(fields).clone() as YDatabaseFields);
  doc.getMap(E.data_section).set(E.database, db);
  return { doc, view, orders };
}

function renderFooter(layout: 'grid' | 'timeline', type: CalculationType, readOnly = false) {
  const expression = 'prop("Tasks").first().prop("Hours")';
  const source = database(
    'source',
    [
      { id: 'formula', name: 'Hours', type: FieldType.Formula, typeOption: { expression } },
      { id: 'tasks', name: 'Tasks', type: FieldType.Relation, typeOption: { database_id: 'tasks-db' } },
    ],
    ['a', 'b', 'empty']
  );
  const target = database('tasks-db', [{ id: 'hours', name: 'Hours', type: FieldType.Number }], ['x', 'y']);
  const calculation = new Y.Map() as YDatabaseCalculation;

  calculation.set(K.id, 'total');
  calculation.set(K.field_id, 'formula');
  calculation.set(K.type, type);
  calculation.set(K.calculation_value, '999');
  source.view.set(K.calculations, Y.Array.from([calculation]));
  const persisted: unknown[] = [];

  calculation.observe(() => persisted.push(calculation.get(K.calculation_value)));
  const linked = (id: string, ...yArray: string[]) =>
    createRow(id, { tasks: { type: FieldType.Relation, data: { yArray } } }).doc;
  const hours = (id: string, data: string) => createRow(id, { hours: { type: FieldType.Number, data } });
  const first = hours('x', '7');
  const pending = new Y.Doc() as YDoc;
  const events = new EventEmitter();
  const load = jest.fn(async (key: string) => (key === getRowKey(target.doc.guid, 'x') ? first.doc : pending));
  const context: DatabaseContextState = {
    databaseDoc: source.doc,
    activeViewId: 'source',
    databasePageId: 'source',
    workspaceId: 'workspace',
    readOnly,
    rowMap: { a: linked('a', 'x'), b: linked('b', 'y'), empty: linked('empty') },
    eventEmitter: events,
    loadView: async () => target.doc,
    getViewIdFromDatabaseId: async () => target.doc.guid,
    createRow: load,
  };

  render(
    <DatabaseContext.Provider value={context}>
      {layout === 'grid' ? (
        <GridCalculateRowCell fieldId='formula' rowOrders={source.orders} />
      ) : (
        <TimelineRowValuesProvider rowOrders={source.orders}>
          <TimelineCalculation fieldId='formula' />
        </TimelineRowValuesProvider>
      )}
    </DatabaseContext.Provider>
  );

  return {
    persisted,
    waitForLink: () => waitFor(() => expect(load).toHaveBeenCalledWith(getRowKey(target.doc.guid, 'y'))),
    visible: () => screen.getByTestId('grid-calculate-cell-formula').textContent?.replace(/^Total/, ''),
    hydrate: () => act(() => Y.applyUpdate(pending, Y.encodeStateAsUpdate(hours('y', '5').doc))),
    revoke: () => events.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: target.doc.guid }),
    restore: () => events.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: target.doc.guid }),
    edit: () => first.row.get(K.cells).get('hours').set(K.data, '10'),
    updateSharedTotal: () => calculation.set(K.calculation_value, '4321'),
  };
}

describe.each(['grid', 'timeline'] as const)('%s formula footer', (layout) => {
  it('withholds incomplete sums, hides cached totals on revocation and recovers on restore', async () => {
    const footer = renderFooter(layout, CalculationType.Sum);

    await footer.waitForLink();
    expect(footer.visible()).toBe('');
    expect(footer.persisted).toEqual([]);
    footer.hydrate();
    await waitFor(() => expect(footer.visible()).toBe('12'));
    await act(async () => {
      footer.revoke();
    });
    expect(footer.visible()).toBe('');
    act(() => {
      footer.edit();
    });
    expect(footer.visible()).toBe('');
    expect(footer.persisted).toEqual(['12']);
    act(() => {
      footer.restore();
    });
    await waitFor(() => expect(footer.visible()).toBe('15'));
    expect(footer.persisted).toEqual(['12', '15']);
    // A collaborator with different permissions can publish a different value.
    act(() => {
      footer.updateSharedTotal();
    });
    expect(footer.visible()).toBe('15');
    expect(footer.persisted).toEqual(['12', '15', '4321']);
  });

  it('counts real empty cells only after every formula resolves', async () => {
    const footer = renderFooter(layout, CalculationType.CountEmpty);

    await footer.waitForLink();
    expect(footer.visible()).toBe('');
    footer.hydrate();
    await waitFor(() => expect(footer.visible()).toBe('1'));
    expect(footer.persisted).toEqual([1]);
  });

  it('shows read-only totals from accessible rows without publishing them', async () => {
    const footer = renderFooter(layout, CalculationType.Sum, true);

    await footer.waitForLink();
    expect(footer.visible()).toBe('');
    footer.hydrate();
    await waitFor(() => expect(footer.visible()).toBe('12'));
    expect(footer.persisted).toEqual([]);
  });
});
