import { CalculationType, FieldType } from '@/application/database-yjs/database.type';
import { YDatabaseRow, YjsDatabaseKey as K } from '@/application/types';

import { ReadFieldValueContext } from '../cell-values';
import { compileFormula } from '../compile';
import { evaluateFormulaCell, evaluateFormulaExpression } from '../evaluate';
import { readFormulaSchema, toDisplayExpression, toStorageExpression } from '../schema';
import { formulaScope, relationPath, typeToString } from '../values';

import { createFields, createRow, selectOptions } from './fixture';

const doneHours = 'prop("Tasks").filter(current.prop("Done")).map(current.prop("Hours")).sum()';
const totalHours = 'prop("Tasks").map(current.prop("Hours")).sum()';
const minutes = 'prop("Subtasks").map(current.prop("Minutes")).sum()';
const relation = (database_id: string) => ({ type: FieldType.Relation, typeOption: { database_id } });
const formula = (expression: string) => ({ type: FieldType.Formula, typeOption: { expression } });
const links = (...ids: string[]) => ({ type: FieldType.Relation, data: { yArray: ids } });

function fixture() {
  const projects = createFields([
    { id: 'tasks', name: 'Tasks', ...relation('tasks-db') },
    { id: 'local', name: 'Done', type: FieldType.Checkbox },
    { id: 'probe', name: 'Completed hours', ...formula(doneHours) },
    { id: 'loop', name: 'Loop', ...formula('prop("Tasks").first().prop("Back")') },
  ]);
  const tasks = createFields([
    { id: 'title', name: 'Name', type: FieldType.RichText },
    { id: 'done', name: 'Done', type: FieldType.Checkbox },
    { id: 'hours', name: 'Hours', type: FieldType.Number },
    {
      id: 'priority',
      name: 'Priority',
      type: FieldType.SingleSelect,
      typeOption: {
        content: selectOptions([
          ['h', 'High'],
          ['l', 'Low'],
        ]),
      },
    },
    // Field ids need only be unique within a single database.
    { id: 'probe', name: 'Cost', ...formula('prop("Hours") * 10') },
    { id: 'subtasks', name: 'Subtasks', ...relation('subtasks-db') },
    { id: 'minutes', name: 'Subtask minutes', ...formula(minutes) },
    {
      id: 'rolled',
      name: 'Total minutes',
      type: FieldType.Rollup,
      typeOption: { relation_field_id: 'subtasks', target_field_id: 'minutes', calculation_type: CalculationType.Sum },
    },
    { id: 'projects', name: 'Projects', ...relation('projects-db') },
    { id: 'back', name: 'Back', ...formula('prop("Projects").first().prop("Loop")') },
  ]);
  const subtasks = createFields([{ id: 'minutes', name: 'Minutes', type: FieldType.Number }]);
  const schema = readFormulaSchema(projects);
  const schemas = new Map([
    ['projects-db', schema],
    ['tasks-db', readFormulaSchema(tasks)],
    ['subtasks-db', readFormulaSchema(subtasks)],
  ]);
  const row = createRow('website', {
    tasks: links('design', 'build', 'qa'),
    local: { type: FieldType.Checkbox, data: 'No' },
  }).row;
  const rows = new Map<string, YDatabaseRow | null>([['website', row]]);
  const titles = new Map<string, string>();

  function task(id: string, name: string, hours: number, done: boolean, priority: string, ...children: string[]) {
    titles.set(id, name);
    rows.set(
      id,
      createRow(id, {
        title: { type: FieldType.RichText, data: name },
        hours: { type: FieldType.Number, data: String(hours) },
        done: { type: FieldType.Checkbox, data: done ? 'Yes' : 'No' },
        priority: { type: FieldType.SingleSelect, data: priority },
        subtasks: links(...children),
        projects: links('website'),
      }).row
    );
  }

  task('design', 'Design homepage', 8, true, 'h', 'wireframe', 'mockup');
  task('build', 'Build frontend', 20, true, 'l');
  task('qa', 'QA testing', 6, false, 'h');
  rows.set('wireframe', createRow('wireframe', { minutes: { type: FieldType.Number, data: '30' } }).row);
  rows.set('mockup', createRow('mockup', { minutes: { type: FieldType.Number, data: '45' } }).row);
  const context: ReadFieldValueContext = {
    getRelatedRow: (_db, id) => rows.get(id),
    getRelatedRowTitle: (_field, id) => titles.get(id),
    getRelatedSchema: (id) => schemas.get(id),
  };
  const options = { schema, field: projects.get('probe'), fieldId: 'probe', row, rowId: 'website', ...context };
  const run = (expression: string, overrides?: ReadFieldValueContext) =>
    evaluateFormulaExpression({ ...options, ...overrides, expression });
  const compile = (expression: string) => compileFormula(expression, schema, undefined, undefined, context);

  return { options, schema, tasks, rows, schemas, run, compile };
}

