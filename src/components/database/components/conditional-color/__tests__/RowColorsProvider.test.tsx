import { act, render, screen, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import * as Y from 'yjs';

import { ERROR_CODE } from '@/application/constants';
import {
  CONNECTION_LOST,
  databaseDoc,
  NO_CONNECTION,
  rowDoc,
  rowIn,
  serverError,
  VIEW_ID,
  viewIn,
} from '@/application/database-yjs/__tests__/database-documents';
import { formula, link, NAME, openTab, relation, rollup } from '@/application/database-yjs/__tests__/open-views';
import { forgetMissingRouteForTests } from '@/application/database-yjs/conditional-color/row-color-store';
import { fieldsOf } from '@/application/database-yjs/conditional-color/view-parts';
import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { CalculationType, FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import { invalidateRelationCacheAfterRestore } from '@/application/database-yjs/relation/cache';
import { useRollupValue } from '@/application/database-yjs/selector';
import { getRowColors, RowColorsRequest } from '@/application/services/js-services/http/conditional-color-api';
import { YDoc, YjsDatabaseKey } from '@/application/types';

import { RowColorsProvider } from '../RowColorsProvider';
import { useRowColors } from '../useRowColors';

jest.mock('@/utils/runtime-config', () => ({ getConfigValue: (_key: string, fallback: string) => fallback }));
jest.mock('@/application/services/js-services/http/conditional-color-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/conditional-color-api'),
  getRowColors: jest.fn(),
}));

const mockAsk = jest.mocked(getRowColors);

const DONE = '5f0d6c1e-0000-4000-8000-000000000001';
const OPEN = '5f0d6c1e-0000-4000-8000-000000000002';

const fields = {
  done: { id: 'done', name: 'Done', ty: FieldType.Checkbox, type_option: { [FieldType.Checkbox]: {} } },
  sum: {
    id: 'sum',
    name: 'Sum',
    ty: FieldType.Formula,
    type_option: { [FieldType.Formula]: { formula: '1 + 1', expression: '1 + 1' } },
  },
};

function Row({ id }: { id: string }) {
  const colors = useRowColors(id);

  return <div data-testid={id}>{colors ? JSON.stringify(colors) : 'none yet'}</div>;
}

const shownFor = (id: string) => screen.getByTestId(id).textContent;

/** The values of the formula in all requests so far. */
const sentSums = () =>
  mockAsk.mock.calls.flatMap(([body]) =>
    Object.values((JSON.parse(body) as RowColorsRequest).computed ?? {}).map((values) => values.sum)
  );

describe('RowColorsProvider', () => {
  let doc: YDoc;
  let rowMap: Record<string, YDoc>;

  const show = (rest: Partial<DatabaseContextState> = {}, children?: ReactNode) =>
    render(
      <DatabaseContext.Provider
        value={{
          databaseDoc: doc,
          databasePageId: VIEW_ID,
          activeViewId: VIEW_ID,
          readOnly: false,
          rowMap,
          workspaceId: 'workspace',
          ...rest,
        }}
      >
        <RowColorsProvider>{children ?? [DONE, OPEN].map((id) => <Row id={id} key={id} />)}</RowColorsProvider>
      </DatabaseContext.Provider>
    );

  beforeEach(() => {
    forgetMissingRouteForTests();
    mockAsk.mockReset();
    mockAsk.mockImplementation(async (body) => {
      const { rows } = JSON.parse(body) as RowColorsRequest;

      return {
        row_colors: rows
          .filter((row) => (row.cells.done as { data?: string } | undefined)?.data === 'Yes')
          .map((row) => ({ row_id: row.id, color: 'Green', cells: { sum: 'Blue' } })),
        valid_until: null,
      };
    });
    doc = databaseDoc({
      view: { newer: ['done', 'sum'] },
      fields,
    });
    rowMap = Object.fromEntries(
      [DONE, OPEN].map((id) => [
        id,
        rowDoc({ id, cells: { done: { field_type: FieldType.Checkbox, data: id === DONE ? 'Yes' : 'No' } } }),
      ])
    );
  });

  it('gives the rows below it the colors that the server answers', async () => {
    show();
    expect(shownFor(DONE)).toBe('none yet');
    await waitFor(() => expect(shownFor(DONE)).toBe('{"color":"Green","cells":{"sum":"Blue"}}'));
    expect(shownFor(OPEN)).toBe('none yet');
  });

  it('sends what a formula returns, which only the client knows', async () => {
    show();
    await waitFor(() =>
      expect(sentSums()).toEqual([DONE, OPEN].map(() => expect.objectContaining({ type: 'number', number: 2 })))
    );
  });

  it('computes nothing for an old version, which has colors of its own', async () => {
    show({ dataSource: { type: 'history', id: 'version' } as DatabaseContextState['dataSource'], readOnly: true });
    await waitFor(() => expect(shownFor(DONE)).toContain('Green'));
    expect(sentSums()).toEqual([]);
  });

  it('leaves rows without a provider plain', () => {
    render(<Row id={DONE} />);
    expect(shownFor(DONE)).toBe('none yet');
    expect(mockAsk).not.toHaveBeenCalled();
  });
});

