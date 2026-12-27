import * as Y from 'yjs';

import { ERROR_CODE } from '@/application/constants';
import { CalculationType, FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import {
  evaluateRollupCell,
  invalidateRollupCacheAfterRestore,
  invalidateRollupCell,
  isRollupValueReady,
  readRollupCell,
  readRollupCellSync,
  RollupCellValue,
  RollupComputeContext,
  subscribeRollupCell,
} from '@/application/database-yjs/rollup/cache';
import { YDoc, YjsDatabaseKey } from '@/application/types';

import {
  BUSY,
  CONNECTION_LOST,
  databaseDoc,
  databaseIn,
  listRows,
  rowDoc,
  rowIn,
  serverError,
  viewIn,
} from './database-documents';

const NOW = new Date(2026, 11, 26, 12, 0);

const relationTo = (databaseId: string) => ({
  id: `to-${databaseId}`,
  ty: FieldType.Relation,
  type_option: { [FieldType.Relation]: { database_id: databaseId } },
});

const rollupOver = (databaseId: string, target: string, option: Record<string, unknown> = {}) => ({
  id: 'rollup',
  ty: FieldType.Rollup,
  type_option: {
    [FieldType.Rollup]: {
      relation_field_id: `to-${databaseId}`,
      target_field_id: target,
      show_as: RollupDisplayMode.Calculated,
      calculation_type: CalculationType.CountChecked,
      ...option,
    },
  },
});

const linkTo = (databaseId: string, ...ids: string[]) => ({
  [`to-${databaseId}`]: { field_type: FieldType.Relation, data: ids },
});

const checked = { done: { field_type: FieldType.Checkbox, data: 'Yes' } };

/** The content of a page that was opened before it came. */
function fill(page: YDoc, cells: Record<string, unknown>) {
  Y.applyUpdate(page, Y.encodeStateAsUpdate(rowDoc({ cells })));
}

describe('a rollup', () => {
  let pages: Record<string, YDoc>;
  let databases: Record<string, YDoc>;
  let project: YDoc;
  let loadView: jest.Mock<Promise<YDoc | null>, [string]>;

  const contextOf = (option: Record<string, unknown> = {}, target = 'done'): RollupComputeContext => {
    const doc = databaseDoc({
      fields: { 'to-tasks': relationTo('tasks'), rollup: rollupOver('tasks', target, option) },
    });

    return {
      baseDoc: doc,
      database: databaseIn(doc),
      rollupField: databaseIn(doc).get(YjsDatabaseKey.fields).get('rollup'),
      row: rowIn(project),
      rowId: 'project',
      fieldId: 'rollup',
      getViewIdFromDatabaseId: async (databaseId) => databaseId,
      loadView,
      createRow: async (key) => pages[key.split('_rows_')[1]],
    };
  };

  const read = (option?: Record<string, unknown>, target?: string): Promise<RollupCellValue> =>
    evaluateRollupCell(contextOf(option, target));

  /** A failed request counts for everybody who asks in the next second. */
  const forgetFailure = () => jest.advanceTimersByTimeAsync(1_000);

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    pages = { ready: rowDoc({ cells: checked }), late: new Y.Doc() as YDoc };
    project = rowDoc({ id: 'project', cells: linkTo('tasks', 'ready', 'late') });
    databases = {
      tasks: databaseDoc({
        id: 'tasks',
        fields: {
          done: { id: 'done', ty: FieldType.Checkbox, type_option: {} },
          'to-steps': relationTo('steps'),
          rollup: rollupOver('steps', 'done'),
          formula: {
            id: 'formula',
            name: 'Formula',
            ty: FieldType.Formula,
            type_option: { [FieldType.Formula]: { expression: 'prop("rollup") > 0' } },
          },
          'first-step': {
            id: 'first-step',
            name: 'First step',
            ty: FieldType.Formula,
            type_option: { [FieldType.Formula]: { expression: 'prop("to-steps").first().prop("done")' } },
          },
          'all-steps': {
            id: 'all-steps',
            name: 'All steps',
            ty: FieldType.Formula,
            type_option: { [FieldType.Formula]: { expression: 'prop("to-steps").length()' } },
          },
          'done-or-steps': {
            id: 'done-or-steps',
            name: 'Done or steps',
            ty: FieldType.Formula,
            type_option: { [FieldType.Formula]: { expression: 'if(prop("done"), 5, prop("rollup"))' } },
          },
        },
      }),
      steps: databaseDoc({
        id: 'steps',
        fields: {
          name: { id: 'name', ty: FieldType.RichText, is_primary: true, type_option: {} },
          done: { id: 'done', ty: FieldType.Checkbox, type_option: {} },
        },
      }),
    };
    listRows(databases.tasks, ['ready', 'late']);
    loadView = jest.fn(async (viewId: string) => databases[viewId] ?? null);
  });

  afterEach(() => jest.useRealTimers());

  it.each<[string, Record<string, unknown>, string]>([
    ['the checked pages', {}, '2'],
    ['the empty values', { calculation_type: CalculationType.CountEmpty }, '0'],
    ['a list', { show_as: RollupDisplayMode.OriginalList }, 'Yes, Yes'],
  ])('of %s is not ready until every related page has its content', async (_, option, value) => {
    const part = await read(option);

    expect(part.pending).toBe(true);
    expect(isRollupValueReady(part)).toBe(false);
    fill(pages.late, checked);
    const whole = await read(option);

    expect(whole).not.toHaveProperty('pending');
    expect(isRollupValueReady(whole)).toBe(true);
    expect(whole.value).toBe(value);
  });

  it('counts related pages without their content', async () => {
    const value = await read({ calculation_type: CalculationType.Count });

    expect(value.value).toBe('2');
    expect(isRollupValueReady(value)).toBe(true);
  });

  it('does not wait for a page that its database does not have any longer', async () => {
    listRows(databases.tasks, ['ready']);
    expect(isRollupValueReady(await read())).toBe(true);
    // Nobody knows the pages of a database that is still on its way.
    viewIn(databases.tasks).delete(YjsDatabaseKey.row_orders);
    pages.late = new Y.Doc() as YDoc;
    expect(isRollupValueReady(await read())).toBe(false);
  });

  it('is never a part of the whole, however long a page takes', async () => {
    expect((await read()).pending).toBe(true);
    jest.setSystemTime(NOW.getTime() + 60 * 60_000);
    expect(await read()).toMatchObject({ value: '', pending: true });
  });

  it.each<[string, string, number, () => void]>([
    ['the content of pages that a formula only counts', 'all-steps', 1, () => undefined],
    ['the content of pages behind a rollup that a formula does not need', 'done-or-steps', 5, () => undefined],
    [
      'a database that a formula does not need',
      'done-or-steps',
      5,
      () =>
        loadView.mockImplementation(async (viewId) => {
          if (viewId === 'steps') throw CONNECTION_LOST;
          return databases[viewId];
        }),
    ],
  ])('does not wait for %s', async (_, target, number, prepare) => {
    pages = { ready: rowDoc({ cells: { ...checked, ...linkTo('steps', 'step') } }), step: new Y.Doc() as YDoc };
    project = rowDoc({ id: 'project', cells: linkTo('tasks', 'ready') });
    listRows(databases.steps, ['step']);
    prepare();
    const value = await read({ calculation_type: CalculationType.Sum }, target);

    expect(isRollupValueReady(value)).toBe(true);
    expect(value.rawNumeric).toBe(number);
  });

  it.each<[string, Record<string, unknown>, string]>([
    [
      'the names of the pages that a related page links to',
      { calculation_type: CalculationType.CountNonEmpty },
      'to-steps',
    ],
    ['the rollup that a formula of a related page reads', {}, 'formula'],
  ])('waits for %s', async (_, option, target) => {
    pages = { ready: rowDoc({ cells: linkTo('steps', 'step') }), step: new Y.Doc() as YDoc };
    project = rowDoc({ id: 'project', cells: linkTo('tasks', 'ready') });
    listRows(databases.steps, ['step']);
    expect(isRollupValueReady(await read(option, target))).toBe(false);
    fill(pages.step, { ...checked, name: { field_type: FieldType.RichText, data: 'Buy paint' } });
    const value = await read(option, target);

    expect(isRollupValueReady(value)).toBe(true);
    expect(value.value).toBe('1');
  });

  it.each([
    ['no connection', CONNECTION_LOST],
    ['a busy server', BUSY],
    ['a server that fails', { code: 503, message: 'Service Unavailable', sourceDomain: 'http', httpStatus: 503 }],
    ['an error that nobody knows', new Error('The storage is closed')],
  ])('is not ready after %s, and is read the next time', async (_, error) => {
    pages.late = rowDoc({ cells: checked });
    loadView.mockRejectedValueOnce(error);
    // Those who ask at the same time share the request.
    const [first, second] = await Promise.all([read(), read()]);

    expect(loadView).toHaveBeenCalledTimes(1);
    expect(first).toEqual({ value: '', unavailable: 'connection' });
    expect(second).toEqual(first);
    expect(isRollupValueReady(first)).toBe(false);
    await forgetFailure();
    expect(await read()).toMatchObject({ value: '2', rawNumeric: 2 });
  });

  it('gets the same answer from a database that could not be loaded just now', async () => {
    pages.late = rowDoc({ cells: checked });
    loadView.mockRejectedValueOnce(CONNECTION_LOST);
    await read();
    await jest.advanceTimersByTimeAsync(900);
    expect((await read()).unavailable).toBe('connection');
    expect(loadView).toHaveBeenCalledTimes(1);
    // Unless the browser is online again.
    window.dispatchEvent(new Event('online'));
    expect((await read()).value).toBe('2');
    expect(loadView).toHaveBeenCalledTimes(2);
  });

  it('is computed once if it changed several times while others were read', async () => {
    let answer: (doc: YDoc) => void = () => undefined;
    const context = contextOf();
    const createRow = jest.fn(context.createRow);
    const readRow = (rowId: string) => readRollupCell({ ...context, rowId, createRow });

    pages.late = rowDoc({ cells: checked });
    loadView.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    // No more than four are computed at a time.
    const reads = ['a', 'b', 'c', 'd'].map(readRow);

    [1, 2, 3].forEach(() => {
      reads.push(readRow('project'));
      invalidateRollupCell('project:rollup');
    });
    const last = readRow('project');

    answer(databases.tasks);
    await Promise.all(reads);
    expect((await last).value).toBe('2');
    // Five rows with two related pages each.
    expect(createRow).toHaveBeenCalledTimes(10);
  });

  it.each<[string, string, CalculationType, string]>([
    ['the names that a related page links to', 'to-steps', CalculationType.CountNonEmpty, '0'],
    ['the pages that a formula of a related page reads', 'first-step', CalculationType.CountChecked, ''],
    ['the pages behind a rollup that such a formula reads', 'formula', CalculationType.CountChecked, '0'],
  ])('is not ready while %s cannot be loaded', async (_, target, calculation, without) => {
    pages = {
      ready: rowDoc({ cells: linkTo('steps', 'step') }),
      step: rowDoc({ cells: { ...checked, name: { field_type: FieldType.RichText, data: 'Buy paint' } } }),
    };
    project = rowDoc({ id: 'project', cells: linkTo('tasks', 'ready') });
    listRows(databases.steps, ['step']);
    let failures = 1;

    loadView.mockImplementation(async (viewId) => {
      if (viewId === 'steps' && failures-- > 0) throw CONNECTION_LOST;
      return databases[viewId];
    });
    const option = { calculation_type: calculation };

    const first = await read(option, target);

    expect(first).toMatchObject({ value: without, unavailable: 'connection' });
    expect(isRollupValueReady(first)).toBe(false);
    await forgetFailure();
    const value = await read(option, target);

    expect(isRollupValueReady(value)).toBe(true);
    expect(value.value).toBe('1');
  });

  it('is not ready while the list of databases lacks one that a formula reads', async () => {
    pages = { ready: rowDoc({ cells: linkTo('steps', 'step') }), step: rowDoc({ cells: checked }) };
    project = rowDoc({ id: 'project', cells: linkTo('tasks', 'ready') });
    listRows(databases.steps, ['step']);
    const listed = new Set(['tasks']);
    const readFirstStep = () =>
      evaluateRollupCell({
        ...contextOf({}, 'first-step'),
        getViewIdFromDatabaseId: async (databaseId) => (listed.has(databaseId) ? databaseId : null),
      });

    expect(await readFirstStep()).toMatchObject({ value: '', pending: true, unavailable: 'connection' });
    listed.add('steps');
    await forgetFailure();
    const value = await readFirstStep();

    expect(isRollupValueReady(value)).toBe(true);
    expect(value.value).toBe('1');
  });

  it.each([
    ['may not be read', serverError(ERROR_CODE.NOT_HAS_PERMISSION)],
    ['is gone', serverError(ERROR_CODE.RECORD_NOT_FOUND)],
    ['was deleted', serverError(ERROR_CODE.RECORD_DELETED)],
  ])('has no value if its database %s', async (_, error) => {
    loadView.mockRejectedValueOnce(error);
    const value = await read();

    expect(value).toEqual({ value: '', unavailable: 'source' });
    expect(isRollupValueReady(value)).toBe(true);
  });

  describe('that is missing', () => {
    const NOBODY_MAY = serverError(ERROR_CODE.NOT_HAS_PERMISSION);
    let leave: () => void;

    beforeEach(async () => {
      invalidateRollupCacheAfterRestore();
      pages.late = rowDoc({ cells: checked });
      loadView.mockRejectedValueOnce(NOBODY_MAY);
      leave = subscribeRollupCell('project:rollup', () => undefined);
      expect((await readRollupCell(contextOf())).unavailable).toBe('source');
      await forgetFailure();
    });

    afterEach(() => leave());

    it('is read again until it is there', async () => {
      expect(jest.getTimerCount()).toBe(1);
      await jest.advanceTimersByTimeAsync(2_000);
      expect(readRollupCellSync(contextOf()).value).toBe('2');
      expect(jest.getTimerCount()).toBe(0);
    });

    it('is not read again without readers, but for the next one', async () => {
      leave();
      await jest.advanceTimersByTimeAsync(0);
      expect(jest.getTimerCount()).toBe(0);
      leave = subscribeRollupCell('project:rollup', () => undefined);
      expect((await readRollupCell(contextOf())).unavailable).toBe('source');
      await jest.advanceTimersByTimeAsync(2_000);
      expect(readRollupCellSync(contextOf()).value).toBe('2');
    });

    it('is forgotten when a database is restored', async () => {
      invalidateRollupCacheAfterRestore();
      await jest.advanceTimersByTimeAsync(0);
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});
