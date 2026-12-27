// eslint-disable-next-line import/no-unresolved
import '@testing-library/jest-dom';
import { act, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import {
  DatabaseContext,
  type DatabaseContextState,
  FieldType,
  FilterType,
  NumberFilterCondition,
  SortCondition,
} from '@/application/database-yjs';
import { createCell, createRowDoc } from '@/application/database-yjs/__tests__/test-helpers';
import { getOrCreateDatabaseHistoryManager } from '@/application/database-yjs/history';
import { createRowOrdersStore } from '@/application/database-yjs/row-orders-store';
import { DatabaseViewLayout, type YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { Grid } from '@/components/database/grid/Grid';
import { GridGroupingProvider } from '@/components/database/grid/GridGroupingContext';
import { AFConfigContext } from '@/components/main/app.hooks';

// The real grid with its rows, filters, cells and editors. Only the geometry that jsdom lacks is supplied.
jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('preact', () => jest.requireActual(require.resolve('preact').replace('preact.module.js', 'preact.js')));
jest.mock('preact/hooks', () => jest.requireActual(require.resolve('preact/hooks').replace('hooks.module.js', 'hooks.js')));
jest.mock('preact/compat', () => jest.requireActual(require.resolve('preact/compat').replace('compat.module.js', 'compat.js')));
jest.mock('@/components/_shared/reorder/sharedAutoScroll', () => ({ registerSharedAutoScroll: () => () => undefined }));
jest.mock('@/utils/runtime-config', () => ({
  isDevelopmentOrTestEnvironment: () => true,
  getConfigValue: (_key: string, fallback: string) => fallback,
}));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

// The whole grid takes its time on a slow machine.
configure({ asyncUtilTimeout: 10_000 });
jest.setTimeout(60_000);

const ROW_HEIGHT = 36;
const WINDOW_HEIGHT = 600;
const PAGE_HEIGHT = 10000;
const FIELDS = {
  name: FieldType.RichText,
  amount: FieldType.Number,
  cost: FieldType.Number,
  link: FieldType.URL,
};

type FieldId = keyof typeof FIELDS;

const BY_AMOUNT = {
  [YjsDatabaseKey.id]: 'sort',
  [YjsDatabaseKey.field_id]: 'amount',
  [YjsDatabaseKey.condition]: SortCondition.Ascending,
};

/** A map with these entries, for a Yjs document. */
const yMap = (entries: Record<string, unknown>) => new Y.Map(Object.entries(entries));

/** A grid of rows that have a name and, if it is sorted by the amounts, the amounts 1, 2, 3 ... */
function createGrid({
  rowCount,
  filters = [],
  isSorted = false,
  isDocumentBlock = false,
}: {
  rowCount: number;
  filters?: Record<string, unknown>[];
  isSorted?: boolean;
  isDocumentBlock?: boolean;
}) {
  const databaseDoc = new Y.Doc({ guid: 'database' }) as YDoc;
  const rowIds = Array.from({ length: rowCount }, (_, index) => `row-${index + 1}`);
  const fieldIds = Object.keys(FIELDS) as FieldId[];
  const fields = fieldIds.map((id) => [
    id,
    yMap({
      [YjsDatabaseKey.id]: id,
      [YjsDatabaseKey.name]: id,
      [YjsDatabaseKey.type]: FIELDS[id],
      [YjsDatabaseKey.is_primary]: id === 'name',
      [YjsDatabaseKey.type_option]: new Y.Map(),
    }),
  ]);
  const rowOrders = Y.Array.from(rowIds.map((id) => ({ id, height: ROW_HEIGHT })));
  const view = yMap({
    [YjsDatabaseKey.id]: 'view',
    [YjsDatabaseKey.layout]: DatabaseViewLayout.Grid,
    [YjsDatabaseKey.row_orders]: rowOrders,
    [YjsDatabaseKey.field_orders]: Y.Array.from(fieldIds.map((id) => ({ id }))),
    [YjsDatabaseKey.field_settings]: new Y.Map(),
    [YjsDatabaseKey.sorts]: Y.Array.from(isSorted ? [yMap(BY_AMOUNT)] : []),
    [YjsDatabaseKey.filters]: Y.Array.from(filters.map(yMap)),
  });
  const rowMap = Object.fromEntries(
    rowIds.map((id, index) => [
      id,
      createRowDoc(id, 'database', {
        name: createCell(FieldType.RichText, `Name of ${id}`),
        ...(isSorted && { amount: createCell(FieldType.Number, `${index + 1}`) }),
      }),
    ])
  );

  databaseDoc.getMap(YjsEditorKey.data_section).set(
    YjsEditorKey.database,
    yMap({
      [YjsDatabaseKey.id]: 'database',
      [YjsDatabaseKey.fields]: yMap(Object.fromEntries(fields)),
      [YjsDatabaseKey.views]: yMap({ view }),
    })
  );

  const context: DatabaseContextState = {
    readOnly: false,
    isDocumentBlock,
    databaseDoc,
    activeViewId: 'view',
    databasePageId: 'view',
    workspaceId: 'workspace',
    rowMap,
    seedsReady: true,
    blobPrefetchComplete: true,
    rowOrdersStore: createRowOrdersStore(),
  };

  const grid = (canWrite: boolean) => (
    <AFConfigContext.Provider
      value={{ isAuthenticated: true, updateCurrentUser: async () => undefined, openLoginModal: () => undefined }}
    >
      <DatabaseContext.Provider value={{ ...context, readOnly: !canWrite, canWrite }}>
        <div className='appflowy-scroll-container' style={{ overflowY: 'auto', borderWidth: 0 }}>
          <GridGroupingProvider>
            <Grid />
          </GridGroupingProvider>
        </div>
      </DatabaseContext.Provider>
    </AFConfigContext.Provider>
  );
  const { rerender } = render(grid(true));

  return {
    setCanWrite: (canWrite: boolean) => rerender(grid(canWrite)),
    /** As a teammate does it. */
    deleteRow: (rowId: string) => act(() => rowOrders.delete(rowOrders.toArray().findIndex(({ id }) => id === rowId))),
    undo: () => act(() => void getOrCreateDatabaseHistoryManager(databaseDoc).undo()),
    stored: (rowId: string, fieldId: FieldId) => {
      const row = rowMap[rowId].getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as Y.Map<unknown>;
      const cells = row.get(YjsDatabaseKey.cells) as Y.Map<Y.Map<unknown>>;

      return cells.get(fieldId)?.get(YjsDatabaseKey.data);
    },
  };
}

const findCell = (rowId: string, fieldId: FieldId) => screen.findByTestId(`grid-cell-${rowId}-${fieldId}`);
const queryCell = (rowId: string, fieldId: FieldId) => screen.queryByTestId(`grid-cell-${rowId}-${fieldId}`);
const page = () => document.querySelector<HTMLElement>('.appflowy-scroll-container') as HTMLElement;
const scrollTo = (row: number) => fireEvent.scroll(page(), { target: { scrollTop: row * ROW_HEIGHT } });
/** The cursor of a text editor. It is at the end of the text, which is higher than the window. */
const cursorTop = () => 900 - page().scrollTop;
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const rect = (top: number, height: number) =>
  ({ x: 0, y: top, left: 0, right: 1, top, bottom: top + height, width: 1, height } as DOMRect);
const type = (value: string) => fireEvent.change(document.activeElement as HTMLElement, { target: { value } });
const press = (key: 'Tab' | 'Enter') =>
  fireEvent.keyDown(document.activeElement as HTMLElement, { key, which: key === 'Tab' ? 9 : 13 });
const waitForFocus = (rowId: string, fieldId: FieldId) =>
  waitFor(() => expect(queryCell(rowId, fieldId)).toContainElement(document.activeElement as HTMLElement));

/** Opens a cell until the user can type. Then the page has scrolled to the cursor of a text. */
async function openCell(rowId: string, fieldId: FieldId) {
  fireEvent.click(await findCell(rowId, fieldId));
  await waitForFocus(rowId, fieldId);
  if (fieldId === 'name') await waitFor(() => expect(cursorTop()).toBeLessThan(WINDOW_HEIGHT));
}

beforeAll(() => {
  global.ResizeObserver = class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  // Every cell counts as visible.
  document.elementFromPoint = () => document.activeElement;
  HTMLElement.prototype.scrollIntoView = () => undefined;
  HTMLElement.prototype.scrollTo = () => undefined;
  HTMLElement.prototype.scroll = function (this: HTMLElement, options?: ScrollToOptions | number) {
    if (typeof options === 'object' && options.top !== undefined) this.scrollTop = options.top;
  };

  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return this === page() ? rect(0, WINDOW_HEIGHT) : rect(-page().scrollTop, this.clientHeight);
  };

  Range.prototype.getBoundingClientRect = () => rect(cursorTop(), 20);
  const focus = HTMLElement.prototype.focus;

  // As in a browser, the page scrolls to what gets the focus. All open cells are in the first row.
  HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
    focus.call(this, options);
    if (!options?.preventScroll) page().scrollTop = 0;
  };

  const width = { configurable: true, get: () => 1200 };
  const height = {
    configurable: true,
    get(this: HTMLElement) {
      return this.matches('[data-index], .grid-cell') ? ROW_HEIGHT : WINDOW_HEIGHT;
    },
  };

  Object.defineProperties(HTMLElement.prototype, {
    offsetWidth: width,
    clientWidth: width,
    offsetHeight: height,
    clientHeight: height,
    scrollHeight: {
      configurable: true,
      get(this: HTMLElement) {
        return this === page() ? PAGE_HEIGHT : this.clientHeight;
      },
    },
  });
});

