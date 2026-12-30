import {
  cellsIn,
  databaseDoc,
  propertiesOf,
  rowDoc,
  rowIn,
  storeIntegers,
  viewIn,
} from '@/application/database-yjs/__tests__/database-documents';
import { FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import { NumberFormat } from '@/application/database-yjs/fields';
import type { RollupCellValue } from '@/application/database-yjs/rollup/cache';
import { rememberRollupTarget } from '@/application/database-yjs/rollup/filter';
import { ComputedColorValue, stringifyStored } from '@/application/services/js-services/http/conditional-color-api';
import { YDoc, YjsDatabaseKey } from '@/application/types';

import { rollupColorValue } from '../computed-values';
import { colorsQuestion, namedFieldIds, pickFields, settingsQuestion, storedRow } from '../request-parts';
import { rowColorsRequest, rowQuestion } from '../row-colors-request';
import { fieldsOf } from '../view-parts';

import { chooseTags, chooseTagsElsewhere } from './choose-tags';

import type * as Y from 'yjs';

const cells: Record<string, { field_type: FieldType; [key: string]: unknown }> = {
  text: {
    field_type: FieldType.RichText,
    data: 'Send it',
    rich_text: '{"v":1,"text":"Send it","delta":[{"insert":"Send","attributes":{"bold":true}},{"insert":" it"}]}',
  },
  // The entries of a cell are in no particular order.
  number: { data: 12.5, field_type: FieldType.Number },
  whole: { data: 12, field_type: FieldType.Number },
  date: {
    field_type: FieldType.DateTime,
    data: '1798183800',
    end_timestamp: 1798270200,
    is_range: true,
    include_time: false,
    reminder_id: '',
  },
  cleared: { field_type: FieldType.SingleSelect, data: null },
  none: { field_type: FieldType.MultiSelect },
  tags: { field_type: FieldType.MultiSelect, data: 'low,high' },
  checked: { field_type: FieldType.Checkbox, data: 'Yes' },
  link: { field_type: FieldType.URL, data: 'https://example.com' },
  steps: {
    field_type: FieldType.Checklist,
    data: '{"options":[{"id":"a","name":"Pack","color":"Purple"}],"selected_option_ids":["a"]}',
  },
  related: { field_type: FieldType.Relation, data: ['row-1', 'row-2'] },
  summary: { field_type: FieldType.Summary, data: 'On time' },
  translation: { field_type: FieldType.Translate, data: 'À temps' },
  time: { field_type: FieldType.Time, data: '90' },
  files: { field_type: FieldType.Media, data: ['{"id":"f","name":"Plan.pdf"}'] },
  person: { field_type: FieldType.Person, data: '["42"]' },
};

describe('a cell in a question to the server', () => {
  it('is the stored one, with nothing added and in the same order', () => {
    const doc = rowDoc({ id: 'row', cells });
    const properties = propertiesOf(
      Object.fromEntries(Object.entries(cells).map(([id, { field_type: type }]) => [id, { type }]))
    );

    storeIntegers(rowIn(doc) as unknown as Y.Map<unknown>);
    const stored = rowIn(doc).get(YjsDatabaseKey.cells).toJSON() as Record<string, unknown>;

    // The text decides whether the server is asked again.
    expect(stringifyStored(storedRow('row', rowIn(doc), properties.entries()).cells)).toBe(
      stringifyStored(Object.fromEntries(Object.keys(cells).map((id) => [id, stored[id]])))
    );
  });

  it.each([
    ['€1.234', NumberFormat.EUR, '1234'],
    ['50%', NumberFormat.Percent, '0.5'],
    ['2500.00', NumberFormat.EUR, '2500.00'],
  ])('has the number that the app reads from %s', (data, format, expected) => {
    const doc = rowDoc({ id: 'row', cells: { amount: { field_type: FieldType.Number, data } } });
    const properties = propertiesOf({ amount: { type: FieldType.Number, option: { format } } });

    expect(storedRow('row', rowIn(doc), properties.entries()).cells.amount).toEqual({
      field_type: FieldType.Number,
      data: expected,
    });
  });

  it('has all tags that were chosen at the same time, also in the related rows of a rollup', () => {
    const doc = rowDoc({ id: 'row', cells: { tags: { field_type: FieldType.MultiSelect, data: 'low' } } });
    const row = rowIn(doc);
    const receive = chooseTagsElsewhere(doc, 'tags', 'low,mid');

    chooseTags(doc, 'tags', 'low,high');
    receive();
    const stored = cellsIn(doc).get('tags')!;
    const fields = propertiesOf({
      tags: { type: FieldType.MultiSelect },
      rollup: {
        type: FieldType.Rollup,
        option: { relation_field_id: 'tasks', target_field_id: 'tags', show_as: RollupDisplayMode.OriginalList },
      },
    });
    const collected = {
      value: 'Low, High, Mid',
      targetField: fields.get('tags'),
      filterCells: [{ rowId: 'row', row }],
    } as unknown as RollupCellValue;
    const tags = {
      tags: {
        field_type: FieldType.MultiSelect,
        data: 'low,high,mid',
        last_modified: stored.get(YjsDatabaseKey.last_modified),
      },
    };

    expect(stored.get(YjsDatabaseKey.data)).toBe('low,high');
    // The app keeps more about them in the cell, which is only for itself.
    expect(Object.keys(stored.toJSON()).length).toBeGreaterThan(Object.keys(tags.tags).length);
    expect(storedRow('row', row, pickFields(['tags'], fields)).cells).toEqual(tags);
    expect(rollupColorValue(fields.get('rollup'), collected)).toEqual({
      type: 'related',
      rows: [{ id: 'row', cells: tags }],
      text: 'Low, High, Mid',
    });
  });

  describe('that was written before its property got another type', () => {
    const { RichText, Number, DateTime, SingleSelect, MultiSelect, Checkbox, URL, Checklist, Relation, Media } =
      FieldType;
    const content = JSON.stringify({
      options: [
        { id: 'low', name: 'Low', color: 'Green' },
        { id: 'high', name: 'High', color: 'Pink' },
      ],
    });
    /** The cell as the server gets it, if the property has the type `type` now. */
    const sent = (cell: Record<string, unknown>, type: FieldType, option: Record<string, unknown> = { content }) =>
      stringifyStored(
        storedRow(
          'row',
          rowIn(rowDoc({ id: 'row', cells: { a: cell } })),
          propertiesOf({ a: { type, option } }).entries()
        ).cells.a
      );

    it.each<[FieldType, unknown, FieldType, unknown]>([
      [RichText, '1,234.50', Number, '1234.5'],
      [RichText, '5 kg', Number, ''],
      [RichText, 'High, Low', MultiSelect, 'high,low'],
      [RichText, 'Middle', SingleSelect, ''],
      [RichText, 'true', Checkbox, 'Yes'],
      [RichText, ' https://example.com ', URL, 'https://example.com'],
      [MultiSelect, 'high,low', SingleSelect, 'high,low'],
      [Number, '7', RichText, '7'],
      [Number, '7', Checkbox, ''],
      [Number, '7', DateTime, ''],
      [RichText, 'Pack', Relation, null],
      [RichText, 'Pack', Media, []],
    ])('has what the app shows now: from %s, %j, to %s', (from, data, to, shown) => {
      expect(JSON.parse(sent({ field_type: from, data }, to))).toEqual({ field_type: to, data: shown });
      // Cells of older versions have the type of the property, and the one of the data in another entry.
      expect(JSON.parse(sent({ field_type: to, source_field_type: from, data }, to))).toEqual({
        field_type: to,
        data: shown,
      });
    });

    it('is sent as it is for a checklist, whose items would be new ones every time', () => {
      const cell = { field_type: RichText, data: '[x] Pack' };

      expect(JSON.parse(sent(cell, Checklist))).toEqual(cell);
    });

    it('is the stored one if the property has its first type again', () => {
      expect(JSON.parse(sent({ field_type: Number, source_field_type: RichText, data: 'Low' }, RichText))).toEqual({
        field_type: RichText,
        data: 'Low',
      });
    });
  });
});

describe('a question to the server', () => {
  const property = (id: string, ty: FieldType, option: Record<string, unknown> = {}) => ({
    id,
    name: `The ${id}`,
    ty,
    type_option: { [ty]: option },
  });
  const databaseWith = (view: Record<string, unknown>): YDoc =>
    databaseDoc({
      view,
      fields: {
        done: property('done', FieldType.Checkbox),
        made: property('made', FieldType.CreatedTime),
        note: property('note', FieldType.RichText),
        sum: property('sum', FieldType.Formula, { expression: '1 < 2' }),
        hours: property('hours', FieldType.Rollup, { relation_field_id: 'tasks', target_field_id: 'hours-of-task' }),
        'with "quotes"': property('with "quotes"', FieldType.Number),
      },
    });

  it('tells the layout and what this version does not know, wherever a property is named there', () => {
    const doc = databaseWith({
      layout: 1,
      name: 'Tasks',
      filters: [{ field_id: 'note' }],
      a: { on: ['done'], deep: { made: 1 } },
      b: null,
      c: 'with "quotes"',
    });
    const fields = fieldsOf(doc)!;
    const ids = namedFieldIds(viewIn(doc), fields);

    expect(ids).toEqual(['done', 'made', 'with "quotes"']);
    expect(colorsQuestion(viewIn(doc), ids, fields)).toEqual({
      view: {
        layout: 1,
        a: { on: ['done'], deep: { made: 1 } },
        b: null,
        c: 'with "quotes"',
      },
      fields: ids.map((id) => ({
        id,
        ty: Number(fields.get(id).get(YjsDatabaseKey.type)),
        type_option: { [Number(fields.get(id).get(YjsDatabaseKey.type))]: {} },
      })),
    });
  });

  it('tells what formulas return, and what rollups collect as far as that is known', () => {
    const doc = databaseWith({ later: ['sum', 'hours'] });
    const fields = fieldsOf(doc)!;
    const ask = () => colorsQuestion(viewIn(doc), namedFieldIds(viewIn(doc), fields), fields);
    const collect = (target: ReturnType<typeof property>) =>
      rememberRollupTarget(fields.get('hours'), fieldsOf(databaseDoc({ fields: { target } }))!.get('target'));

    expect(ask().formula_types).toEqual({ sum: FieldType.Checkbox });
    expect(ask()).not.toHaveProperty('rollup_targets');
    collect(property('target', FieldType.Number, { format: 1 }));
    expect(ask().rollup_targets).toEqual({
      hours: { id: 'hours-of-task', ty: FieldType.Number, type_option: { [FieldType.Number]: { format: 1 } } },
    });
    // One that is computed itself is described by the type of its values.
    collect(property('target', FieldType.Formula, { expression: '1 + 1', format: 2 }));
    expect(ask().rollup_targets).toEqual({
      hours: { id: 'hours-of-task', ty: FieldType.Number, type_option: { [FieldType.Number]: { format: 2 } } },
    });
    collect(property('target', FieldType.Rollup, {}));
    expect(ask().rollup_targets).toEqual({
      hours: { id: 'hours-of-task', ty: FieldType.Number, type_option: {} },
    });
  });

  it('tells nothing about values whose type only related databases can tell, until it is known', () => {
    const doc = databaseDoc({
      view: { later: ['first', 'hours'] },
      fields: {
        tasks: property('tasks', FieldType.Relation, { database_id: 'tasks' }),
        first: property('first', FieldType.Formula, { expression: 'prop("tasks").first().prop("hours")' }),
        hours: property('hours', FieldType.Rollup, { relation_field_id: 'tasks', target_field_id: 'first-of-task' }),
      },
    });
    const fields = fieldsOf(doc)!;
    const ask = (known?: Map<string, FieldType>) => colorsQuestion(viewIn(doc), ['first', 'hours'], fields, known);

    // The related pages have a formula of the same kind.
    rememberRollupTarget(fields.get('hours'), fields.get('first'));
    expect(ask()).not.toHaveProperty('formula_types');
    expect(ask()).not.toHaveProperty('rollup_targets');
    const told = ask(
      new Map([
        ['first', FieldType.Checkbox],
        ['hours', FieldType.DateTime],
      ])
    );

    expect(told.formula_types).toEqual({ first: FieldType.Checkbox });
    expect(told.rollup_targets).toEqual({ hours: { id: 'first-of-task', ty: FieldType.DateTime, type_option: {} } });
  });

  it('about the settings has all properties, but only the settings of rollups', () => {
    const doc = databaseWith({ later: ['done'] });
    const question = settingsQuestion(viewIn(doc), fieldsOf(doc)!);

    expect(question.fields.map(({ id, type_option }) => [id, Object.keys(type_option).length])).toEqual([
      ['done', 0],
      ['made', 0],
      ['note', 0],
      ['sum', 0],
      ['hours', 1],
      ['with "quotes"', 0],
    ]);
    expect(question.formula_types).toEqual({ sum: FieldType.Checkbox });
  });

  it('about rows has only what these properties show of them', () => {
    const doc = databaseWith({ later: ['done', 'made', 'sum'] });
    const fields = fieldsOf(doc)!;
    const ids = namedFieldIds(viewIn(doc), fields);
    const view = colorsQuestion(viewIn(doc), ids, fields);
    const shownFields = pickFields(ids, fields);
    const row = (id: string) =>
      rowIn(
        rowDoc({
          id,
          cells: { done: { field_type: 5, data: 'Yes' }, note: { field_type: 0, data: 'a' } },
          created_at: '1797492600',
          last_modified: '1798183800',
        })
      );
    const sum: ComputedColorValue = { type: 'checkbox', checked: true };
    const questions = [
      rowQuestion(
        'a',
        row('a'),
        shownFields,
        new Map([
          ['sum', sum],
          ['gone', sum],
        ])
      ),
      rowQuestion('b', row('b'), shownFields, new Map()),
    ];
    const shown = { cells: { done: { field_type: 5, data: 'Yes' } }, created_at: '1797492600' };

    expect(rowColorsRequest(view, questions, { now: 1, timezone: 'UTC' })).toEqual({
      ...view,
      now: 1,
      timezone: 'UTC',
      rows: [
        { id: 'a', ...shown },
        { id: 'b', ...shown },
      ],
      computed: { a: { sum } },
    });
  });

  it('can be written as JSON when the document has integers', () => {
    const doc = databaseWith({ later: { size: 1798183800 } });

    storeIntegers(viewIn(doc) as unknown as Y.Map<unknown>);
    expect(stringifyStored(settingsQuestion(viewIn(doc), fieldsOf(doc)!))).toContain('"later":{"size":"1798183800"}');
  });
});
