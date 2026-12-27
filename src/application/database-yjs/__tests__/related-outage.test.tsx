import { act, cleanup, render } from '@testing-library/react';
import * as Y from 'yjs';

import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { CalculationType, FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import { invalidateRelationCacheAfterRestore } from '@/application/database-yjs/relation/cache';
import { invalidateDatabaseDependenciesAfterRestore } from '@/application/database-yjs/restore-dependencies';
import {
  useCellSelector,
  useFieldCellsByRowsSelector,
  useGridGroupingSelector,
  useRowOrdersSelector,
} from '@/application/database-yjs/selector';
import { YDoc } from '@/application/types';

import {
  cellsIn,
  databaseDoc,
  Failure,
  listRows,
  NO_ACCESS,
  NO_CONNECTION,
  NOT_FOUND,
  rowDoc,
  VIEW_ID,
} from './database-documents';

jest.mock('@/utils/runtime-config', () => ({ getConfigValue: (_key: string, fallback: string) => fallback }));

const text = (data: string) => ({ field_type: FieldType.RichText, data });
const checked = (data: 'Yes' | 'No') => ({ field_type: FieldType.Checkbox, data });
const linkTo = (databaseId: string, ...ids: string[]) => ({
  [databaseId]: { field_type: FieldType.Relation, data: ids },
});

const relationTo = (databaseId: string) => ({
  id: databaseId,
  name: databaseId,
  ty: FieldType.Relation,
  type_option: { [FieldType.Relation]: { database_id: databaseId } },
});

const rollup = (id: string, databaseId: string, target: string, option: Record<string, unknown> = {}) => ({
  id,
  ty: FieldType.Rollup,
  type_option: {
    [FieldType.Rollup]: {
      relation_field_id: databaseId,
      target_field_id: target,
      show_as: RollupDisplayMode.Calculated,
      calculation_type: CalculationType.CountUnchecked,
      ...option,
    },
  },
});

const formula = (id: string, expression: string) => ({
  id,
  ty: FieldType.Formula,
  type_option: { [FieldType.Formula]: { expression } },
});

const name = { id: 'name', ty: FieldType.RichText, is_primary: true, type_option: {} };

/** Every project has two tasks: Ann has done "Clean", and Ben still has to do "Paint". */
const projectFields = {
  tasks: relationTo('tasks'),
  people: relationTo('people'),
  open: rollup('open', 'tasks', 'done'),
  tenfold: formula('tenfold', 'prop("open") * 10'),
  names: formula('names', 'prop("tasks").join(" and ")'),
  staff: rollup('staff', 'tasks', 'people', { show_as: RollupDisplayMode.OriginalList }),
  staffed: rollup('staffed', 'tasks', 'hasStaff', { calculation_type: CalculationType.CountChecked }),
  leaders: rollup('leaders', 'people', 'name', { calculation_type: CalculationType.CountNonEmpty }),
};

const taskFields = {
  name,
  done: { id: 'done', ty: FieldType.Checkbox, type_option: {} },
  people: relationTo('people'),
  number: rollup('number', 'people', 'name', { calculation_type: CalculationType.CountNonEmpty }),
  hasStaff: formula('hasStaff', 'prop("number") > 0'),
};

const FILTERS = {
  open: { id: 'f1', filter_type: 2, field_id: 'open', ty: FieldType.Rollup, condition: 2, content: '0' },
  staff: { id: 'f2', filter_type: 2, field_id: 'staff', ty: FieldType.Rollup, condition: 2, content: 'Ben' },
  names: { id: 'f3', filter_type: 2, field_id: 'names', ty: FieldType.Formula, condition: 2, content: 'Paint' },
  tenfold: { id: 'f4', filter_type: 2, field_id: 'tenfold', ty: FieldType.Formula, condition: 0, content: '10' },
};
const BY_LEADERS = { id: 's1', field_id: 'leaders', condition: 0 };
const BY_TASK = { id: 'g1', field_id: 'tasks', ty: FieldType.Relation, content: '', groups: [] };

interface TableOptions {
  rows?: number;
  /** The view shows the cells of these properties, or how many rows a filter leaves, its groups, or a calculation. */
  fields?: (keyof typeof projectFields)[];
  filter?: keyof typeof FILTERS;
  isGrouped?: boolean;
  calculated?: 'tenfold' | 'names';
  /** The database that cannot be opened for `outage` ms. */
  without?: 'tasks' | 'people';
  outage?: number;
  failure?: Failure;
  /** Nobody may open the database of the people, who the projects are sorted by. */
  isSortedByOthers?: boolean;
}

let tables = 0;

function openTable({
  rows = 4,
  fields = [],
  filter,
  isGrouped,
  calculated,
  without = 'tasks',
  outage = 0,
  failure = NOT_FOUND,
  isSortedByOthers,
}: TableOptions) {
  const start = Date.now();
  /** When the database that is away was asked for, in seconds. */
  const loads: number[] = [];
  const cells = new Map<string, string>();
  let shown: unknown;

  tables += 1;
  const rowIds = Array.from({ length: rows }, (_, index) => `project-${tables}-${index}`);
  const rowOrders = rowIds.map((id) => ({ id, height: 36 }));
  const [clean, paint, ann, ben] = ['clean', 'paint', 'ann', 'ben'].map((page) => `${page}-${tables}`);
  const pages: Record<string, YDoc> = {
    clean: rowDoc({ cells: { name: text('Clean'), done: checked('Yes'), ...linkTo('people', ann) } }),
    paint: rowDoc({ cells: { name: text('Paint'), done: checked('No'), ...linkTo('people', ben) } }),
    ann: rowDoc({ cells: { name: text('Ann') } }),
    ben: rowDoc({ cells: { name: text('Ben') } }),
  };
  const withRows = (ids: string[], fields: Record<string, unknown>, view = {}) => {
    const doc = databaseDoc({ fields, view });

    listRows(doc, ids);
    return doc;
  };

  const databases: Record<string, YDoc> = {
    tasks: withRows([clean, paint], taskFields),
    people: withRows([ann, ben], { name }),
  };
  const project = (id: string) => rowDoc({ id, cells: { ...linkTo('tasks', clean, paint), ...linkTo('people', ann) } });
  const context: DatabaseContextState = {
    databaseDoc: withRows(rowIds, projectFields, {
      filters: filter ? [FILTERS[filter]] : [],
      sorts: isSortedByOthers ? [BY_LEADERS] : [],
      groups: isGrouped ? [BY_TASK] : [],
    }),
    databasePageId: VIEW_ID,
    activeViewId: VIEW_ID,
    readOnly: false,
    rowMap: Object.fromEntries(rowIds.map((id) => [id, project(id)])),
    workspaceId: 'workspace',
    getViewIdFromDatabaseId: async (databaseId) => databaseId,
    loadView: async (viewId) => {
      if (isSortedByOthers && viewId === 'people') throw NO_ACCESS.error;
      if (viewId !== without) return databases[viewId];
      const isAway = () => Date.now() - start < outage;

      loads.push(Math.round((Date.now() - start) / 1_000));
      if (isAway()) await new Promise((resolve) => setTimeout(resolve, failure.takes));
      if (isAway()) throw failure.error;
      return databases[viewId];
    },
    createRow: async (key) => pages[key.split('_rows_')[1].split('-')[0]],
  };

  function Cell({ rowId, fieldId }: { rowId: string; fieldId: string }) {
    cells.set(`${rowId}:${fieldId}`, String(useCellSelector({ rowId, fieldId })?.data ?? ''));
    return null;
  }

  function FilteredRows() {
    shown = useRowOrdersSelector()?.length;
    return null;
  }

  function Groups() {
    shown = useGridGroupingSelector().groups.map((group) => group.label);
    return null;
  }

  function Calculation({ fieldId }: { fieldId: string }) {
    shown = [...new Set(useFieldCellsByRowsSelector(fieldId, rowOrders).cells?.values())];
    return null;
  }

  const page = () => (
    <DatabaseContext.Provider value={context}>
      {filter && <FilteredRows />}
      {isGrouped && <Groups />}
      {calculated && <Calculation fieldId={calculated} />}
      {rowIds.flatMap((rowId) =>
        fields.map((fieldId) => <Cell fieldId={fieldId} key={rowId + fieldId} rowId={rowId} />)
      )}
    </DatabaseContext.Provider>
  );
  let view = render(page());

  return {
    loads,
    /** What the view shows. All rows have the same cells, so that they are listed only once. */
    shown: () =>
      shown ?? fields.flatMap((fieldId) => [...new Set(rowIds.map((rowId) => cells.get(`${rowId}:${fieldId}`)))]),
    edit: (page: 'paint', fieldId: string, data: string) =>
      act(() => void cellsIn(pages[page]).get(fieldId)!.set('data', data)),
    /** An edit of the first project that has nothing to do with its tasks. */
    editProject: (data: string) =>
      act(() => void cellsIn(context.rowMap![rowIds[0]]).set('note', new Y.Map(Object.entries(text(data))))),
    close: () => view.unmount(),
    openAgain: () => {
      view = render(page());
    },
  };
}

const pass = async (ms: number, step = 500) => {
  for (let passed = 0; passed < ms; passed += step) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(step);
    });
  }
};