it.each([
  { fieldId: 'cost', tabs: 1, text: '25' },
  { fieldId: 'link', tabs: 2, text: 'appflowy.com' },
] as const)('saves the $fieldId that is being typed when a filter hides its row', async ({ fieldId, tabs, text }) => {
  const amountIsEmpty = {
    [YjsDatabaseKey.id]: 'filter',
    [YjsDatabaseKey.field_id]: 'amount',
    [YjsDatabaseKey.filter_type]: FilterType.Data,
    [YjsDatabaseKey.condition]: NumberFilterCondition.NumberIsEmpty,
    [YjsDatabaseKey.content]: '',
  };
  const { stored } = createGrid({ rowCount: 5, filters: [amountIsEmpty] });

  fireEvent.click(await findCell('row-1', 'amount'));
  type('10');
  for (let i = 0; i < tabs; i++) press('Tab');
  // The row is still there, and the user goes on in the next cell.
  expect(queryCell('row-1', fieldId)).toContainElement(document.activeElement as HTMLElement);
  type(text);
  expect(stored('row-1', 'amount')).toBe('10');
  expect(stored('row-1', fieldId)).toBeUndefined();

  while (queryCell('row-1', fieldId)) await wait(20);
  expect(queryCell('row-2', fieldId)).toBeInTheDocument();
  expect(stored('row-1', fieldId)).toBe(text);
});

