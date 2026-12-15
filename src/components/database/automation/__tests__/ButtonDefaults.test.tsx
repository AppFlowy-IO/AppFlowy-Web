import { fireEvent, render, screen, within } from '@testing-library/react';
import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs/database.type';
import { ruleApi, type DatabaseRule } from '@/application/services/js-services/http/automation-api';
import { YjsDatabaseKey } from '@/application/types';

import { ButtonDefaults } from '../ButtonDefaults';
import ButtonRuleDialog, { type ButtonRuleRequest } from '../ButtonRuleDialog';

const mockUpdate = jest.fn();
const mockContext = { workspaceId: 'team', readOnly: false, canWrite: true };
const mockDoc = new Y.Doc();
const mockDatabase = mockDoc.getMap('database');
const mockField = new Y.Map<unknown>();
const mockOptions = new Y.Map<unknown>();

mockDatabase.set(YjsDatabaseKey.id, 'tasks');
mockDatabase.set(YjsDatabaseKey.fields, new Y.Map([['review', mockField]]));
mockField.set(YjsDatabaseKey.type, FieldType.Button);
mockField.set(YjsDatabaseKey.type_option, new Y.Map([[String(FieldType.Button), mockOptions]]));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, args?: { n: number }) => (args ? 'Step ' + args.n : key) }),
}));
jest.mock('@/application/database-yjs', () => ({
  useDatabaseContextOptional: () => mockContext,
  useDatabaseContext: () => mockContext,
  useDatabase: () => mockDatabase,
  useFieldSelector: () => ({ field: mockField }),
  usePropertiesSelector: () => ({ properties: [{ id: 'review', type: FieldType.Button, name: 'Review' }] }),
}));
jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateButtonTypeOption: () => mockUpdate }));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUserOptional: () => ({ uuid: 'author' }) }));
jest.mock('@/application/services/js-services/http/automation-api', () => ({
  ruleApi: { list: jest.fn(), get: jest.fn(), databases: jest.fn() },
}));
jest.mock('../useAutomationCapabilities', () => ({
  useEditorCapabilities: () => ({ caps: { enabled: true, triggers: ['button'] }, waiting: false }),
  useAutomationCapabilities: () => ({ enabled: true, triggers: ['button'], buttonInteractions: true }),
}));
// The Playwright property test covers the real form. Here we control the
// completion boundary to interleave a second editor's field updates.
jest.mock('../AutomationEditor', () => ({
  RuleForm: ({ saved }: { saved: (removed: boolean) => void }) => (
    <>
      <button onClick={() => saved(false)}>Finish saving</button>
      <button onClick={() => saved(true)}>Finish deleting</button>
    </>
  ),
}));

const rule: DatabaseRule = {
  id: 'already-bound',
  revision: 1,
  status: 'active',
  name: 'Archive report',
  enabled: true,
  timezone: 'UTC',
  trigger: { type: 'button', field_id: 'review' },
  conditions: [],
  actions: [
    { type: 'notify', notify_actor: true },
    { type: 'create_row', database_id: 'other', view_id: 'archive' },
  ],
};
const previousTarget = { type: 'created_row', action_index: 1 };
const request: ButtonRuleRequest = {
  workspace: 'team',
  database: 'tasks',
  user: 'author',
  fieldId: 'review',
  create: true,
  previousId: '',
  ruleId: 'new-id',
};
const api = jest.mocked(ruleApi);

beforeEach(() => {
  jest.resetAllMocks();
  mockOptions.clear();
  api.get.mockResolvedValue(rule);
  api.list.mockResolvedValue({ items: [rule] });
});

it('offers only actual create steps, resolving the selected view name without renumbering the action', async () => {
  mockOptions.set('automation_id', rule.id);
  api.databases.mockResolvedValue({
    databases: [{ database_id: 'other', views: [{ view_id: 'archive', name: 'Reports archive' }] }],
    has_more: false,
  });
  render(<ButtonDefaults fieldId='review' />);
  await screen.findByRole('option', { name: rule.name });
  expect(api.databases).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('databaseAutomation.afterSuccess'), { target: { value: 'created_row' } });
  const picker = screen.getByLabelText('databaseAutomation.createdStep');

  await within(picker).findByRole('option', { name: 'Step 2 · Reports archive' });
  expect(within(picker).getAllByRole('option')).toHaveLength(2);
  fireEvent.change(picker, { target: { value: '1' } });
  fireEvent.click(screen.getByText('databaseAutomation.save'));
  expect(mockUpdate).toHaveBeenCalledWith({ open_target: previousTarget });
});

it('clears a stale created-row target when replacing a missing default and keeps presentation options', async () => {
  mockOptions.set('automation_id', 'missing');
  mockOptions.set('open_target', previousTarget);
  mockOptions.set('label', 'Keep me');
  const open = jest.fn();
  const view = render(<ButtonDefaults fieldId='review' onRequestEditor={open} />);

  fireEvent.click(await screen.findByText('databaseAutomation.createButtonRule'));
  const target = open.mock.calls[0][0] as ButtonRuleRequest;

  expect(target).toMatchObject({ create: true, previousId: 'missing', fieldId: 'review' });
  view.rerender(<ButtonRuleDialog request={target} close={jest.fn()} />);
  fireEvent.click(screen.getByText('Finish saving'));
  expect(mockUpdate).toHaveBeenCalledWith({ automation_id: target.ruleId, open_target: null });
});

it.each([
  ['automation_id', 'new-collaborator-default'],
  ['open_target', { type: 'page', view_id: 'other-people-are-editing' }],
])('does not overwrite a concurrent change to %s after creating the server rule', (property, value) => {
  render(<ButtonRuleDialog request={request} close={jest.fn()} />);
  mockOptions.set(property, value);
  fireEvent.click(screen.getByText('Finish saving'));
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toBe('databaseAutomation.buttonConflict');
  expect(screen.queryByText('Finish saving')).toBeNull();
});

it('rejects a rule reassigned to another Button field and never sends an edit from another account', async () => {
  const edit = { ...request, create: false, ruleId: rule.id, previousId: rule.id };

  api.get.mockResolvedValue({ ...rule, trigger: { type: 'button', field_id: 'other' } });
  const view = render(<ButtonRuleDialog request={{ ...edit, user: 'different' }} close={jest.fn()} />);

  expect(api.get).not.toHaveBeenCalled();
  view.rerender(<ButtonRuleDialog request={edit} close={jest.fn()} />);
  await screen.findByText('databaseAutomation.retry');
  expect(screen.queryByText('Finish saving')).toBeNull();
  expect(mockUpdate).not.toHaveBeenCalled();
});

it('removes the current binding and row target only after deleting its rule', async () => {
  mockOptions.set('automation_id', rule.id);
  mockOptions.set('open_target', previousTarget);
  const edit = {
    ...request,
    create: false,
    ruleId: rule.id,
    previousId: rule.id,
    previousTarget: JSON.stringify(previousTarget),
  };

  render(<ButtonRuleDialog request={edit} close={jest.fn()} />);
  fireEvent.click(await screen.findByText('Finish deleting'));
  expect(mockUpdate).toHaveBeenCalledWith({ automation_id: '', open_target: null });
});
