import { act, fireEvent, render, screen } from '@testing-library/react';
import * as Y from 'yjs';

import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { FieldType, Filter, FilterType } from '@/application/database-yjs/database.type';
import { NumberFilterCondition, TextFilterCondition } from '@/application/database-yjs/fields';
import { createFields } from '@/application/database-yjs/fields/formula/__tests__/fixture';
import {
  YDatabase,
  YDatabaseFields,
  YDatabaseFilters,
  YDatabaseView,
  YDatabaseViews,
  YDoc,
  YjsDatabaseKey as K,
  YjsEditorKey,
} from '@/application/types';

import { AdvancedFilterPanel } from '../advanced/AdvancedFilterPanel';

jest.mock('../advanced/FilterPanelRow', () => ({
  FilterPanelRow: ({
    filter,
    onOperatorChange,
  }: {
    filter: Filter;
    onOperatorChange: (id: string, operator: FilterType) => void;
  }) => <button onClick={() => onOperatorChange(filter.id, 1)}>{filter.id}</button>,
}));
jest.mock('@/components/database/components/conditions/PropertiesMenu', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const rule = (id: string, field_id: string, ty: FieldType, condition: number, content: string) => ({
  id,
  field_id,
  ty,
  filter_type: FilterType.Data,
  condition,
  content,
});

it('a change of And/Or leaves a rule without effect as it was', async () => {
  const databaseDoc = new Y.Doc() as YDoc;
  const database = new Y.Map() as YDatabase;
  const view = new Y.Map() as YDatabaseView;
  const views = new Y.Map() as YDatabaseViews;
  const filters = new Y.Array() as YDatabaseFilters;
  // Saved while the property was a text. A verification rule has no such condition.
  const paused = rule('paused', 'verification', FieldType.RichText, TextFilterCondition.TextStartsWith, 'hello');
  const number = rule('number', 'number', FieldType.Number, NumberFilterCondition.GreaterThan, '5');

  filters.push([
    new Y.Map(Object.entries({ id: 'root', filter_type: FilterType.And, children: [paused, number] })) as never,
  ]);
  view.set(K.id, 'view');
  view.set(K.filters, filters);
  views.set('view', view);
  database.set(
    K.fields,
    createFields([
      { id: 'verification', name: 'Verification', type: FieldType.Verification },
      { id: 'number', name: 'Number', type: FieldType.Number },
    ]).clone() as YDatabaseFields
  );
  database.set(K.views, views);
  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  const context: DatabaseContextState = {
    databaseDoc,
    databasePageId: 'view',
    activeViewId: 'view',
    readOnly: false,
    workspaceId: 'workspace',
    rowMap: {},
  };

  render(
    <DatabaseContext.Provider value={context}>
      <AdvancedFilterPanel />
    </DatabaseContext.Provider>
  );
  await act(async () => {
    fireEvent.click(screen.getByText('number'));
  });

  expect(filters.toJSON()).toEqual([
    expect.objectContaining({
      filter_type: FilterType.Or,
      children: [expect.objectContaining(paused), expect.objectContaining(number)],
    }),
  ]);
});