/** A project with two tasks: "Clean" is done, "Paint" is open. It is red while a number that it shows is not 0. */
describe('the color for a value from related pages', () => {
  const TASKS = 'tasks';
  const TASK_IDS = ['5f0d6c1e-0000-4000-8000-0000000000a1', '5f0d6c1e-0000-4000-8000-0000000000a2'];
  const task = (data: string) => ({
    cells: {
      name: { field_type: FieldType.RichText, data: data === 'No' ? 'Paint' : 'Clean' },
      target: { field_type: FieldType.Checkbox, data },
      hours: { field_type: FieldType.Number, data: '3' },
    },
  });
  let project: YDoc;
  let projects: YDoc;
  let tasks: YDoc;
  let taskDocs: Map<string, YDoc>;
  let loadView: jest.Mock<Promise<YDoc | null>, []>;
  let getViewIdFromDatabaseId: jest.Mock<Promise<string | null>, []>;
  let createRow: (key: string) => Promise<YDoc>;
  /** The colors and values that the page showed, one after the other. */
  let shown: { color: string[]; value: string[] };

  const note = (list: string[], text: string) => {
    if (list[list.length - 1] !== text) list.push(text);
  };

  function Project() {
    const field = fieldsOf(projects)!.get('open');
    const rollup = useRollupValue({ row: rowIn(project), field, rowId: DONE, fieldId: 'open', fieldClock: 0 });

    note(shown.color, useRowColors(DONE)?.color ?? 'none');
    note(shown.value, rollup?.value.value || 'blank');
    return null;
  }

  const pass = async (ms: number, step = 100) => {
    for (let passed = 0; passed < ms; passed += step) {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(step);
      });
    }
  };

  const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  const show = (rowMap: Record<string, YDoc> = { [DONE]: project }, children: ReactNode = <Project />) =>
    render(
      <DatabaseContext.Provider
        value={{
          databaseDoc: projects,
          databasePageId: VIEW_ID,
          activeViewId: VIEW_ID,
          readOnly: false,
          rowMap,
          workspaceId: 'workspace',
          getViewIdFromDatabaseId,
          loadView,
          createRow,
        }}
      >
        <RowColorsProvider>{children}</RowColorsProvider>
      </DatabaseContext.Provider>
    );

  /** The color depends on `formula`, or on the number of open tasks. */
  const projectsWith = (formula?: string) =>
    databaseDoc({
      view: { newer: [formula ? 'formula' : 'open', 'done'] },
      fields: {
        done: fields.done,
        formula: { id: 'formula', ty: FieldType.Formula, type_option: { [FieldType.Formula]: { expression: formula } } },
        tasks: { id: 'tasks', ty: FieldType.Relation, type_option: { [FieldType.Relation]: { database_id: TASKS } } },
        open: {
          id: 'open',
          ty: FieldType.Rollup,
          type_option: {
            [FieldType.Rollup]: {
              relation_field_id: 'tasks',
              target_field_id: 'target',
              show_as: RollupDisplayMode.Calculated,
              calculation_type: CalculationType.CountUnchecked,
            },
          },
        },
      },
    });

  const projectDoc = (id: string) =>
    rowDoc({
      id,
      cells: {
        done: { field_type: FieldType.Checkbox, data: 'Yes' },
        tasks: { field_type: FieldType.Relation, data: TASK_IDS },
      },
    });

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 26, 12, 0));
    jest.spyOn(Math, 'random').mockReturnValue(0);
    forgetMissingRouteForTests();
    invalidateRelationCacheAfterRestore();
    shown = { color: [], value: [] };
    tasks = databaseDoc({
      id: TASKS,
      fields: {
        name: { id: 'name', ty: FieldType.RichText, is_primary: true, type_option: {} },
        target: { id: 'target', ty: FieldType.Checkbox, type_option: {} },
        hours: { id: 'hours', ty: FieldType.Number, type_option: {} },
      },
    });
    viewIn(tasks).set(YjsDatabaseKey.row_orders, Y.Array.from(TASK_IDS.map((id) => ({ id, height: 36 }))) as never);
    taskDocs = new Map(TASK_IDS.map((id, index) => [id, rowDoc(task(index ? 'No' : 'Yes'))]));
    loadView = jest.fn(async () => tasks);
    getViewIdFromDatabaseId = jest.fn(async () => 'tasks-view');
    createRow = async (key) => taskDocs.get(key.split('_rows_')[1])!;
    projects = projectsWith();
    project = projectDoc(DONE);
    mockAsk.mockReset();
    mockAsk.mockImplementation(async (body) => {
      const { formula, open: value = formula } = (JSON.parse(body) as RowColorsRequest).computed?.[DONE] ?? {};

      if (!value) return { row_colors: [{ row_id: DONE, color: null, undecided: true }], valid_until: null };
      return {
        row_colors: [{ row_id: DONE, color: 'number' in value && value.number ? 'Red' : 'Green' }],
        valid_until: null,
      };
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('waits until all related pages are there', async () => {
    const late = new Y.Doc() as YDoc;

    taskDocs.set(TASK_IDS[1], late);
    show();
    await pass(2_000);
    expect(shown.value).toEqual(['blank']);
    act(() => Y.applyUpdate(late, Y.encodeStateAsUpdate(rowDoc(task('No')))));
    await pass(2_000);
    expect(shown.value).toEqual(['blank', '1']);
    expect(shown.color).toEqual(['none', 'Red']);
  });

  it.each<[string, () => YDoc]>([
    [
      'a page',
      () => {
        const page = new Y.Doc() as YDoc;

        taskDocs.set(TASK_IDS[1], page);
        return page;
      },
    ],
    [
      'the related database',
      () => {
        const database = new Y.Doc() as YDoc;

        loadView.mockImplementation(async () => database);
        return database;
      },
    ],
  ])('does not wait forever for the content of %s', async (_, takeAway) => {
    const content = { [TASK_IDS[1]]: rowDoc(task('No')), database: tasks };
    const empty = takeAway();

    show();
    await pass(39_000, 1_000);
    expect(shown.color).toEqual(['none']);
    await pass(3_000, 1_000);
    expect(shown.color).toEqual(['none', 'Green']);
    // The page still shows no number, because it would be wrong. When the content comes, it is right.
    expect(shown.value).toEqual(['blank']);
    const source = taskDocs.get(TASK_IDS[1]) === empty ? content[TASK_IDS[1]] : content.database;

    act(() => Y.applyUpdate(empty, Y.encodeStateAsUpdate(source)));
    await pass(3_000, 1_000);
    expect(shown.value).toEqual(['blank', '1']);
    expect(shown.color).toEqual(['none', 'Green', 'Red']);
  });

  it('comes later if the related database cannot be reached at first', async () => {
    loadView.mockRejectedValue(CONNECTION_LOST);
    show();
    await pass(29_000);
    expect(shown.color).toEqual(['none']);
    const calls = loadView.mock.calls.length;

    loadView.mockImplementation(async () => tasks);
    await pass(3_000);
    expect(loadView.mock.calls.length).toBeGreaterThan(calls);
    expect(shown.color).toEqual(['none', 'Red']);
    // The related pages are observed again as well.
    act(() => {
      const cell = rowIn(taskDocs.get(TASK_IDS[1])!).get(YjsDatabaseKey.cells).get('target');

      (cell as unknown as Y.Map<unknown>).set('data', 'Yes');
    });
    await pass(2_000);
    expect(shown.color).toEqual(['none', 'Red', 'Green']);
  });

  it('comes as soon as the browser is online again', async () => {
    loadView.mockRejectedValue(CONNECTION_LOST);
    show();
    await pass(2_000);
    loadView.mockImplementation(async () => tasks);
    window.dispatchEvent(new Event('online'));
    await pass(1_000);
    expect(shown.color).toEqual(['none', 'Red']);
  });

  it('is asked for less and less often while the related database cannot be reached', async () => {
    const reads: number[] = [];
    const start = Date.now();

    loadView.mockImplementation(async () => {
      const second = Math.round((Date.now() - start) / 1_000);

      if (reads[reads.length - 1] !== second) reads.push(second);
      throw CONNECTION_LOST;
    });
    show();
    await pass(45 * 60_000, 30_000);
    // After 2 seconds, 4, 8 and so on, and then every ten minutes.
    expect(reads).toEqual([0, 2, 6, 14, 30, 62, 126, 254, 510, 1_022, 1_622, 2_222]);
  });

  it('is asked for by one request for all rows while the related database cannot be reached', async () => {
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `5f0d6c1e-0000-4000-8000-0000000000b${n}`);

    loadView.mockImplementation(async () => {
      await later(100);
      throw CONNECTION_LOST;
    });
    show(
      Object.fromEntries(ids.map((id) => [id, projectDoc(id)])),
      ids.map((id) => <Row id={id} key={id} />)
    );
    await pass(2_000);
    expect(loadView).toHaveBeenCalledTimes(1);
    // Once after 2 seconds, 4, 8 and 16.
    await pass(32_000, 1_000);
    expect(loadView).toHaveBeenCalledTimes(5);
  });

  it('is asked for once more after a while if nobody may open the related database', async () => {
    loadView.mockRejectedValue(serverError(ERROR_CODE.NOT_HAS_PERMISSION));
    show();
    await pass(2_000);
    expect(shown.color).toEqual(['none', 'Green']);
    loadView.mockImplementation(async () => tasks);
    await pass(31_000);
    expect(shown.color).toEqual(['none', 'Green', 'Red']);
  });

  it('comes later if the related database of a rollup in a formula is not found at first', async () => {
    projects = projectsWith('if(prop("open") > 0, 1, 0)');
    getViewIdFromDatabaseId.mockResolvedValue(null);
    show();
    await pass(5_000);
    expect(shown.color).toEqual(['none']);
    getViewIdFromDatabaseId.mockResolvedValue('tasks-view');
    await pass(3_000);
    expect(shown.color).toEqual(['none', 'Red']);
  });

  it.each([
    ['a rollup', undefined],
    ['a rollup in a formula', 'if(prop("open") > 0, 1, 0)'],
    ['names in a formula', 'if(prop("tasks").join(" ").contains("Paint"), 1, 0)'],
  ])('does not wait for minutes if the related database is not in the list: %s', async (_reader, expression) => {
    projects = projectsWith(expression);
    getViewIdFromDatabaseId.mockResolvedValue(null);
    show();
    await pass(24_000);
    expect(shown.color).toEqual(['none']);
    await pass(8_000);
    expect(shown.color).toEqual(['none', 'Green']);
  });

  it('waits for the names of the related pages that a formula reads', async () => {
    projects = projectsWith('if(prop("tasks").join(" ").contains("Paint"), 1, 0)');
    createRow = async (key) => {
      await later(1_000);
      return taskDocs.get(key.split('_rows_')[1])!;
    };

    show();
    await pass(900);
    expect(mockAsk).toHaveBeenCalled();
    await pass(1_000);
    expect(shown.color).toEqual(['none', 'Red']);
    // The row keeps its color until the new name is there.
    act(() => {
      const cell = rowIn(taskDocs.get(TASK_IDS[1])!).get(YjsDatabaseKey.cells).get('name');

      (cell as unknown as Y.Map<unknown>).set('data', 'Paint the door');
    });
    await pass(2_000);
    expect(shown.color).toEqual(['none', 'Red']);
  });

  it('does not wait for minutes until the last name was looked up', async () => {
    const manyTasks = Array.from({ length: 30 }, (_, n) => `5f0d6c1e-0000-4000-8000-0000000001${10 + n}`);

    projects = projectsWith('if(prop("tasks").join(" ").contains("Paint"), 1, 0)');
    act(() => {
      const cell = rowIn(project).get(YjsDatabaseKey.cells).get('tasks') as unknown as Y.Map<unknown>;

      cell.set('data', Y.Array.from(manyTasks));
    });
    // Only a few names are looked up at a time, and each of them takes as long as the app tries to connect.
    loadView.mockImplementation(async () => {
      await later(24_000);
      throw CONNECTION_LOST;
    });
    const { unmount } = show();

    // The answer comes after 24 seconds, and the names may still come for a while.
    await pass(48_000, 1_000);
    expect(shown.color).toEqual(['none']);
    await pass(3_000, 1_000);
    expect(shown.color).toEqual(['none', 'Green']);
    // The lookups that are still waiting would keep the next test waiting as well.
    unmount();
    await pass(100_000, 1_000);
  });

  describe('that a formula reads', () => {
    const HOURS = 'prop("tasks").last().prop("hours")';
    const requests = () => mockAsk.mock.calls.map(([body]) => JSON.parse(body) as RowColorsRequest);

    beforeEach(() => {
      projects = projectsWith(HOURS);
    });

    it('comes with the value, and the server hears what the formula returns', async () => {
      loadView.mockImplementation(async () => {
        await later(1_000);
        return tasks;
      });
      show();
      await pass(900);
      expect(requests().map((request) => request.formula_types)).toEqual([undefined]);
      expect(shown.color).toEqual(['none']);
      await pass(2_000);
      expect(requests().slice(-1)).toEqual([
        expect.objectContaining({
          formula_types: { formula: FieldType.Number },
          computed: { [DONE]: { formula: { type: 'number', number: 3, text: '3' } } },
        }),
      ]);
      expect(shown.color).toEqual(['none', 'Red']);
      const asked = requests().length;

      await pass(5_000);
      expect(requests()).toHaveLength(asked);
    });

    it('is asked for once if the related database is open already', async () => {
      const { unmount } = show();

      await pass(2_000);
      unmount();
      mockAsk.mockClear();
      projects = projectsWith(HOURS);
      project = projectDoc(DONE);
      show();
      await pass(2_000);
      expect(requests().filter((request) => request.computed)).toEqual([
        expect.objectContaining({ formula_types: { formula: FieldType.Number } }),
      ]);
    });

    it('is that of the value on the page if nobody may open what the formula does not need', async () => {
      projects = projectsWith(`if(prop("done"), 1, ${HOURS})`);
      loadView.mockRejectedValue(serverError(ERROR_CODE.NOT_HAS_PERMISSION));
      show();
      await pass(39_000, 1_000);
      expect(shown.color).toEqual(['none']);
      await pass(3_000, 1_000);
      expect(shown.color).toEqual(['none', 'Red']);
      expect(requests().slice(-1)[0].computed).toEqual({
        [DONE]: { formula: { type: 'number', number: 1, text: '1' } },
      });
    });

    it('waits for the content of a page', async () => {
      const late = new Y.Doc() as YDoc;

      taskDocs.set(TASK_IDS[1], late);
      show();
      await pass(30_000, 1_000);
      expect(shown.color).toEqual(['none']);
      act(() => Y.applyUpdate(late, Y.encodeStateAsUpdate(rowDoc(task('No')))));
      await pass(1_000);
      expect(shown.color).toEqual(['none', 'Red']);
    });

    it.each<[string, () => void]>([
      ['of pages that nobody may open', () => loadView.mockRejectedValue(serverError(ERROR_CODE.NOT_HAS_PERMISSION))],
      ['of a page that never comes', () => void taskDocs.set(TASK_IDS[1], new Y.Doc() as YDoc)],
    ])('does not wait forever for the content %s', async (_, takeAway) => {
      takeAway();
      show();
      await pass(39_000, 1_000);
      expect(shown.color).toEqual(['none']);
      await pass(3_000, 1_000);
      expect(shown.color).toEqual(['none', 'Green']);
      // It is still welcome.
      loadView.mockImplementation(async () => tasks);
      act(() => {
        const page = taskDocs.get(TASK_IDS[1])!;

        if (!rowIn(page)) Y.applyUpdate(page, Y.encodeStateAsUpdate(rowDoc(task('No'))));
      });
      await pass(31_000, 1_000);
      expect(shown.color).toEqual(['none', 'Green', 'Red']);
    });

    it('comes as well if the formula is in the related pages, and a rollup lists what it returns', async () => {
      const [taskId] = TASK_IDS;
      const tab = openTab({
        projects: {
          fields: [relation('tasks'), rollup('hours', 'tasks', 'first', { show_as: RollupDisplayMode.OriginalList })],
          rows: { [DONE]: { tasks: link(taskId) } },
        },
        tasks: {
          fields: [NAME, relation('steps'), formula('first', 'prop("steps").first().prop("effort")')],
          rows: { [taskId]: { steps: link('step') } },
        },
        steps: {
          fields: [NAME, { id: 'effort', ty: FieldType.Number, type_option: {} } as typeof NAME],
          rows: { step: { effort: { field_type: FieldType.Number, data: '3' } } },
        },
      });

      tab.open('projects', {
        settings: { newer: 'hours' },
        children: (
          <RowColorsProvider>
            <Row id={DONE} />
          </RowColorsProvider>
        ),
      });
      await pass(3_000);
      const [last] = requests().slice(-1);

      expect(last.rollup_targets?.hours).toMatchObject({ id: 'first', ty: FieldType.Number });
      expect(last.computed?.[DONE].hours).toEqual({
        type: 'related',
        rows: [{ id: taskId, cells: { first: { field_type: FieldType.Number, data: '3' } } }],
        text: '3',
      });
    });
  });

  it('is right at once although the names of a closed page were still being looked up', async () => {
    const people = Array.from({ length: 100 }, (_, n) => `person-${n}`);
    const tab = openTab({
      teams: {
        fields: [relation('people'), formula('names', 'prop("people").join(", ")')],
        rows: Object.fromEntries(people.map((id) => [`team-of-${id}`, { people: link(id) }])),
      },
      people: { fields: [NAME], rows: {} },
    });

    tab.away.people = NO_CONNECTION;
    const before = tab.open('teams', { fields: ['names'] });

    await pass(1_000);
    before.close();
    projects = projectsWith('if(prop("tasks").join(" ").contains("Paint"), 1, 0)');
    show();
    await pass(1_000);
    expect(shown.color).toEqual(['none', 'Red']);
    await pass(60_000, 1_000);
    expect(shown.color).toEqual(['none', 'Red']);
  });

  it('comes later if the names that a formula reads could not be looked up at first', async () => {
    projects = projectsWith('if(prop("tasks").join(" ").contains("Paint"), 1, 0)');
    loadView.mockRejectedValue(CONNECTION_LOST);
    show();
    await pass(4_000);
    expect(shown.color).toEqual(['none']);
    loadView.mockImplementation(async () => tasks);
    await pass(3_000);
    expect(shown.color).toEqual(['none', 'Red']);
  });

  it('leaves the value in the cell until there is a new one', async () => {
    const newTask = '5f0d6c1e-0000-4000-8000-0000000000a3';
    let calls = 0;

    taskDocs.set(newTask, rowDoc(task('No')));
    // Two components read the same value, and their reads end at different times.
    createRow = async (key) => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, calls));
      return taskDocs.get(key.split('_rows_')[1])!;
    };

    show();
    await pass(300, 1);
    expect(shown.value).toEqual(['blank', '1']);
    calls = 0;
    act(() => {
      const cell = rowIn(project).get(YjsDatabaseKey.cells).get('tasks') as unknown as Y.Map<unknown>;

      cell.set('data', Y.Array.from([...TASK_IDS, newTask]));
    });
    await pass(300, 1);
    expect(shown.value).toEqual(['blank', '1', '2']);
    expect(shown.color).toEqual(['none', 'Red']);
  });
});
