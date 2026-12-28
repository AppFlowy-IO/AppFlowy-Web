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
  useTranslation: () => ({
    t: (key: string, args?: { n?: number; max?: number }) =>
      args?.max ? key + ' ' + args.max : args ? 'Step ' + args.n : key,
  }),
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
const mockGuest = jest.fn();

jest.mock('../useGuest', () => ({ useGuest: (workspace: string) => mockGuest(workspace) }));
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
  expect(picker.getAttribute('aria-invalid')).toBe('true');
  expect(picker.getAttribute('aria-describedby')).toBe(screen.getByText('databaseAutomation.chooseCreatedStep').id);
  fireEvent.change(picker, { target: { value: '1' } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(picker.getAttribute('aria-describedby')).toBeNull();
  fireEvent.click(screen.getByText('databaseAutomation.save'));
  expect(mockUpdate).toHaveBeenCalledWith({ open_target: previousTarget });
});

it('says below the automations that their list could not be read, and reads it again', async () => {
  api.list.mockRejectedValueOnce(new Error('offline'));
  render(<ButtonDefaults fieldId='review' />);
  const alert = await screen.findByRole('alert');
  const next = screen.getByLabelText('databaseAutomation.confirmation');

  expect(alert.textContent).toContain('databaseAutomation.listError');
  expect(alert.compareDocumentPosition(next)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  fireEvent.click(within(alert).getByText('databaseAutomation.retry'));
  await screen.findByRole('option', { name: rule.name });
  expect(screen.queryByRole('alert')).toBeNull();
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

it('saves the other settings and keeps the chosen automation and row when the server refuses the list', async () => {
  mockOptions.set('automation_id', rule.id);
  mockOptions.set('open_target', previousTarget);
  api.list.mockRejectedValueOnce({ code: 1012 }).mockResolvedValue({ items: [] });
  render(<ButtonDefaults fieldId='review' />);
  const automation = screen.getByLabelText('databaseAutomation.buttonDefault');
  const save = screen.getByText('databaseAutomation.save');

  expect(within(automation).getByText('databaseAutomation.loading')).toBeTruthy();
  expect(save.matches(':disabled')).toBe(true);
  await within(automation).findByText('databaseAutomation.loadError');
  expect(automation.matches(':disabled')).toBe(true);
  expect(screen.getByLabelText('databaseAutomation.afterSuccess').value).toBe('created_row');
  expect(screen.queryByText('databaseAutomation.targetUnavailable')).toBeNull();
  fireEvent.change(screen.getByLabelText('databaseAutomation.buttonLabel'), { target: { value: 'Archive' } });
  fireEvent.click(save);
  expect(mockUpdate.mock.calls).toEqual([[{ label: 'Archive' }]]);

  // The list says that the automation is gone, so its row can no longer be opened.
  fireEvent.click(screen.getByText('databaseAutomation.retry'));
  await screen.findByText('databaseAutomation.targetUnavailable');
  expect(automation.matches(':disabled')).toBe(false);
  expect(save.matches(':disabled')).toBe(true);
});

it('lets a guest change everything except the automation, and does not ask for a list that guests never get', async () => {
  mockGuest.mockReturnValue(true);
  mockOptions.set('automation_id', rule.id);
  mockOptions.set('open_target', previousTarget);
  render(<ButtonDefaults fieldId='review' onRequestEditor={jest.fn()} />);
  const automation = screen.getByLabelText('databaseAutomation.buttonDefault');

  expect(mockGuest).toHaveBeenCalledWith('team');
  expect(api.list).not.toHaveBeenCalled();
  expect(within(automation).getByText('databaseAutomation.savedChoice')).toBeTruthy();
  expect(automation.matches(':disabled')).toBe(true);
  expect(screen.getByText('databaseAutomation.buttonSettingsGuest')).toBeTruthy();
  expect(screen.queryByText('databaseAutomation.editButtonRule')).toBeNull();
  fireEvent.change(screen.getByLabelText('databaseAutomation.confirmation'), { target: { value: 'Archive it?' } });
  fireEvent.click(screen.getByText('databaseAutomation.save'));
  expect(mockUpdate.mock.calls).toEqual([[{ confirmation: 'Archive it?' }]]);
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

it.each([
  ['buttonLabel', 'label', 128],
  ['confirmation', 'confirmation', 256],
] as const)('explains invalid %s values and accepts exactly the Unicode limit', async (name, key, max) => {
  render(<ButtonDefaults fieldId='review' />);
  await screen.findByRole('option', { name: rule.name });
  const input = screen.getByLabelText('databaseAutomation.' + name);
  const save = screen.getByText('databaseAutomation.save');
  const valid = '🌿'.repeat(max);

  for (const value of [valid + 'x', 'a\tb']) {
    fireEvent.change(input, { target: { value } });
    const error = screen.getByRole('alert');

    expect(error.textContent).toBe('databaseAutomation.invalidButtonText ' + max);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(error.id);
    expect(input.classList.contains('border-border-error-thick')).toBe(true);
    fireEvent.click(save);
    expect(mockUpdate).not.toHaveBeenCalled();
  }

  fireEvent.change(input, { target: { value: valid } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(input.getAttribute('aria-invalid')).toBe('false');
  expect(input.getAttribute('aria-describedby')).toBeNull();
  fireEvent.click(save);
  expect(mockUpdate).toHaveBeenCalledWith({ [key]: valid });
});

it.each([
  ['url', 'openKind.url', 'invalidButtonUrl', 'https://user@example.org/', { type: 'url', url: 'https://example.org/' }],
  [
    'page',
    'pageId',
    'invalidButtonPage',
    'not a page',
    { type: 'page', view_id: '67bed5eb-6c5a-426c-922d-13552dc1f809' },
  ],
] as const)(
  'links the %s correction to the destination until it can be saved',
  async (type, label, message, invalid, target) => {
    render(<ButtonDefaults fieldId='review' />);
    await screen.findByRole('option', { name: rule.name });
    fireEvent.change(screen.getByLabelText('databaseAutomation.afterSuccess'), { target: { value: type } });
    const input = screen.getByLabelText('databaseAutomation.' + label);
    const save = screen.getByText('databaseAutomation.save');

    fireEvent.change(input, { target: { value: invalid } });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(screen.getByText('databaseAutomation.' + message).id);
    fireEvent.click(save);
    expect(mockUpdate).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: target.type === 'page' ? target.view_id : target.url } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBeNull();
    fireEvent.click(save);
    expect(mockUpdate).toHaveBeenCalledWith({ open_target: target });
  }
);

it('discarding every draft re-enables the rule editor and leaves later peer updates intact', async () => {
  mockOptions.set('label', 'Review');
  mockOptions.set('confirmation', 'Proceed?');
  const open = jest.fn();
  const view = render(<ButtonDefaults fieldId='review' onRequestEditor={open} />);
  const create = await screen.findByText('databaseAutomation.createButtonRule');
  const change = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText('databaseAutomation.' + name), { target: { value } });

  change('buttonLabel', 'Review again');
  change('confirmation', 'Send?');
  change('buttonDefault', rule.id);
  change('afterSuccess', 'url');
  change('openKind.url', 'https://example.org');
  expect(screen.getByText('databaseAutomation.buttonSaveFirst')).toBeTruthy();
  change('buttonLabel', 'Review');
  change('confirmation', 'Proceed?');
  change('buttonDefault', '');
  change('afterSuccess', '');
  expect(screen.queryByText('databaseAutomation.buttonSaveFirst')).toBeNull();
  fireEvent.click(create);
  expect(open).toHaveBeenCalledTimes(1);
  mockOptions.set('label', 'Peer label');
  mockOptions.set('open_target', { type: 'url', url: 'https://peer.example.org' });
  view.rerender(<ButtonDefaults fieldId='review' onRequestEditor={open} />);
  expect(screen.getByDisplayValue('Peer label')).toBeTruthy();
  expect(screen.getByDisplayValue('https://peer.example.org')).toBeTruthy();
  change('confirmation', 'Peer review?');
  fireEvent.click(screen.getByText('databaseAutomation.save'));
  expect(mockUpdate).toHaveBeenCalledWith({ confirmation: 'Peer review?' });
});