/** What needs a related database, and what it shows without and with it. */
const READERS: [string, TableOptions, unknown, unknown][] = [
  ['a rollup', { fields: ['open'] }, [''], ['1']],
  ['a rollup of links to other pages', { fields: ['staff'], without: 'people' }, [''], ['Ann, Ben']],
  ['a rollup over a formula over a rollup', { fields: ['staffed'], without: 'people' }, ['0'], ['2']],
  ['a formula over a rollup', { fields: ['tenfold'] }, ['0'], ['10']],
  ['a formula over the names of pages', { fields: ['names'] }, [' and '], ['Clean and Paint']],
  ['a filter on a rollup', { filter: 'open' }, 0, 4],
  ['a filter on a rollup of links to other pages', { filter: 'staff', without: 'people' }, 0, 4],
  ['a filter on a formula over a rollup', { filter: 'tenfold' }, 0, 4],
  ['a filter on a formula over the names of pages', { filter: 'names' }, 0, 4],
  ['a calculation over rollups', { calculated: 'tenfold' }, [0], [10]],
  ['a calculation over the names of pages', { calculated: 'names' }, [' and '], ['Clean and Paint']],
  [
    'groups by a relation',
    { isGrouped: true },
    ['No tasks', 'Untitled relation', 'Untitled relation'],
    ['No tasks', 'Clean', 'Paint'],
  ],
];

