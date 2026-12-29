import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createInstance, type i18n } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import * as Y from 'yjs';

import ja from '@/@types/translations/ja-JP.json';
import zh from '@/@types/translations/zh-CN.json';
import {
  flushFormulaEditor,
  formulaInput,
  formulaSource,
  setFormulaSource,
} from '@/application/database-yjs/__tests__/formula-editor-input';
import { FieldType } from '@/application/database-yjs/database.type';
import { createRow } from '@/application/database-yjs/fields/formula/__tests__/fixture';
import { getRowKey } from '@/application/database-yjs/row_meta';
import { YDatabase, YDoc, YjsDatabaseKey as K, YjsEditorKey as E } from '@/application/types';

import { FormulaEditorPanel } from '../FormulaEditorPanel';

import { clickDone, doneDisabled, formulaEditorFixture, preview, tokenRefs } from './formula-editor-fixture';

const completedHours = 'prop("tasks").filter(current.prop("Done")).map(current.prop("Hours")).sum()';

function website(linked = true) {
  const tasks = formulaEditorFixture([
    { id: 'name', name: 'Name', type: FieldType.RichText },
    { id: 'checked', name: 'Done', type: FieldType.Checkbox },
    { id: 'duration', name: 'Hours', type: FieldType.Number },
    { id: 'sub', name: 'Subtasks', type: FieldType.Relation, typeOption: { database_id: 'subtasks-db' } },
  ]);
  const taskDoc = tasks.context.databaseDoc;
  const database = taskDoc.getMap(E.data_section).get(E.database) as YDatabase;
  const task = (id: string, name: string, done: boolean, hours: number) =>
    createRow(id, {
      name: { type: FieldType.RichText, data: name },
      checked: { type: FieldType.Checkbox, data: done ? 'Yes' : 'No' },
      duration: { type: FieldType.Number, data: String(hours) },
    });
  const rows = [
    task('design', 'Design homepage', true, 8),
    task('build', 'Build frontend', true, 20),
    task('qa', 'QA testing', false, 6),
  ];
  const rowIds = rows.map(({ row }) => row.get(K.id));
  const docs = new Map(rows.map(({ doc }, i) => [getRowKey(taskDoc.guid, rowIds[i]), doc]));

  database.set(K.id, taskDoc.guid);
  tasks.fields.get('name').set(K.is_primary, true);
  database
    .get(K.views)
    .get('view')
    .set(K.row_orders, Y.Array.from(rowIds.map((id) => ({ id, height: 44 }))));
  const projects = formulaEditorFixture(
    [
      { id: 'tasks', name: 'Tasks', type: FieldType.Relation, typeOption: { database_id: taskDoc.guid } },
      { id: 'local-done', name: 'Done', type: FieldType.Checkbox },
      { id: 'local-hours', name: 'Hours', type: FieldType.RichText },
      { id: 'formula', name: 'Completed hours', type: FieldType.Formula, typeOption: { expression: completedHours } },
    ],
    {
      tasks: { type: FieldType.Relation, data: { yArray: linked ? rowIds : [] } },
      'local-done': { type: FieldType.Checkbox, data: 'No' },
    }
  );

  projects.context.getViewIdFromDatabaseId = async (id) => (id === taskDoc.guid ? 'tasks-view' : null);
  projects.context.loadView = async () => taskDoc;
  projects.context.createRow = async (key) => docs.get(key)!;

  const open = (language?: i18n) => {
    const editor = (
      <FormulaEditorPanel fieldId={'formula'} rowId={'row'} onClose={jest.fn()} onAutocompleteOpenChange={jest.fn()} />
    );

    return render(language ? <I18nextProvider i18n={language}>{editor}</I18nextProvider> : editor, {
      wrapper: projects.wrapper,
    });
  };

  return { open, projects, tasks, qa: rows[2].row };
}

const editorType = () => screen.getByTestId('formula-editor-type').textContent;

