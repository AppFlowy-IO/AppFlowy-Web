import { act, fireEvent, render, screen } from '@testing-library/react';
import * as Y from 'yjs';

import { DatabaseContext, type DatabaseContextState, FieldType } from '@/application/database-yjs';
import { createRowDoc } from '@/application/database-yjs/__tests__/test-helpers';
import { type YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { DatabaseRowProperties } from '@/components/database/components/database-row/DatabaseRowProperties';

jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('@/utils/runtime-config', () => ({ getConfigValue: (_key: string, fallback: string) => fallback }));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const FIELDS = { name: FieldType.RichText, amount: FieldType.Number, link: FieldType.URL };

type FieldId = keyof typeof FIELDS;

const yMap = (entries: Record<string, unknown>) => new Y.Map(Object.entries(entries));

/** The page of a row. It stays in place when the browser goes on to another row of the same database. */
function openRowPage(rowId: string) {
  const databaseDoc = new Y.Doc() as YDoc;
  const fieldIds = Object.keys(FIELDS) as FieldId[];
  const fields = fieldIds.map((id) => [
    id,
    yMap({
      [YjsDatabaseKey.id]: id,
      [YjsDatabaseKey.name]: id,
      [YjsDatabaseKey.type]: FIELDS[id],
      [YjsDatabaseKey.is_primary]: id === 'name',
    }),
  ]);
  const rowIds = ['row-a', 'row-b'];
  const rowMap = Object.fromEntries(rowIds.map((id) => [id, createRowDoc(id, 'database', {})]));

  databaseDoc.getMap(YjsEditorKey.data_section).set(
    YjsEditorKey.database,
    yMap({
      [YjsDatabaseKey.id]: 'database',
      [YjsDatabaseKey.fields]: yMap(Object.fromEntries(fields)),
      [YjsDatabaseKey.views]: yMap({
        view: yMap({
          [YjsDatabaseKey.id]: 'view',
          [YjsDatabaseKey.row_orders]: Y.Array.from(rowIds.map((id) => ({ id, height: 36 }))),
          [YjsDatabaseKey.field_orders]: Y.Array.from(fieldIds.map((id) => ({ id }))),
          [YjsDatabaseKey.field_settings]: new Y.Map(),
        }),
      }),
    })
  );

  const context: DatabaseContextState = {
    readOnly: false,
    databaseDoc,
    databasePageId: 'view',
    activeViewId: 'view',
    workspaceId: 'workspace',
    rowMap,
    isDatabaseRowPage: true,
  };
  const page = (id: string) => (
    <DatabaseContext.Provider value={context}>
      <DatabaseRowProperties rowId={id} />
    </DatabaseContext.Provider>
  );
  const { rerender } = render(page(rowId));

  return {
    goTo: (id: string) => rerender(page(id)),
    stored: (id: string, fieldId: FieldId) => {
      const row = rowMap[id].getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as Y.Map<unknown>;
      const cells = row.get(YjsDatabaseKey.cells) as Y.Map<Y.Map<unknown>>;

      return cells.get(fieldId)?.get(YjsDatabaseKey.data);
    },
  };
}

const openProperty = (fieldId: FieldId) =>
  fireEvent.click(screen.getByText(fieldId).closest('.row-property')?.lastElementChild as HTMLElement);

beforeAll(() => {
  global.ResizeObserver = class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
});

it.each([
  { fieldId: 'amount', text: '25' },
  { fieldId: 'link', text: 'appflowy.com' },
] as const)('saves the $fieldId that is being typed in its own row when the browser goes back', ({ fieldId, text }) => {
  const { goTo, stored } = openRowPage('row-b');

  openProperty(fieldId);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
  goTo('row-a');
  // The next click, wherever it is.
  act(() => (document.activeElement as HTMLElement).blur());
  expect(stored('row-a', fieldId)).toBeUndefined();
  expect(stored('row-b', fieldId)).toBe(text);
  expect(screen.queryByRole('textbox')).toBeNull();
});
