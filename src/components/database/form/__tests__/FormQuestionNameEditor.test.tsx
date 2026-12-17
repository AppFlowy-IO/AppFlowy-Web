import { act, fireEvent, render, screen } from '@testing-library/react';
import * as Y from 'yjs';

import { DatabaseContext, type DatabaseContextState } from '@/application/database-yjs/context';
import { createFormWriter } from '@/application/database-yjs/form-writer';
import {
  DatabaseViewLayout,
  type YDatabaseField,
  type YDatabaseView,
  type YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';

import { FormQuestionNameEditor } from '../FormQuestionNameEditor';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const questionId = 'question-a';

function openEditor(name = 'Original name') {
  const databaseDoc = new Y.Doc() as unknown as YDoc;
  const database = new Y.Map();
  const fields = new Y.Map<YDatabaseField>();
  const field = new Y.Map() as YDatabaseField;
  const view = new Y.Map() as YDatabaseView;
  const fieldOrders = Y.Array.from([{ id: questionId }]);

  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  database.set(YjsDatabaseKey.fields, fields);
  database.set(YjsDatabaseKey.views, new Y.Map([['form', view]]));
  fields.set(questionId, field);
  field.set(YjsDatabaseKey.name, name);
  view.set(YjsDatabaseKey.layout, DatabaseViewLayout.Form);
  view.set(YjsDatabaseKey.field_orders, fieldOrders);

  const context: DatabaseContextState = {
    activeViewId: 'form',
    databasePageId: 'form',
    databaseDoc,
    readOnly: false,
    rowMap: null,
    workspaceId: 'workspace',
  };
  const canWriteRef = { current: true };
  const editor = () => (
    <DatabaseContext.Provider value={context}>
      <FormQuestionNameEditor name={field.get(YjsDatabaseKey.name)} questionId={questionId} canWriteRef={canWriteRef}>
        {field.get(YjsDatabaseKey.name) || 'Untitled question'} (Text)
      </FormQuestionNameEditor>
    </DatabaseContext.Provider>
  );
  const { unmount, rerender } = render(editor());

  fireEvent.click(screen.getByRole('button'));
  const input = screen.getByRole<HTMLInputElement>('textbox');

  return { field, fields, view, canWriteRef, input, unmount, refresh: () => rerender(editor()) };
}

it('opens an unnamed property with an empty draft', () => {
  const { field, input } = openEditor('');

  expect(input.value).toBe('');
  fireEvent.blur(input);
  expect(field.get(YjsDatabaseKey.name)).toBe('');
});

it('preserves a concurrent field rename when the author leaves an untouched draft', () => {
  const { field, input, refresh } = openEditor();

  act(() => {
    field.set(YjsDatabaseKey.name, 'Remote name');
  });
  refresh();
  fireEvent.blur(input);

  expect(field.get(YjsDatabaseKey.name)).toBe('Remote name');
  expect(screen.getByRole('button').textContent).toBe('Remote name (Text)');
});

it('saves the focused draft to its field on navigation without a blur event', () => {
  const { field, input, unmount } = openEditor();

  fireEvent.change(input, { target: { value: 'Pending name' } });
  unmount();

  expect(field.get(YjsDatabaseKey.name)).toBe('Pending name');
});

it('discards the draft when editing permission is revoked before unmount', () => {
  const { field, canWriteRef, input, unmount } = openEditor();

  fireEvent.change(input, { target: { value: 'Pending name' } });
  canWriteRef.current = false;
  unmount();

  expect(field.get(YjsDatabaseKey.name)).toBe('Original name');
});

it('can unmount a draft after a collaborator deletes the database property', () => {
  const { fields, input, unmount } = openEditor();

  fireEvent.change(input, { target: { value: 'Pending name' } });
  act(() => {
    fields.delete(questionId);
  });
  unmount();

  expect(fields.has(questionId)).toBe(false);
});

it('keeps the Responses property name when its question was removed remotely', () => {
  const { field, view, input, unmount } = openEditor();

  fireEvent.change(input, { target: { value: 'Pending name' } });
  act(() => createFormWriter(view).removeQuestion(questionId));
  unmount();

  expect(field.get(YjsDatabaseKey.name)).toBe('Original name');
});
