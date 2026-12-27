import { FormulaCell } from '@/application/database-yjs/cell.type';
import { CalculationType, FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import { evaluateRollupCell, RollupCellValue } from '@/application/database-yjs/rollup/cache';
import { getRowKey } from '@/application/database-yjs/row_meta';
import { YDatabase, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import { databaseDoc, NO_ACCESS, rowDoc, rowIn } from '../../__tests__/database-documents';
import { formulaColorValue, rollupColorValue } from '../computed-values';
import { computedFieldParts } from '../request-parts';
import { fieldsOf } from '../view-parts';

const TASKS = '5f0d6c1e-0000-4000-9000-000000000001';

type Cell = Record<string, unknown> & { field_type: FieldType };

interface Rollup {
  target?: { type: FieldType; option?: Record<string, unknown> };
  /** The cells of the related pages. `field_type` tells what they hold. */
  cells?: (Cell | undefined)[];
  showAs?: RollupDisplayMode;
  calculation?: CalculationType;
  option?: Record<string, unknown>;
  hasAccess?: boolean;
}

let lastId = 0;

/** Computes the rollup of a project over the property `target` of its tasks. */
async function computeRollup({
  target,
  cells = [],
  showAs = RollupDisplayMode.Calculated,
  calculation = CalculationType.Count,
  option = {},
  hasAccess = true,
}: Rollup) {
  lastId += 1;
  const viewId = `tasks-${lastId}`;
  const taskIds = cells.map((_, index) => `task-${lastId}-${index}`);
  const fields = {
    source: { id: 'source', ty: FieldType.Number, type_option: { [FieldType.Number]: { format: 0 } } },
    ...(target
      ? { target: { id: 'target', ty: target.type, type_option: { [target.type]: target.option ?? {} } } }
      : {}),
  };
  const tasks = databaseDoc({ fields });
  const projects = databaseDoc({
    fields: {
      tasks: { id: 'tasks', ty: FieldType.Relation, type_option: { [FieldType.Relation]: { database_id: TASKS } } },
      rollup: {
        id: 'rollup',
        ty: FieldType.Rollup,
        type_option: {
          [FieldType.Rollup]: {
            relation_field_id: 'tasks',
            target_field_id: 'target',
            show_as: showAs,
            calculation_type: calculation,
            ...option,
          },
        },
      },
    },
  });
  const taskRows = new Map(
    cells.map((cell, index) => [
      taskIds[index],
      rowDoc({
        id: taskIds[index],
        cells: cell ? { [target && target.type === FieldType.Formula ? 'source' : 'target']: cell } : {},
        created_at: 1797492600,
        last_modified: 1798183800,
      }),
    ])
  );
  const rowId = `project-${lastId}`;
  const project = rowDoc({ id: rowId, cells: { tasks: { field_type: FieldType.Relation, data: taskIds } } });
  const rollup = fieldsOf(projects)!.get('rollup');
  const value = await evaluateRollupCell({
    baseDoc: projects,
    database: projects.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase,
    rollupField: rollup,
    row: rowIn(project),
    rowId,
    fieldId: 'rollup',
    getViewIdFromDatabaseId: async () => viewId,
    loadView: async () => {
      if (!hasAccess) throw NO_ACCESS.error;
      return tasks;
    },
    createRow: async (key) => taskRows.get(taskIds.find((id) => key.endsWith(getRowKey('', id).slice(1))) ?? '')!,
  });

  const collected = computedFieldParts(['rollup'], fieldsOf(projects)!).rollup_targets?.rollup;

  return { rollup, value, taskIds, color: rollupColorValue(rollup, value), collected };
}

const number = (data: string): Cell => ({ field_type: FieldType.Number, data });

describe('the value of a rollup', () => {
  it('is a number that nobody scales', async () => {
    const average = await computeRollup({
      target: { type: FieldType.Number, option: { format: 1 } },
      cells: [number('0.4'), number('0.8')],
      calculation: CalculationType.Average,
    });

    expect(average.color).toMatchObject({ type: 'number', text: average.value.value });
    expect((average.color as { number: number }).number).toBeCloseTo(0.6);
    expect(average.collected).toEqual({
      id: 'target',
      ty: FieldType.Number,
      type_option: { [FieldType.Number]: { format: 1 } },
    });
  });

  it('is a date, or none', async () => {
    const date = (data: string): Cell => ({
      field_type: FieldType.DateTime,
      data,
      include_time: false,
      is_range: false,
    });
    const target = { type: FieldType.DateTime };
    const latest = { target, calculation: CalculationType.DateLatest };

    expect((await computeRollup({ ...latest, cells: [date('1798183800'), date('1798270200')] })).color).toMatchObject({
      type: 'date',
      start: 1798270200,
      end: null,
    });
    expect((await computeRollup({ ...latest, cells: [date('1798183859')] })).color).toMatchObject({ start: 1798183800 });
    expect((await computeRollup({ ...latest, cells: [undefined] })).color).toMatchObject({ type: 'date', start: null });
  });

  it('is the related pages for one that lists them', async () => {
    const { color, taskIds, collected } = await computeRollup({
      target: { type: FieldType.Checkbox },
      cells: [{ field_type: FieldType.Checkbox, data: 'Yes' }, undefined],
      showAs: RollupDisplayMode.OriginalList,
    });

    // Nothing else of the pages: when somebody edited them, for example, changes all the time.
    expect(color).toEqual({
      type: 'related',
      rows: [
        { id: taskIds[0], cells: { target: { field_type: FieldType.Checkbox, data: 'Yes' } } },
        { id: taskIds[1], cells: {} },
      ],
      text: expect.any(String),
    });
    expect(collected).toMatchObject({ id: 'target', ty: FieldType.Checkbox });
  });

  it('has the time of the related pages if that is what the rollup lists', async () => {
    const { color, taskIds } = await computeRollup({
      target: { type: FieldType.LastEditedTime },
      cells: [undefined],
      showAs: RollupDisplayMode.OriginalList,
    });

    expect(color).toEqual({
      type: 'related',
      rows: [{ id: taskIds[0], cells: {}, last_modified: 1798183800 }],
      text: expect.any(String),
    });
  });

  it('is what a formula returned in the related pages, stored like a property of that type', async () => {
    const list = (expression: string, format = 0) =>
      computeRollup({
        target: { type: FieldType.Formula, option: { expression, format } },
        cells: [number('2'), number('30')],
        showAs: RollupDisplayMode.OriginalList,
      });
    const cellsOf = ({ color }: Awaited<ReturnType<typeof list>>) =>
      color?.type === 'related' ? color.rows.map((row) => row.cells.target) : color;

    const numbers = await list('prop("source") * 2', 1);

    expect(cellsOf(numbers)).toEqual([number('4'), number('60')]);
    expect(numbers.collected).toEqual({
      id: 'target',
      ty: FieldType.Number,
      type_option: { [FieldType.Number]: { format: 1 } },
    });

    // The page shows it as 40%, which is one part of the property.
    const percents = await list('prop("source") / 5', 36);

    expect(percents.value.list).toEqual(['40%', '600%']);
    expect(cellsOf(percents)).toEqual([number('0.4'), number('6')]);
    expect(percents.collected?.type_option).toEqual({ [FieldType.Number]: { format: 36 } });

    const checks = await list('prop("source") > 10');

    expect(cellsOf(checks)).toEqual([
      { field_type: FieldType.Checkbox, data: 'No' },
      { field_type: FieldType.Checkbox, data: 'Yes' },
    ]);
    expect(checks.collected).toEqual({ id: 'target', ty: FieldType.Checkbox, type_option: {} });

    const texts = await list('"Task " + format(prop("source"))');

    expect(cellsOf(texts)).toEqual([
      { field_type: FieldType.RichText, data: 'Task 2' },
      { field_type: FieldType.RichText, data: 'Task 30' },
    ]);
    expect(texts.collected).toEqual({ id: 'target', ty: FieldType.RichText, type_option: {} });

    const dates = await list('fromTimestamp(prop("source") * 86400000 + 59000)');

    expect(cellsOf(dates)).toEqual([
      { field_type: FieldType.DateTime, data: String(2 * 86400) },
      { field_type: FieldType.DateTime, data: String(30 * 86400) },
    ]);
    expect(dates.collected).toEqual({ id: 'target', ty: FieldType.DateTime, type_option: {} });
  });

  it('tells apart why there is none', async () => {
    const target = { type: FieldType.Number };

    // Nothing to collect, which is an empty value.
    expect((await computeRollup({ cells: [number('1')] })).color).toEqual({ type: 'text', text: '' });
    expect((await computeRollup({ target, option: { relation_field_id: '' } })).color).toEqual({
      type: 'text',
      text: '',
    });
    // The related database cannot be read.
    expect((await computeRollup({ target, cells: [number('1')], hasAccess: false })).color).toEqual({ type: 'failed' });
    const { rollup } = await computeRollup({ target });

    expect(rollupColorValue(rollup, { value: '', error: 'This formula refers to itself' })).toEqual({ type: 'failed' });
    // It is still on its way.
    expect(rollupColorValue(rollup, { value: '', pending: true })).toBeUndefined();
    expect(rollupColorValue(rollup, { value: '', pending: true }, true)).toEqual({ type: 'failed' });
  });

  it('fails for a list of what another rollup shows, which nobody computes here', async () => {
    const { rollup, value } = await computeRollup({
      target: { type: FieldType.Rollup },
      cells: [undefined],
      showAs: RollupDisplayMode.OriginalList,
    });

    expect(rollupColorValue(rollup, value)).toEqual({ type: 'failed' });
  });

  it('has an exact number where the page rounds it', () => {
    const stored: RollupCellValue = { value: '0.33', rawNumeric: 1 / 3 };
    const rollup = fieldsOf(
      databaseDoc({ fields: { r: { id: 'r', ty: FieldType.Rollup, type_option: { [FieldType.Rollup]: {} } } } })
    )!.get('r');

    expect(rollup.get(YjsDatabaseKey.id)).toBe('r');
    expect(rollupColorValue(rollup, stored)).toEqual({ type: 'number', number: 1 / 3, text: '0.33' });
  });
});

describe('the value of a formula', () => {
  const cell = (value: Partial<FormulaCell>): FormulaCell =>
    ({
      createdAt: 0,
      lastModified: 0,
      fieldType: FieldType.Formula,
      data: '',
      value: null,
      resultType: 'text',
      ...value,
    } as FormulaCell);

  it.each([
    ['text', cell({ resultType: 'text', data: 'High' }), { type: 'text', text: 'High' }],
    [
      'a number',
      cell({ resultType: 'number', data: '12%', rawNumeric: 0.12 }),
      { type: 'number', number: 0.12, text: '12%' },
    ],
    ['no number', cell({ resultType: 'number' }), { type: 'number', number: null, text: '' }],
    ['yes', cell({ resultType: 'boolean', data: 'Yes', rawBoolean: true }), { type: 'checkbox', checked: true }],
    ['no', cell({ resultType: 'boolean', data: 'No', rawBoolean: false }), { type: 'checkbox', checked: false }],
    [
      'a date',
      cell({ resultType: 'date', data: 'Dec 25, 2026', rawDate: { start: 1798183800 } as FormulaCell['rawDate'] }),
      { type: 'date', start: 1798183800, end: null, text: 'Dec 25, 2026' },
    ],
    [
      'a date without its seconds, which change all the time in one of now()',
      cell({ resultType: 'date', rawDate: { start: 1798183859, end: 1798183861 } as FormulaCell['rawDate'] }),
      { type: 'date', start: 1798183800, end: 1798183860, text: '' },
    ],
    ['no date', cell({ resultType: 'date' }), { type: 'date', start: null, end: null, text: '' }],
    [
      'a list',
      cell({
        resultType: 'list',
        value: {
          type: 'list',
          items: [
            { type: 'text', value: 'a' },
            { type: 'number', value: 2 },
          ],
        } as FormulaCell['value'],
      }),
      { type: 'list', items: ['a', '2'] },
    ],
    ['an error', cell({ error: 'Division by zero' }), { type: 'failed' }],
    ['one that waits for a rollup', cell({ resultType: 'number', isWaiting: true }), undefined],
  ])('can be %s', (_, formula, value) => {
    expect(formulaColorValue(formula)).toEqual(value);
  });

  it('is what the page shows if something that it reads never comes', () => {
    const waiting = cell({ resultType: 'number', data: '1', rawNumeric: 1, isWaiting: true, isPending: true });

    expect(formulaColorValue(waiting)).toBeUndefined();
    expect(formulaColorValue(waiting, true)).toEqual({ type: 'number', number: 1, text: '1' });
    expect(formulaColorValue({ ...waiting, data: '', rawNumeric: undefined, hasNoValue: true }, true)).toEqual({
      type: 'failed',
    });
  });
});