describe('a view whose related database cannot be opened at first', () => {
  beforeEach(() => {
    invalidateRelationCacheAfterRestore();
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 27, 12, 0));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    // Requests that nobody answers any more would keep the next test waiting.
    cleanup();
    await jest.advanceTimersByTimeAsync(NO_CONNECTION.takes);
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each(READERS)('is right soon after an outage of 5 seconds: %s', async (_reader, options, without, right) => {
    const table = openTable({ ...options, outage: 5_000 });

    await pass(5_000);
    expect(table.shown()).toEqual(without);
    await pass(6_000);
    expect(table.shown()).toEqual(right);
    const { length } = table.loads;

    await pass(60 * 60_000, 60_000);
    expect(table.loads).toHaveLength(length);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(READERS)('is right two seconds after a failure: %s', async (_reader, options, without, right) => {
    const table = openTable({ ...options, outage: 1_000, failure: NO_ACCESS });

    await pass(1_500);
    expect(table.shown()).toEqual(without);
    await pass(1_500);
    expect(table.shown()).toEqual(right);
  });

  it.each(READERS)('is right after a minute without a connection: %s', async (_reader, options, without, right) => {
    const table = openTable({ ...options, outage: 60_000, failure: NO_CONNECTION });

    await pass(60_000);
    expect(table.shown()).toEqual(without);
    await pass(30_000);
    expect(table.shown()).toEqual(right);
  });

  it.each(READERS)('is right as soon as the browser is online again: %s', async (_reader, options, without, right) => {
    const table = openTable({ ...options, outage: 300_000, failure: NO_ACCESS });

    await pass(304_000, 4_000);
    expect(table.shown()).toEqual(without);
    act(() => void window.dispatchEvent(new Event('online')));
    await pass(1_000, 100);
    expect(table.shown()).toEqual(right);
  });

  it.each(READERS)('asks less and less often if nobody may open it: %s', async (_reader, options, without) => {
    const table = openTable({ ...options, rows: 12, outage: Infinity, failure: NO_ACCESS });

    await pass(260_000, 1_000);
    const times = [0, 2, 6, 14, 30, 62, 126, 254];

    expect([...new Set(table.loads)]).toEqual(times);
    // One request for all rows, or a second one if a view needs names and observes them.
    expect(table.loads.length).toBeLessThanOrEqual(2 * times.length);
    expect(table.shown()).toEqual(without);
  });

  it.each(READERS)(
    'is right soon after a long time without a connection: %s',
    async (_reader, options, without, right) => {
      const table = openTable({ ...options, outage: 300_000, failure: { ...NO_CONNECTION, takes: 0 } });

      await pass(299_000, 1_000);
      expect(table.shown()).toEqual(without);
      await pass(32_000, 1_000);
      expect(table.shown()).toEqual(right);
    }
  );

  it.each(READERS)('asks seldom without a connection: %s', async (_reader, options) => {
    const table = openTable({ ...options, outage: Infinity, failure: NO_CONNECTION });

    // An answer takes 25 seconds, and then there is a pause of 30 seconds.
    await pass(15 * 60_000, 2_000);
    expect(new Set(table.loads).size).toBeLessThanOrEqual(20);
  });

  it.each(READERS)('costs nothing any more when it is closed: %s', async (_reader, options) => {
    const table = openTable({ ...options, rows: 12, outage: Infinity, failure: NO_ACCESS });

    await pass(20_000);
    const { length } = table.loads;

    table.close();
    await pass(1_000);
    expect(jest.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event('online'));
    await pass(1_000);
    expect(table.loads).toHaveLength(length);
  });

  it.each(READERS)('costs nothing when it is closed before the answer: %s', async (_reader, options) => {
    const table = openTable({ ...options, outage: Infinity });

    await pass(1_000);
    const { length } = table.loads;

    table.close();
    await pass(5_000);
    expect(jest.getTimerCount()).toBe(0);
    expect(table.loads).toHaveLength(length);
  });

  it.each(READERS)('costs nothing when another one is open instead: %s', async (_reader, options) => {
    const table = openTable({ ...options, rows: 12, outage: Infinity, failure: NO_ACCESS });
    const next = openTable({ filter: 'open' });

    await pass(20_000);
    const { length } = table.loads;

    table.close();
    await pass(60 * 60_000, 60_000);
    expect(table.loads).toHaveLength(length);
    expect(jest.getTimerCount()).toBe(0);
    expect(next.shown()).toBe(4);
  });

  it.each(READERS)('is right after it was closed and opened again at once: %s', async (_reader, options, _, right) => {
    const table = openTable({ ...options, outage: 5_000, failure: NO_ACCESS });

    await pass(300, 100);
    table.close();
    await pass(200, 100);
    table.openAgain();
    await pass(8_000);
    expect(table.shown()).toEqual(right);
  });

  it.each(READERS)('asks as often as at first when it is opened again: %s', async (_reader, options, _, right) => {
    const table = openTable({ ...options, outage: 303_000, failure: NO_ACCESS });

    openTable({ filter: 'open' });
    await pass(300_000, 4_000);
    table.close();
    await pass(500);
    table.openAgain();
    await pass(8_000);
    expect(table.shown()).toEqual(right);
  });

  it.each(READERS)('asks as often as at first after a restore: %s', async (_reader, options, _, right) => {
    const table = openTable({ ...options, outage: 303_000, failure: NO_ACCESS });

    await pass(300_000, 4_000);
    act(() => invalidateDatabaseDependenciesAfterRestore());
    await pass(8_000);
    expect(table.shown()).toEqual(right);
  });

  it.each([3_250, 5_000, 9_750, 10_000])('is right after an outage of %s ms: a rollup over a rollup', async (outage) => {
    const table = openTable({ fields: ['staffed'], outage });

    await pass(outage + 12_000, 250);
    expect(table.shown()).toEqual(['2']);
  });

  it.each<[string, TableOptions, unknown, unknown]>([
    ['cells', { fields: ['open', 'tenfold', 'names'] }, ['1', '10', 'Clean and Paint'], ['0', '0', 'Clean and Wash']],
    ['a filter', { filter: 'open' }, 4, 0],
    ['a filter while nobody may open another database', { filter: 'open', isSortedByOthers: true }, 4, 0],
  ])('follows the related pages afterwards: %s', async (_view, options, before, after) => {
    const table = openTable({ ...options, outage: 5_000 });

    await pass(16_000);
    expect(table.shown()).toEqual(before);
    table.edit('paint', 'done', 'Yes');
    table.edit('paint', 'name', 'Wash');
    await pass(2_000);
    expect(table.shown()).toEqual(after);
  });

  it('does not wait longer because its rows are edited in the meantime', async () => {
    const table = openTable({ rows: 1, fields: ['open'], outage: 10_000, failure: NO_ACCESS });

    for (let edit = 0; edit < 10; edit += 1) {
      await pass(900, 100);
      table.editProject(String(edit));
    }

    await pass(8_000);
    expect(table.shown()).toEqual(['1']);
  });
});