it.each([
  { fieldId: 'cost', text: '25' },
  { fieldId: 'link', text: 'appflowy.com' },
] as const)('drops the $fieldId that is being typed when a teammate deletes its row', async ({ fieldId, text }) => {
  const { deleteRow, stored, undo } = createGrid({ rowCount: 5 });

  fireEvent.click(await findCell('row-2', 'amount'));
  type('10');
  press('Enter');
  fireEvent.click(await findCell('row-1', fieldId));
  type(text);
  deleteRow('row-1');
  await waitFor(() => expect(queryCell('row-1', fieldId)).toBeNull());
  expect(stored('row-1', fieldId)).toBeUndefined();

  // It takes back the last change that is still to be seen.
  expect(stored('row-2', 'amount')).toBe('10');
  undo();
  expect(stored('row-2', 'amount')).toBeUndefined();
});

it.each([
  { fieldId: 'cost', text: '25' },
  { fieldId: 'link', text: 'appflowy.com' },
] as const)('keeps the $fieldId that is being typed while the access is checked again', async ({ fieldId, text }) => {
  const { setCanWrite, stored } = createGrid({ rowCount: 5 });
  const isOpen = () => queryCell('row-1', fieldId)?.contains(document.activeElement);

  fireEvent.click(await findCell('row-1', fieldId));
  type(text);
  setCanWrite(false);
  expect(isOpen()).toBe(false);
  setCanWrite(true);
  expect(isOpen()).toBe(true);
  expect(document.activeElement).toHaveValue(text);
  expect(stored('row-1', fieldId)).toBe(text);
});