describe('formulas that read related rows in the editor', () => {
  it('translates related row help and cached errors without changing the property or position', async () => {
    const language = createInstance();

    await language.init({
      lng: 'zh-CN',
      fallbackLng: false,
      resources: { 'zh-CN': { translation: zh }, 'ja-JP': { translation: ja } },
    });
    website().open(language);
    await waitFor(() => expect(preview()).toBe('28'));
    await setFormulaSource('prop("Tasks").filter(current.pro');
    const help = screen.getByTestId('formula-docs').textContent;

    expect(help).toContain(zh.grid.formula.help.prop);
    expect(help).toContain(zh.grid.formula.help.totalHours);
    await setFormulaSource('prop("Tasks").map(current.prop("A&B"))');
    const message = () => screen.getByTestId('formula-editor-error').textContent;

    await waitFor(() => expect(message()).toContain('找不到属性“A&B” [1,32]'));
    await act(async () => {
      await language.changeLanguage('ja-JP');
    });
    expect(message()).toContain('「A&B」が見つかりません [1,32]');
  });

  it('allows replacing a formula while the related schema is unavailable', async () => {
    const { open, projects } = website();

    projects.context.getViewIdFromDatabaseId = async () => null;
    open();
    await flushFormulaEditor();
    expect(doneDisabled()).toBe(true);
    expect(preview()).toBe('');
    await setFormulaSource('3 * 4');
    expect(preview()).toBe('12');
    expect(doneDisabled()).toBe(false);
    clickDone();
    expect(projects.saved('formula')).toBe('3 * 4');
  });

  it('suggests the page method after a dot without suggesting local properties', async () => {
    const { open } = website();

    open();
    await flushFormulaEditor();
    await setFormulaSource('prop("Tasks").filter(current.Do');
    expect(screen.queryByTestId('formula-suggestion-Done')).toBeNull();
    await setFormulaSource('prop("Tasks").filter(current.pro');
    expect(screen.getByTestId('formula-docs').textContent).toContain('page.prop(name)');
    fireEvent.click(screen.getByTestId('formula-suggestion-prop()'));
    await flushFormulaEditor();
    expect(formulaSource()).toBe('prop("Tasks").filter(current.prop()');
    expect(tokenRefs()).toEqual(['Tasks']);
  });

  it('waits for every linked row before showing an aggregate', async () => {
    const { open, projects, tasks } = website();
    const load = projects.context.createRow!;
    const key = getRowKey(tasks.context.databaseDoc.guid, 'build');
    const build = await load(key);
    const shell = new Y.Doc() as YDoc;

    projects.context.createRow = async (id) => (id === key ? shell : load(id));
    open();
    await waitFor(() => expect(editorType()).toContain('number'));
    expect(preview()).toBe('Loading…');
    act(() => Y.applyUpdate(shell, Y.encodeStateAsUpdate(build)));
    await waitFor(() => expect(preview()).toBe('28'));
  });

  it('validates and saves against the linked schema while the preview is still fetching rows', async () => {
    const { open, projects, tasks } = website();
    const load = projects.context.createRow!;
    const key = getRowKey(tasks.context.databaseDoc.guid, 'build');
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });

    projects.context.createRow = async (id) => {
      if (id === key) await pending;

      return load(id);
    };

    open();
    await waitFor(() => expect(editorType()).toContain('number'));
    expect(doneDisabled()).toBe(false);
    expect(preview()).toBe('Loading…');

    await setFormulaSource('prop("Tasks").map(current.prop("Missing"))');
    await waitFor(() =>
      expect(screen.getByTestId('formula-editor-error').textContent).toContain('Unknown property "Missing"')
    );
    expect(doneDisabled()).toBe(true);
    await setFormulaSource('prop("Tasks").map(current.prop("Hours")).sum()');
    await waitFor(() => expect(doneDisabled()).toBe(false));
    expect(preview()).toBe('Loading…');
    clickDone();
    expect(projects.saved('formula')).toBe('prop("tasks").map(current.prop("Hours")).sum()');
    finish();
    await waitFor(() => expect(preview()).toBe('34'));
  });

  it('keeps the loaded rows and schema when editing only the calculation', async () => {
    const { open, projects } = website();
    const loadView = jest.spyOn(projects.context, 'loadView');
    const createRow = jest.spyOn(projects.context, 'createRow');

    open();
    await waitFor(() => expect(preview()).toBe('28'));
    loadView.mockClear();
    createRow.mockClear();
    const source = formulaSource();

    await setFormulaSource(source + ' +');
    expect(doneDisabled()).toBe(true);
    await setFormulaSource(source + ' + 1');
    expect(preview()).toBe('29');
    expect(doneDisabled()).toBe(false);
    await setFormulaSource(source + ' + 12');
    expect(preview()).toBe('40');
    expect(loadView).not.toHaveBeenCalled();
    expect(createRow).not.toHaveBeenCalled();
  });

  it('loads a new nested schema even when the same top-level properties are referenced', async () => {
    const { open, projects, tasks } = website(false);
    const subtasks = formulaEditorFixture([{ id: 'minutes', name: 'Minutes', type: FieldType.Number }]);
    const subDoc = subtasks.context.databaseDoc;
    const database = subDoc.getMap(E.data_section).get(E.database) as YDatabase;

    database.set(K.id, 'subtasks-db');
    projects.context.getViewIdFromDatabaseId = async (id) => id;
    projects.context.loadView = async (id) => (id === 'subtasks-db' ? subDoc : tasks.context.databaseDoc);
    open();
    await flushFormulaEditor();
    await setFormulaSource('prop("Tasks").map(current.prop("Subtasks").length())');
    await waitFor(() => expect(editorType()).toContain('list<number>'));
    await setFormulaSource('prop("Tasks").map(current.prop("Subtasks").map(current.prop("Minutes")))');
    await waitFor(() => expect(editorType()).toContain('list<list<number>>'));
    expect(doneDisabled()).toBe(false);
  });

  it('previews a Desktop expression and keeps related names on save and reopen', async () => {
    const { open, projects, qa } = website();
    const editor = open();

    await waitFor(() => expect(preview()).toBe('28'));
    expect(editorType()).toContain('number');
    expect(formulaSource()).toBe(completedHours.replace('"tasks"', '"Tasks"'));
    expect(tokenRefs()).toEqual(['Tasks']);
    expect(doneDisabled()).toBe(false);

    act(() => {
      qa.get(K.cells).get('checked').set(K.data, 'Yes');
    });
    await waitFor(() => expect(preview()).toBe('34'));

    await setFormulaSource('prop("Tasks").map(current.prop("Hours")).sum()');
    await waitFor(() => expect(preview()).toBe('34'));
    clickDone();
    expect(projects.saved('formula')).toBe('prop("tasks").map(current.prop("Hours")).sum()');
    editor.unmount();

    open();
    await waitFor(() => expect(preview()).toBe('34'));
    expect(formulaSource()).toBe('prop("Tasks").map(current.prop("Hours")).sum()');
  });

  it('refreshes related field validation and both save controls when the schema changes', async () => {
    const { open, projects, tasks } = website(false);

    open();
    await flushFormulaEditor();
    await setFormulaSource('prop("Tasks").map(current.prop("Done"))');
    await waitFor(() => expect(editorType()).toContain('list<boolean>'));
    expect(doneDisabled()).toBe(false);
    tasks.rename('checked', 'Complete');
    await waitFor(() =>
      expect(screen.getByTestId('formula-editor-error').textContent).toContain('Unknown property "Done"')
    );
    expect(doneDisabled()).toBe(true);
    clickDone();
    fireEvent.keyDown(formulaInput(), { key: 'Enter', ctrlKey: true });
    expect(projects.saved('formula')).toBe(completedHours);

    await setFormulaSource('prop("Tasks").map(current.prop("Complete"))');
    await waitFor(() => expect(editorType()).toContain('list<boolean>'));
    expect(doneDisabled()).toBe(false);
    await setFormulaSource('prop("Tasks").prop("Hours")');
    expect(screen.getByTestId('formula-editor-error').textContent).toContain('prop() reads one page');
    expect(doneDisabled()).toBe(true);
  });
});
