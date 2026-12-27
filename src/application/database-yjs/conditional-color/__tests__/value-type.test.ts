import * as Y from 'yjs';

import { CONNECTION_LOST, databaseDoc, NOT_FOUND } from '@/application/database-yjs/__tests__/database-documents';
import { formula, NAME, relation, rollup } from '@/application/database-yjs/__tests__/open-views';
import { FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import { YDoc, YjsDatabaseKey } from '@/application/types';

import { loadValueType, RelatedValueTypes } from '../value-type';
import { fieldsOf } from '../view-parts';

const property = (id: string, ty: FieldType) => ({ id, name: id, ty, type_option: {} });
const listed = { show_as: RollupDisplayMode.OriginalList };

const databases: Record<string, { id: string }[]> = {
  projects: [
    relation('tasks'),
    property('hours', FieldType.Number),
    formula('sum', 'prop("hours") + 1'),
    formula('hours of a task', 'prop("tasks").first().prop("hours")'),
    formula('end of a step', 'prop("tasks").first().prop("steps").first().prop("end")'),
    formula('wrong', 'prop("tasks").first().prop("nothing")'),
    // It looks like a number without the related properties.
    formula('wrong as well', 'if(prop("hours") > 1, prop("tasks").first().prop("name"), 3)'),
    // So does this.
    formula('two names', 'prop("tasks").first().prop("name") + prop("tasks").last().prop("name")'),
    rollup('all hours', 'tasks', 'hours', listed),
    rollup('all steps', 'tasks', 'done steps', listed),
  ],
  tasks: [
    NAME,
    relation('steps'),
    property('hours', FieldType.Number),
    formula('done steps', 'prop("steps").first().prop("done")'),
  ],
  steps: [NAME, property('done', FieldType.Checkbox), property('end', FieldType.DateTime)],
};

const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

describe('the type of what a computed property gives', () => {
  let docs: Record<string, YDoc>;
  let failures: Record<string, unknown>;
  let loadView: jest.Mock<Promise<YDoc | null>, [string]>;

  const loaders = () => ({ loadView, getViewIdFromDatabaseId: async (view: string) => view });
  const load = async (id: string) => {
    const fields = fieldsOf(docs.projects)!;

    return (await loadValueType(fields.get(id), fields, loaders())).type;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    docs = Object.fromEntries(
      Object.entries(databases).map(([id, fields]) => [
        id,
        databaseDoc({ id, fields: Object.fromEntries(fields.map((field) => [field.id, field])) }),
      ])
    );
    failures = {};
    loadView = jest.fn(async (id) => {
      if (failures[id]) throw failures[id];
      return docs[id];
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    ['hours of a task', FieldType.Number, ['tasks']],
    ['end of a step', FieldType.DateTime, ['tasks', 'steps']],
    ['all steps', FieldType.Checkbox, ['tasks', 'steps']],
    ['wrong', FieldType.RichText, ['tasks']],
    ['wrong as well', FieldType.RichText, ['tasks']],
    ['two names', FieldType.RichText, ['tasks']],
  ])('takes the related databases: %s', async (id, type, loaded) => {
    await expect(load(id)).resolves.toBe(type);
    expect(new Set(loadView.mock.calls.map(([view]) => view))).toEqual(new Set(loaded));
  });

  it.each([
    ['sum', []],
    ['all hours', ['tasks']],
  ])('is not looked for if the properties tell it: %s', async (id, loaded) => {
    await expect(load(id)).resolves.toBeUndefined();
    expect(loadView.mock.calls.map(([view]) => view)).toEqual(loaded);
  });

  it.each([
    ['steps', ['end of a step', 'all steps'], ['hours of a task', 'two names']],
    ['tasks', ['hours of a task', 'end of a step', 'wrong', 'wrong as well', 'two names', 'all steps'], []],
  ])('is not guessed without a related database: %s', async (missing, unknown, known) => {
    failures[missing] = NOT_FOUND.error;
    for (const id of unknown) await expect(load(id)).resolves.toBeUndefined();
    for (const id of known) await expect(load(id)).resolves.toBeDefined();
  });

  describe('once it is loaded', () => {
    let types: RelatedValueTypes;
    let onChange: jest.Mock;
    const change = (id: string, key: YjsDatabaseKey, value: unknown, database = 'projects') =>
      (fieldsOf(docs[database])!.get(id) as unknown as Y.Map<unknown>).set(key, value);
    const setExpression = (id: string, expression: string) => {
      const options = fieldsOf(docs.projects)!.get(id).get(YjsDatabaseKey.type_option) as unknown as Y.Map<
        Y.Map<unknown>
      >;

      options.get(String(FieldType.Formula))!.set('expression', expression);
    };

    beforeEach(() => {
      onChange = jest.fn();
      types = new RelatedValueTypes(docs.projects, onChange);
    });

    afterEach(() => types.stop());

    it('is there for the rollups and formulas that need it', async () => {
      await types.load(['hours', 'sum', 'all hours', 'hours of a task', 'all steps', 'nothing'], loaders());
      expect([...types.known]).toEqual([
        ['hours of a task', FieldType.Number],
        ['all steps', FieldType.Checkbox],
      ]);
      expect([...types.unreadable]).toEqual([]);
      expect(onChange).toHaveBeenCalledTimes(2);
      await types.load(['hours of a task', 'all steps'], loaders());
      expect(onChange).toHaveBeenCalledTimes(2);
    });

    it('follows the expression and the related properties', async () => {
      await types.load(['hours of a task'], loaders());
      setExpression('hours of a task', 'prop("tasks").first().prop("name")');
      await types.load(['hours of a task'], loaders());
      expect(types.known.get('hours of a task')).toBe(FieldType.RichText);
      change('name', YjsDatabaseKey.type, FieldType.Checkbox, 'tasks');
      await types.load(['hours of a task'], loaders());
      expect(types.known.get('hours of a task')).toBe(FieldType.Checkbox);
      setExpression('hours of a task', '1 + 1');
      await types.load(['hours of a task'], loaders());
      expect(types.known.size).toBe(0);
      expect(onChange).toHaveBeenCalledTimes(4);
    });

    it('is that of the last load, even if an earlier one ends later', async () => {
      const slow = { ...loaders(), loadView: async (id: string) => pass(0).then(() => docs[id]) };
      const first = types.load(['hours of a task'], slow);

      setExpression('hours of a task', 'prop("tasks").first().prop("name")');
      await types.load(['hours of a task'], loaders());
      await first;
      expect(types.known.get('hours of a task')).toBe(FieldType.RichText);
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('comes as soon as a database can be reached again', async () => {
      failures.steps = CONNECTION_LOST;
      await types.load(['end of a step', 'hours of a task'], loaders());
      expect([...types.known.keys()]).toEqual(['hours of a task']);
      // Nobody has said that it is gone.
      expect(types.unreadable.size).toBe(0);
      delete failures.steps;
      await pass(60_000);
      expect(types.known.get('end of a step')).toBe(FieldType.DateTime);
    });

    it('is not to be had while a database is gone, but comes when it is back', async () => {
      failures.tasks = NOT_FOUND.error;
      await types.load(['all steps', 'hours of a task'], loaders());
      expect(types.known.size).toBe(0);
      expect(types.unreadable.has('hours of a task')).toBe(true);
      delete failures.tasks;
      await pass(60_000);
      expect(types.known.get('hours of a task')).toBe(FieldType.Number);
      expect(types.unreadable.size).toBe(0);
    });

    it('is not waited for after the end', async () => {
      failures.tasks = CONNECTION_LOST;
      await types.load(['hours of a task'], loaders());
      types.stop();
      const requests = loadView.mock.calls.length;

      delete failures.tasks;
      await pass(60_000);
      expect(loadView).toHaveBeenCalledTimes(requests);
      expect(onChange).not.toHaveBeenCalled();
    });
  });
});