it.each(['name', 'cost', 'link'] as const)(
  'keeps the %s cell in which an input method composes text when the user scrolls away',
  async (fieldId) => {
    createGrid({ rowCount: 100 });
    await openCell('row-1', fieldId);
    const editor = document.activeElement as HTMLElement;

    // The text is only on the screen until the composition ends.
    fireEvent.compositionStart(editor);
    scrollTo(50);
    await findCell('row-51', fieldId);
    expect(queryCell('row-1', fieldId)).toContainElement(editor);
    expect(editor).toHaveFocus();

    fireEvent.compositionEnd(editor);
    scrollTo(51);
    await waitFor(() => expect(queryCell('row-1', fieldId)).toBeNull());
  }
);

describe('the page around an open cell', () => {
  it('scrolls to the cursor at the end of a long text when the user opens it', async () => {
    createGrid({ rowCount: 5 });
    await openCell('row-1', 'name');
    expect(cursorTop()).toBeGreaterThan(0);
    expect(queryCell('row-1', 'name')).toContainElement(document.activeElement as HTMLElement);
  });

  it.each(['name', 'cost', 'link'] as const)(
    'stays where the user scrolls it when the row of the open %s comes back',
    async (fieldId) => {
      createGrid({ rowCount: 100 });
      await openCell('row-1', fieldId);
      scrollTo(50);
      await waitFor(() => expect(queryCell('row-1', fieldId)).toBeNull());

      // Rendered again, but still above the window.
      scrollTo(8);
      await waitForFocus('row-1', fieldId);
      await wait(100);
      expect(page().scrollTop).toBe(8 * ROW_HEIGHT);
    }
  );
});

it('keeps the row in which the user goes on when its new number is behind the first 25 of an embedded grid', async () => {
  const { stored } = createGrid({ rowCount: 30, isSorted: true, isDocumentBlock: true });
  const placeOfRow = () => queryCell('row-1', 'amount')?.closest('[data-index]')?.getAttribute('data-index');

  fireEvent.click(await findCell('row-1', 'amount'));
  expect(placeOfRow()).toBe('1');
  type('99');
  press('Tab');
  await waitFor(() => expect(placeOfRow()).toBe('26'));
  expect(queryCell('row-1', 'cost')).toContainElement(document.activeElement as HTMLElement);

  type('5');
  press('Tab');
  await wait(100);
  await waitForFocus('row-1', 'link');
  type('appflowy.com');
  press('Enter');
  expect(stored('row-1', 'amount')).toBe('99');
  expect(stored('row-1', 'cost')).toBe('5');
  expect(stored('row-1', 'link')).toBe('appflowy.com');

  // It stays until the user opens a cell of another row.
  await wait(100);
  expect(placeOfRow()).toBe('26');
  fireEvent.click(await findCell('row-20', 'cost'));
  expect(placeOfRow()).toBeUndefined();
});