describe('formulas on related rows', () => {
  it.each([
    ['prop("Tasks").length()', '3'],
    ['prop("Tasks").filter(current.prop("Done")).length()', '2'],
    [totalHours, '34'],
    [doneHours, '28'],
    ['prop("Tasks").filter(current.prop("Priority") == "High" and not current.prop("Done")).length()', '1'],
    ['round(prop("Tasks").filter(current.prop("Done")).length() / prop("Tasks").length() * 100)', '67'],
    ['prop("Tasks").first().prop("Hours")', '8'],
    ['prop("Tasks").find(current.prop("Hours") > 10).prop("Name")', 'Build frontend'],
    ['prop("Tasks").find(current.prop("Hours") > 20).prop("Name")', ''],
    ['prop("Tasks").map(current.id()).join(",")', 'design,build,qa'],
    ['prop("Tasks").map(current.prop("Cost")).sum()', '340'],
    [`prop("Tasks").map(current.${minutes}).sum()`, '75'],
    ['prop("Tasks").map(current.prop("Subtask minutes")).sum()', '75'],
    ['prop("Tasks").join(" / ")', 'Design homepage / Build frontend / QA testing'],
    ['prop("Tasks").filter(current == "QA testing").length()', '1'],
    ['prop("Tasks").filter(contains(current, "home")).length()', '1'],
  ])('evaluates %s', (expression, expected) => {
    const result = fixture().run(expression);

    expect(result.error).toBeUndefined();
    expect(result.pending).toBeUndefined();
    expect(result.text).toBe(expected);
  });

  it('uses the row identity when two pages have the same title', () => {
    const { run } = fixture();
    const same = { getRelatedRowTitle: () => 'Task' };

    expect(run('prop("Tasks").unique().length()', same).rawNumeric).toBe(3);
    expect(run('prop("Tasks").includes("Task")', same).rawBoolean).toBe(true);
  });

  it('reads the task checkbox and tracks edits across saved evaluations', () => {
    const { options, rows, run } = fixture();
    const progress = () =>
      run('if(prop("Tasks").empty(), 0, prop("Tasks").filter(current.prop("Done")).length() / prop("Tasks").length())');

    expect(evaluateFormulaCell(options).rawNumeric).toBe(28);
    expect(progress().rawNumeric).toBeCloseTo(2 / 3);
    rows.get('qa')!.get(K.cells).get('done').set(K.data, 'Yes');
    expect(evaluateFormulaCell(options).rawNumeric).toBe(34);
    expect(progress().rawNumeric).toBe(1);
    rows.set('qa', null);
    expect(evaluateFormulaCell(options).rawNumeric).toBe(28);
    rows.set('design', null);
    rows.set('build', null);
    expect(progress().rawNumeric).toBe(0);
  });

  it('keeps unloaded rows pending without disclosing inaccessible rows', () => {
    const { rows, run } = fixture();

    rows.delete('qa');
    expect(run(totalHours)).toMatchObject({ pending: true, text: '' });
    expect(run(totalHours).rawNumeric).toBeUndefined();
    const byTitle = 'prop("Tasks").filter(current == "QA testing").map(current.prop("Hours")).sum()';

    expect(run(byTitle, { getRelatedRowTitle: () => undefined }).pending).toBe(true);
    expect(run('prop("Tasks").length()').rawNumeric).toBe(3);
    expect(run(`if(false, ${totalHours}, 7)`).rawNumeric).toBe(7);
    rows.set('qa', null);
    expect(run(totalHours).rawNumeric).toBe(28);
    expect(run('prop("Tasks").length()').rawNumeric).toBe(2);
    expect(run('prop("Tasks").join(",")').text).toBe('Design homepage,Build frontend');
    rows.set('design', null);
    rows.set('build', null);
    expect(run(totalHours).rawNumeric).toBe(0);
  });

  it('uses the related row’s rollup even when the owner has a rollup with the same id', () => {
    const { run } = fixture();
    const expression = 'prop("Tasks").first().prop("Total minutes")';
    const local = { getRollupValue: () => ({ value: '999', rawNumeric: 999 }) };

    expect(run(expression, local).pending).toBe(true);
    const result = run(expression, {
      ...local,
      getRelatedRollupValue: (databaseId, rowId, fieldId) => {
        if (databaseId === 'tasks-db' && rowId === 'design' && fieldId === 'rolled')
          return { value: '75', rawNumeric: 75 };
        return undefined;
      },
    });

    expect(result.rawNumeric).toBe(75);
  });

  it('infers related property types and rejects invalid access at its source location', () => {
    const { compile } = fixture();
    const type = (expression: string) => typeToString(compile(expression).resultType);

    expect(type('prop("Tasks")')).toBe('list<page>');
    expect(type('prop("Tasks").first()')).toBe('page');
    expect(type('prop("Tasks").map(current.prop("Hours"))')).toBe('list<number>');
    expect(type('prop("Tasks").map(current.prop("Done"))')).toBe('list<boolean>');
    expect(type('prop("Tasks").map(current.prop("Priority"))')).toBe('list<text>');
    expect(type('prop("Tasks").map(current.prop("Subtasks"))')).toBe('list<list<page>>');
    expect(compile('prop("Tasks").map(current.prop("Nope"))').error?.displayMessage).toBe(
      'Unknown property "Nope" on the related page [1,32]'
    );
    expect(compile('prop("Tasks").prop("Hours")').error?.message).toContain('use map(current.prop("Hours")) or first()');
    expect(compile('prop("Tasks").first().prop(123)').error?.message).toContain('in quotes');
    expect(compile('prop("Tasks").filter(current.prop("Hours"))').error?.message).toContain('boolean');
  });

  it('keeps the related property and both source positions through a local formula reference', () => {
    const { tasks, compile } = fixture();

    tasks.delete('hours');
    const cause = compile(doneHours).error?.issue;
    const error = compile('prop("Completed hours")').error;

    expect(cause).toMatchObject({
      key: 'grid.formula.related.unknownProperty',
      args: { ref: 'Hours' },
      position: { line: 1, column: doneHours.indexOf('"Hours"') + 1 },
    });
    expect(error?.issue).toMatchObject({
      key: 'grid.formula.dependency.invalidFormula',
      args: { name: 'Completed hours' },
      position: { line: 1, column: 1 },
      cause,
    });
  });

  it('invalidates cached types when a schema loads, changes or disappears', () => {
    const { tasks, schemas, compile, run } = fixture();
    const expression = 'prop("Tasks").first().prop("Hours")';
    const snapshot = schemas.get('tasks-db')!;

    schemas.delete('tasks-db');
    expect(compile(expression).resultType).toBe('any');
    expect(run(expression).pending).toBe(true);
    schemas.set('tasks-db', snapshot);
    expect(compile(expression).resultType).toBe('number');
    tasks.get('hours').set(K.type, FieldType.RichText);
    expect(compile(expression).resultType).toBe('text');
    tasks.delete('hours');
    expect(compile(expression).error?.message).toContain('Unknown property');
    schemas.delete('tasks-db');
    expect(compile(expression).resultType).toBe('any');
  });

  it('tracks both targets when pages from different databases are combined', () => {
    const schema = readFormulaSchema(
      createFields([
        { id: 'tasks', name: 'Tasks', ...relation('tasks-db') },
        { id: 'issues', name: 'Issues', ...relation('issues-db') },
      ])
    );
    const result = compileFormula('concat(prop("Tasks"), prop("Issues")).map(current.prop("Hours"))', schema);

    expect(result.relatedAccesses).toEqual(
      new Map([
        ['tasks-db', new Set(['Hours'])],
        ['issues-db', new Set(['Hours'])],
      ])
    );
  });

  it('keeps direct and referenced formula reads scoped to the relation path that reaches them', () => {
    const { compile } = fixture();
    const tasks = relationPath('', 'tasks');
    const children = relationPath(tasks, 'subtasks');

    expect(compile(`prop("Tasks").map(current.${minutes}).sum()`).relatedPaths).toEqual(
      new Map([
        [tasks, new Set(['Subtasks'])],
        [children, new Set(['Minutes'])],
      ])
    );
    expect(compile('prop("Tasks").first().prop("Subtask minutes")').relatedPaths).toEqual(
      new Map([
        [tasks, new Set(['Subtask minutes'])],
        [relationPath(formulaScope('tasks-db', 'minutes'), 'subtasks'), new Set(['Minutes'])],
      ])
    );
  });

  it('shares the paths of a linked formula across a branching dependency graph', () => {
    const depth = 12;
    const entries = Array.from({ length: depth }, (_, i) => ({
      id: `f${i}`,
      name: `f${i}`,
      ...formula(i ? `concat(prop("Left"), prop("Right")).map(current.prop("f${i - 1}")).sum()` : '1'),
    }));
    const schema = readFormulaSchema(
      createFields([
        { id: 'left', name: 'Left', ...relation('tasks-db') },
        { id: 'right', name: 'Right', ...relation('tasks-db') },
        ...entries,
      ])
    );
    const result = compileFormula(`prop("Left").first().prop("f${depth - 1}")`, schema, undefined, undefined, {
      getRelatedSchema: () => schema,
    });

    expect(result.error).toBeUndefined();
    expect(result.relatedPaths?.size).toBe(1 + 2 * (depth - 1));
  });

  it('tracks related databases through local and remote formula fields', () => {
    const { compile } = fixture();

    expect(compile('prop("Completed hours")').relatedAccesses).toEqual(
      new Map([['tasks-db', new Set(['Done', 'Hours'])]])
    );
    expect(compile('prop("Tasks").first().prop("Subtask minutes")').relatedAccesses).toEqual(
      new Map([
        ['tasks-db', new Set(['Subtask minutes'])],
        ['subtasks-db', new Set(['Minutes'])],
      ])
    );
  });

  it('detects cycles across related rows without rejecting a finite path through the same fields', () => {
    const { rows, run } = fixture();

    const cycle = run('prop("Loop")');

    expect(cycle.error).toContain('would reference itself');
    expect(cycle.issue).toMatchObject({
      key: 'grid.formula.dependency.propertyError',
      args: { name: 'Loop' },
      cause: {
        key: 'grid.formula.related.propertyError',
        cause: { cause: { key: 'grid.formula.related.circular' } },
      },
    });
    rows.set('website', createRow('website', { tasks: links() }).row);
    expect(run('prop("Loop")').error).toBeUndefined();
  });

  it('stores only local references by id, preserving Desktop expressions', () => {
    const { schema } = fixture();
    const source = 'prop("Tasks").filter(current.prop("Done")).length() + if(prop("Done"), 1, 0)';
    const storage = toStorageExpression(source, schema);

    expect(storage).toBe('prop("tasks").filter(current.prop("Done")).length() + if(prop("local"), 1, 0)');
    expect(toDisplayExpression(storage, schema)).toBe(source);
  });
});
