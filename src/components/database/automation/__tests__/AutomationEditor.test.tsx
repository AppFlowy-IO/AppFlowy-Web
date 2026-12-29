import { Dialog as PageWindow } from '@mui/material';
import { act, fireEvent, render, renderHook, type RenderOptions, screen, waitFor, within } from '@testing-library/react';
import { nanoid } from 'nanoid';
import { useState } from 'react';

import strings from '@/@types/translations/en.json';
import { readButtonOpenTarget, readButtonResultTarget, validButtonUrl } from '@/application/automation/button';
import { FieldType, useDatabaseContextOptional, useDatabaseFields, useFieldSelector } from '@/application/database-yjs';
import { useUpdateButtonTypeOption } from '@/application/database-yjs/dispatch';
import { NumberFormat } from '@/application/database-yjs/fields/number/number.type';
import { usePublishedRowOrders } from '@/application/database-yjs/row-orders-store';
import { authorizeIntegration, IntegrationOAuthError } from '@/application/integrations/oauth';
import { getObjectPermission } from '@/application/services/js-services/http/access-api';
import type { ServerInfo } from '@/application/services/js-services/http/auth-api';
import {
  type DatabaseRule,
  type AutomationText,
  type TextPart,
  parseRuleList,
  type PropertyValue,
  ruleApi,
  type RuleAction,
  type ScheduleState,
  type TargetField,
  type TargetRow,
} from '@/application/services/js-services/http/automation-api';
import {
  confirmConnection,
  listConnections,
  queryIntegration,
} from '@/application/services/js-services/http/integration-api';
import { getWorkspaceGroups, searchMentions } from '@/application/services/js-services/http/workspace-api';
import { Role, Types, type View, ViewLayout, type YDatabaseField, YjsDatabaseKey } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { useUserWorkspaceInfoOptional } from '@/components/app/app.hooks';
import { AppOutlineReaderContext } from '@/components/app/contexts/AppOutlineContext';
import { useMentionableUsers } from '@/components/database/components/cell/person/useMentionableUsers';
import { RowActionsMenu } from '@/components/database/row-peek/RowActionsMenu';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { copyTextToClipboard } from '@/utils/copy';
import { getServerInfoSnapshot } from '@/utils/server-info';

import AutomationButton from '../AutomationButton';
import { RuleForm, RuleManager } from '../AutomationEditor';
import { ButtonCell, ButtonDialogHost } from '../ButtonCell';
import { ButtonControl } from '../ButtonControl';
import { ButtonDefaults } from '../ButtonDefaults';
import { ButtonResult } from '../ButtonResult';
import ButtonRuleDialog from '../ButtonRuleDialog';
import { ConditionFields } from '../ConditionFields';
import { useDestinationSchema, VariableSelectOptions } from '../DestinationSchema';
import {
  actionTypes,
  canEditRule,
  changeActionType,
  copyViewFilters,
  relationVariables,
  reorderActions,
  ruleCapabilities,
  ruleChanges,
  scheduleRequiresSourceRow,
  triggerTypes,
  validRule,
  validValue,
  valueKinds,
  workflowVariableChoices,
} from '../model';
import { validPropertyEvent } from '../property-trigger';
import { RichActionContext } from '../RichActionText';
import { selectAssignmentsFit } from '../select-variable';
import { TextFields } from '../TextFields';
import { SourceValue } from '../WorkflowFields';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, args: Record<string, unknown> = {}) => {
      const translation =
        key
          .split('.')
          .reduce<unknown>(
            (value, part) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined),
            strings
          ) ||
        args.defaultValue ||
        key;

      // i18next escapes values unless a call opts out.
      const { escapeValue = true } = (args.interpolation ?? {}) as { escapeValue?: boolean };

      return String(translation).replace(/{{(\w+)}}/g, (_, name) =>
        escapeValue ? String(args[name]).replace(/[&<>"'/]/g, (c) => `&#${c.charCodeAt(0)};`) : String(args[name])
      );
    },
    i18n: { language: 'en-US@posix' },
  }),
}));
let mockContext: { templateEditingRowId?: string; readOnly?: boolean; canWrite?: boolean } = {};
let mockFilters: unknown[] = [];

jest.mock('@/application/database-yjs', () => ({
  FieldType: {
    RichText: 0,
    Number: 1,
    DateTime: 2,
    SingleSelect: 3,
    MultiSelect: 4,
    Checkbox: 5,
    Relation: 10,
    Person: 15,
    URL: 6,
    CreatedBy: 17,
    LastEditedBy: 18,
    Button: 20,
    Formula: 19,
  },
  useFieldSelector: jest.fn(),
  useDatabaseFields: jest.fn(),
  useDatabaseContextOptional: jest.fn(),
  useDatabase: () => ({ get: () => 'd' }),
  useDatabaseSelector: (select: (database: { get: () => string }) => unknown) => select({ get: () => 'd' }),
  useDatabaseContext: () => ({ workspaceId: 'w', databasePageId: 'page', ...mockContext }),
  useDatabaseViewsSelector: () => ({ viewIds: ['board'], childViews: [{ get: () => 'Work board' }] }),
  usePropertiesSelector: () => ({
    properties: [
      { id: 'send', name: 'Request review', type: 20 },
      { id: 'state', name: 'Status', type: 3 },
      { id: 'labels', name: 'Labels', type: 4 },
      { id: 'stamp', name: 'Completed', type: 2 },
      { id: 'assignee', name: 'Assignee', type: 15 },
      { id: 'subtasks', name: 'Subtasks', type: 10 },
      { id: 'title', name: 'Task title', type: 0 },
    ],
  }),
  useSelectFieldOptions: (id: string) =>
    id === 'priority' ? [{ id: 'high', name: 'High' }] : [{ id: 'done', name: 'Done' }],
  useDatabaseView: () => ({ get: () => ({ toJSON: () => mockFilters }) }),
}));
jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateButtonTypeOption: jest.fn() }));
// The chip of a filter needs a whole database. This one gives its change to the same store as the menu of the real one.
jest.mock('@/components/database/components/filters/Filter', () => {
  const { useDetachedFilterStore } = jest.requireActual('@/application/database-yjs/dispatch/detached-filters');

  return {
    FilterChip: ({ filter }: { filter: { id: string; fieldId: string } }) => {
      const store = useDetachedFilterStore();
      const change = () => store.updateFilter({ filterId: filter.id, fieldId: filter.fieldId, content: 'done' });

      return (
        <button type='button' onClick={change}>
          Choose Done
        </button>
      );
    },
  };
});
jest.mock('@/application/database-yjs/row-orders-store', () => ({ usePublishedRowOrders: jest.fn() }));
jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => {
  const fetchUsers = jest.fn();

  return {
    useMentionableUsers: () => ({
      users: [
        { person_id: '8c313732-df09-445c-b6d1-21fff973252b', name: 'Avery' },
        { person_id: '825119c1-c9e1-4bcd-b54c-b31ba43ee9de', name: 'Morgan' },
      ],
      fetchUsers,
    }),
  };
});
jest.mock('@/application/services/js-services/http/workspace-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/workspace-api'),
  getWorkspaceGroups: jest.fn(),
  searchMentions: jest.fn(),
}));
jest.mock('@/application/services/js-services/http/access-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/access-api'),
  getObjectPermission: jest.fn(),
}));
jest.mock('@/application/integrations/oauth', () => ({
  ...jest.requireActual('@/application/integrations/oauth'),
  authorizeIntegration: jest.fn(),
}));
jest.mock('@/components/_shared/notify', () => ({ notify: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/utils/copy', () => ({ copyTextToClipboard: jest.fn() }));
jest.mock('@/application/services/js-services/http/integration-api', () => ({
  listConnections: jest.fn(),
  queryIntegration: jest.fn(),
  confirmConnection: jest.fn(),
}));
jest.mock('@/utils/server-info', () => ({
  ...jest.requireActual('@/utils/server-info'),
  getServerInfoSnapshot: jest.fn(),
  subscribeToServerInfo: () => () => undefined,
}));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUserOptional: jest.fn() }));
jest.mock('@/components/app/hooks/useServerInfo', () => ({ useServerInfoState: jest.fn() }));
jest.mock('@/components/app/app.hooks', () => ({ useUserWorkspaceInfoOptional: jest.fn() }));
jest.mock('@/application/services/js-services/http/automation-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/automation-api'),
  ruleApi: {
    list: jest.fn(),
    resolveButton: jest.fn(),
    buttonResult: jest.fn(),
    invokeButton: jest.fn(),
    get: jest.fn(),
    create: jest.fn(),
    patch: jest.fn(),
    remove: jest.fn(),
    runs: jest.fn(),
    run: jest.fn(),
    getSchedule: jest.fn(),
    putSchedule: jest.fn(),
    databases: jest.fn(),
    fields: jest.fn(),
    workspaceWebhookPolicy: jest.fn(),
    webhooks: jest.fn(),
    createWebhook: jest.fn(),
    rotateWebhook: jest.fn(),
    removeWebhook: jest.fn(),
  },
}));
const api = ruleApi as jest.Mocked<typeof ruleApi>;
const caps = ruleCapabilities({
  enable_database_automations: true,
  database_automation_triggers: ['row_created', 'status_set_to'],
  database_automation_actions: ['notify', 'set_property'],
} as ServerInfo);
const rule: DatabaseRule = {
  id: 'rule',
  name: 'Existing',
  owner_uid: '52',
  revision: 5,
  enabled: true,
  status: 'active',
  trigger: { type: 'row_created' },
  actions: [{ type: 'notify', notify_actor: true }],
  conditions: [],
  timezone: 'UTC',
};

beforeEach(() => {
  jest.resetAllMocks();
  mockFilters = [];
  mockContext = {};
  api.list.mockResolvedValue({ items: [rule] });
  api.get.mockResolvedValue(rule);
  api.buttonResult.mockResolvedValue({ status: 'queued' });
});
const manager = () => render(<RuleManager workspace='w' database='d' caps={caps} />);
const accountLabel = (step: number, provider: string) =>
  strings.databaseAutomation.buttonConnection.replace('{{step}}', String(step)).replace('{{provider}}', provider);

/** The texts that a list shows as chosen. */
const shown = (label: string, area: Pick<typeof screen, 'getByLabelText'> = screen) =>
  Array.from(area.getByLabelText(label).selectedOptions, (option) => option.textContent);

const ownerNote = strings.databaseAutomation.ownerChange;

test('hides unsupported capabilities and protects future definitions; all supported field types have editors', () => {
  expect(ruleCapabilities().enabled).toBe(false);
  expect(ruleCapabilities({ enable_database_automations: true } as ServerInfo).enabled).toBe(false);
  expect(canEditRule({ ...rule, actions: [{ type: 'new_action' }] }, caps)).toBe(false);
  expect(canEditRule({ ...rule, trigger: Object.assign({}, rule.trigger, { future: true }) }, caps)).toBe(false);
  expect(canEditRule({ ...rule, actions: [Object.assign({}, rule.actions[0], { future: true })] }, caps)).toBe(false);
  expect(ruleChanges(rule, { ...rule, name: 'Renamed' })).toEqual({ name: 'Renamed' });
  expect(valueKinds(FieldType.DateTime)).toEqual(['event_time', 'date_time']);
  expect(
    [FieldType.RichText, FieldType.Number, FieldType.Checkbox, FieldType.SingleSelect, FieldType.MultiSelect].map(
      (t) => valueKinds(t)[0]
    )
  ).toEqual(['text', 'number', 'checkbox', 'single_select', 'multi_select']);
  expect(validRule({ ...rule, trigger: { type: 'status_set_to' } })).toBe(false);
});

test.each([
  ['enable_database_automations', ['enabled']],
  ['button_interactions_v1', ['buttonInteractions']],
  ['row_scoped_v1', ['button', 'rowScoped']],
  ['selected_properties_v1', ['webhook_properties']],
  ['endpoint_receipts_v1', ['webhookReceipts']],
  ['headers_v1', ['webhookHeaders']],
  ['workspace_policy_v1', ['workspaceWebhookPolicy']],
  ['rich_action_text_v1', ['richActionText']],
  ['formula_related_inputs_v1', ['relatedFormulaInputs']],
  ['formula_expression_v1', ['formulaExpression']],
  ['property_edited_v1', ['propertyEdited']],
  ['custom_recurrence_v1', ['customRecurrence']],
])('a server without %s takes away only %j', (feature, lost) => {
  const info = {
    enable_database_automations: true,
    database_automation_triggers: ['row_created', 'button'],
    database_automation_actions: ['notify', 'webhook_properties'],
    database_automation_scope_features: ['button_interactions_v1', 'row_scoped_v1'],
    database_automation_webhook_features: [
      'selected_properties_v1',
      'endpoint_receipts_v1',
      'headers_v1',
      'workspace_policy_v1',
    ],
    database_automation_value_features: ['rich_action_text_v1', 'formula_related_inputs_v1', 'formula_expression_v1'],
    database_automation_trigger_features: ['property_edited_v1'],
    database_automation_schedule_features: ['custom_recurrence_v1'],
  };
  const offered = (server: unknown) => {
    const { triggers, actions, ...switches } = ruleCapabilities(server as ServerInfo);

    return [...triggers, ...actions, ...Object.entries(switches).flatMap(([name, on]) => (on ? [name] : []))];
  };

  const rest = offered(JSON.parse(JSON.stringify(info).replace(`"${feature}"`, '"other"')));

  expect(offered(info).filter((part) => !rest.includes(part))).toEqual(lost);
});

test('refreshes a pending row rule with the same row authorization scope', async () => {
  api.list.mockResolvedValueOnce({ items: [{ ...rule, status: 'setting_up' }] });
  render(<RuleManager workspace='w' database='d' caps={caps} rowScope='row' />);
  expect(await screen.findByText('Setting up')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Check setup status' }));
  expect(await screen.findByText('Active')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Check setup status' })).toBeNull();
  expect(api.list.mock.calls.map(([workspace, database, , row]) => [workspace, database, row])).toEqual([
    ['w', 'd', 'row'],
    ['w', 'd', 'row'],
  ]);
});

test('retries a create with the same id and authors a status rule with a date action', async () => {
  api.create.mockRejectedValueOnce(new Error('connection')).mockResolvedValueOnce(rule);
  manager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Record completion' } });
  fireEvent.change(screen.getByLabelText('When'), { target: { value: 'status_set_to' } });
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'state' } });
  fireEvent.change(screen.getByLabelText('Option'), { target: { value: 'done' } });
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'set_property' } });
  fireEvent.change(screen.getAllByLabelText('Property')[1], { target: { value: 'stamp' } });
  fireEvent.click(screen.getByText('Save'));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
  expect(api.create.mock.calls[0]).toEqual(api.create.mock.calls[1]);
  expect(api.create.mock.calls[0][3]).toMatchObject({
    name: 'Record completion',
    trigger: { type: 'status_set_to', field_id: 'state', option_id: 'done' },
    actions: [{ type: 'set_property', field_id: 'stamp', value: { kind: 'event_time' } }],
  });
});
test.each(['Save', 'Cancel'])('a new automation whose answer was lost is not created twice (%s)', async (step) => {
  let stored: DatabaseRule | undefined;

  api.list.mockImplementation(async () => ({ items: stored ? [stored] : [] }));
  api.create.mockImplementation(async (_workspace, _database, id, definition) => {
    if (stored) return Promise.reject({ code: 1008, message: 'automation id is already in use' });
    stored = { ...rule, ...definition, id, revision: 1 };
    return Promise.reject(new Error('Response lost'));
  });
  api.get.mockImplementation(async () => stored!);
  api.patch.mockImplementation(async (_workspace, _database, _id, _revision, changes) => {
    stored = { ...stored!, ...changes, revision: 2 };
    return stored;
  });
  manager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Welcome' } });
  fireEvent.click(screen.getByText('Save'));
  await screen.findByRole('alert');
  if (step === 'Save') fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Welcome back' } });
  fireEvent.click(screen.getByText(step));
  await screen.findByText(step === 'Save' ? 'Welcome back' : 'Welcome');
  expect(screen.getAllByRole('switch')).toHaveLength(1);
  expect(api.patch.mock.calls).toEqual(step === 'Save' ? [['w', 'd', stored!.id, 1, { name: 'Welcome back' }]] : []);
});
test('a new automation that the server refuses stays a draft', async () => {
  api.create.mockRejectedValue({ code: 1008, message: 'at most 20 automations' });
  api.get.mockRejectedValue({ code: -2, message: 'Record not found' });
  manager();
  fireEvent.click(await screen.findByText('New automation'));
  for (const name of ['Welcome', 'Welcome back']) {
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByText('Save').disabled).toBe(false));
    expect(screen.getByRole('alert').textContent).toContain('Could not save your change. Your edits are still here.');
  }

  expect(api.create).toHaveBeenCalledTimes(2);
  expect(api.patch).not.toHaveBeenCalled();
});
test.each([
  ['a lost answer', new Error('Response lost')],
  ['a conflict and a reload', { code: 1008, message: 'Invalid request:automation_revision_conflict:rule:6' }],
])('after %s, Cancel shows what the server has', async (_, failure) => {
  const latest = { ...rule, name: 'New name', enabled: false, revision: 6 };

  api.list.mockResolvedValueOnce({ items: [rule] }).mockResolvedValue({ items: [latest] });
  api.get.mockResolvedValueOnce(rule).mockResolvedValue(latest);
  api.patch.mockRejectedValue(failure);
  manager();
  fireEvent.click(await screen.findByText('Existing'));
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'New name' } });
  fireEvent.click(screen.getByText('Save'));
  await screen.findByRole('alert');
  if ('code' in failure) {
    fireEvent.click(screen.getByText('Reload saved version'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  }

  fireEvent.click(screen.getByText('Cancel'));
  await screen.findByText('New name');
  expect(screen.queryByText('Existing')).toBeNull();
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false');
});
test.each([
  ['switch', 'Save'],
  ['switch', 'Duplicate'],
  ['switch', 'Back'],
  ['Duplicate', 'Save'],
  ['Duplicate', 'switch'],
  ['Duplicate', 'Back'],
])('the message about a failed %s is gone after the next action (%s)', async (failed, next) => {
  const scheduled = { ...rule, trigger: { type: 'scheduled' } };

  api.list.mockResolvedValue({ items: [scheduled] });
  api.get.mockResolvedValue(scheduled);
  api.getSchedule.mockRejectedValue({ code: -2 });
  api.create.mockResolvedValue(scheduled);
  api.patch.mockResolvedValue(scheduled);
  (failed === 'switch' ? api.patch : api.create).mockRejectedValueOnce(new Error('Response lost'));
  fullManager();
  if (failed === 'switch') fireEvent.click(await screen.findByRole('switch'));
  else await chooseRuleOption('Duplicate');
  await screen.findByText(
    failed === 'switch' ? /^Could not save this change/ : /^Could not finish copying the automation/
  );
  await waitFor(() => expect(screen.getByRole('switch').disabled).toBe(false));
  const reads = api.list.mock.calls.length;

  if (next === 'switch') fireEvent.click(screen.getByRole('switch'));
  else if (next === 'Duplicate') await chooseRuleOption('Duplicate');
  else if (next === 'Back') {
    fireEvent.click(screen.getByText('Schedule'));
    fireEvent.click(await screen.findByText('Back'));
  } else {
    fireEvent.click(screen.getByText('Existing'));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByText('Save'));
  }

  await waitFor(() => expect(api.list).toHaveBeenCalledTimes(reads + 1));
  await screen.findByRole('switch');
  expect(screen.queryByRole('alert')).toBeNull();
});
test('conflicts retain unsaved edits until explicit reload and preserve unknown fields on patch', async () => {
  const future = { ...rule, actions: [{ type: 'future' }] };

  api.get.mockResolvedValueOnce(future).mockResolvedValueOnce({ ...future, name: 'Other author', revision: 6 });
  api.patch.mockRejectedValue({ code: 1008, diagnosticMessage: 'Invalid request:automation_revision_conflict:rule:6' });
  manager();
  fireEvent.click(await screen.findByText('Existing'));
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'My draft' } });
  expect(screen.queryByLabelText('When')).toBeNull();
  fireEvent.click(screen.getByText('Save'));
  await screen.findByRole('alert');
  expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, { name: 'My draft' });
  expect(screen.getByLabelText('Name').value).toBe('My draft');
  fireEvent.click(screen.getByText('Reload saved version'));
  await screen.findByDisplayValue('Other author');
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Our draft' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('w', 'd', 'rule', 6, { name: 'Our draft' }));
});
test('pages run history under a POSIX locale using its cursor and deletes with the current revision after confirmation', async () => {
  const localize = Date.prototype.toLocaleString;
  const formatter = jest
    .spyOn(Date.prototype, 'toLocaleString')
    .mockImplementation(function (this: Date, locale, options) {
      // eslint-disable-next-line no-invalid-this -- the formatter must receive the run's real Date instance.
      return localize.call(this, locale, { ...options, timeZone: 'UTC' });
    });
  const result = {
    id: 'a',
    row_id: 'r',
    status: 'succeeded',
    attempts: 1,
    notified_count: 1,
    event_observed_at: '2026-01-15T08:00:00Z',
  };

  api.runs
    .mockResolvedValueOnce({ items: [result], next_cursor: 42 })
    .mockResolvedValueOnce({ items: [{ ...result, id: 'b', status: 'skipped' }] });
  manager();
  await chooseRuleOption('Run history');
  expect((await screen.findByText(/Succeeded/)).textContent).toBe('1/15/2026, 8:00:00 AM · Succeeded');
  expect(formatter).toHaveBeenCalledWith('en-US');
  formatter.mockRestore();
  fireEvent.click(await screen.findByText('Load more'));
  await screen.findByText(/Skipped/);
  expect(api.runs.mock.calls[1].slice(0, 4)).toEqual(['w', 'd', 'rule', 42]);
  fireEvent.click(screen.getByText('Back'));
  fireEvent.click(screen.getByText('Existing'));
  fireEvent.click(await screen.findByText('Delete'));
  expect(api.remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Delete'));
  await waitFor(() => expect(api.remove).toHaveBeenCalledWith('w', 'd', 'rule', 5));
});

test('run history gives the reason of a run in words, also when a newer server sends one that is unknown here', async () => {
  const run = { status: 'failed', attempts: 1, notified_count: 0, event_observed_at: '2026-01-15T08:00:00Z' };

  api.runs.mockResolvedValue({
    items: [
      { ...run, id: 'known', reason: 'slack_rejected' },
      { ...run, id: 'unknown', reason: 'reason_of_a_newer_server' },
    ],
  });
  manager();
  await chooseRuleOption('Run history');
  const lines = await screen.findAllByText(/^Attempts: 1 · /);

  expect(lines.map((line) => line.textContent?.split(' · ').pop())).toEqual([
    strings.databaseAutomation.reasons.outbound_rejected,
    strings.databaseAutomation.runStopped,
  ]);
});

test('a list that cannot be read is not shown as an empty one and can be read again', async () => {
  const text = strings.databaseAutomation;

  api.list.mockRejectedValueOnce(new Error('network'));
  manager();
  expect((await screen.findByRole('alert')).textContent).toContain(text.loadError);
  expect(screen.queryByText(text.empty)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: text.retry }));
  await screen.findByText('Existing');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('an automation that cannot be opened says so', async () => {
  api.get.mockRejectedValue(new Error('network'));
  manager();
  fireEvent.click(await screen.findByText('Existing'));
  expect((await screen.findByRole('alert')).textContent).toContain(strings.databaseAutomation.loadError);
});

test('a history that cannot be read is not shown as an empty one and can be read again', async () => {
  const text = strings.databaseAutomation;

  api.runs.mockRejectedValueOnce(new Error('network')).mockResolvedValue({ items: [] });
  manager();
  await chooseRuleOption(text.history);
  expect((await screen.findByRole('alert')).textContent).toContain(text.listError);
  expect(screen.queryByText(text.noRuns)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: text.retry }));
  await screen.findByText(text.noRuns);
  expect(screen.queryByRole('alert')).toBeNull();
});

const extended = {
  rowScoped: false,
  buttonInteractions: false,
  enabled: true,
  triggers: triggerTypes,
  actions: actionTypes,
  propertyEdited: false,
  formulaExpression: false,
  customRecurrence: false,
  webhookHeaders: false,
  webhookReceipts: true,
};
const fullManager = () => render(<RuleManager workspace='w' database='d' viewerUid='52' caps={extended} />);

test.each([
  ['a database', undefined, extended, true],
  ['a row', 'row', extended, false],
  ['a database without calendars', undefined, caps, false],
])(
  'the run history of %s asks for the runs that have no row only if there can be any',
  async (_, scope, can, included) => {
    api.runs.mockResolvedValue({ items: [] });
    render(<RuleManager workspace='w' database='d' rowScope={scope} caps={can} />);
    await chooseRuleOption(strings.databaseAutomation.history);
    await screen.findByText(strings.databaseAutomation.noRuns);
    expect(api.runs.mock.calls.map((call) => call.slice(5))).toEqual([[included, scope]]);
  }
);

test.each([true, false])('workspace webhook policy filters both action choices when disabled=%s', async (disabled) => {
  api.workspaceWebhookPolicy.mockResolvedValue({ disable_automation_webhooks: disabled });
  render(<RuleManager workspace='w' database='d' caps={{ ...extended, workspaceWebhookPolicy: true }} />);
  fireEvent.click(await screen.findByText('New automation'));
  await waitFor(() => {
    const choices = Array.from(screen.getByLabelText('Action').options, (item) => item.value);

    expect(choices.includes('notify')).toBe(true);
    expect(choices.includes('webhook')).toBe(!disabled);
    expect(choices.includes('webhook_properties')).toBe(!disabled);
  });
  expect(api.workspaceWebhookPolicy).toHaveBeenCalledTimes(1);
});

test('a row editor can replace an existing blocked webhook with an internal notification', async () => {
  const existing = { ...rule, actions: [{ type: 'webhook', endpoint_id: 'owned', message: 'Ready' }] };

  api.workspaceWebhookPolicy.mockResolvedValue({ disable_automation_webhooks: true });
  api.list.mockResolvedValue({ items: [existing] });
  api.get.mockResolvedValue(existing);
  api.patch.mockResolvedValue(rule);
  render(<RuleManager workspace='w' database='d' rowScope='row' caps={{ ...extended, workspaceWebhookPolicy: true }} />);
  fireEvent.click(await screen.findByText('Existing'));
  const select = await screen.findByLabelText('Action');

  expect(select.selectedOptions[0].value).toBe('webhook');
  expect(select.selectedOptions[0].disabled).toBe(true);
  expect(api.webhooks).not.toHaveBeenCalled();
  fireEvent.change(select, { target: { value: 'notify' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith(
      'w',
      'd',
      'rule',
      5,
      {
        actions: [{ type: 'notify', notify_actor: true }],
      },
      'row'
    )
  );
});

test('a failed workspace settings read keeps internal actions available', async () => {
  api.workspaceWebhookPolicy.mockRejectedValue(new Error('workspace settings unavailable'));
  render(<RuleManager workspace='w' database='d' caps={{ ...extended, workspaceWebhookPolicy: true }} />);
  fireEvent.click(await screen.findByText('New automation'));
  const choices = Array.from(screen.getByLabelText('Action').options, (item) => item.value);

  expect(choices).toContain('notify');
  expect(choices).not.toContain('webhook');
  expect(choices).not.toContain('webhook_properties');
});

test('a paused webhook automation says that the workspace forbids webhooks', async () => {
  const paused = { ...rule, enabled: false, actions: [{ type: 'webhook', endpoint_id: 'owned', message: 'Ready' }] };
  const { webhooksOff, workspaceWebhookPolicyDescription } = strings.databaseAutomation;

  api.workspaceWebhookPolicy.mockResolvedValue({ disable_automation_webhooks: true });
  api.list.mockResolvedValue({ items: [paused] });
  api.get.mockResolvedValue(paused);
  render(<RuleManager workspace='w' database='d' caps={{ ...extended, workspaceWebhookPolicy: true }} />);
  await screen.findByText(webhooksOff);
  expect(screen.getByRole('switch').disabled).toBe(true);
  fireEvent.click(screen.getByText('Existing'));
  await screen.findByLabelText('Action');
  expect(screen.getByLabelText('Enabled').disabled).toBe(true);
  // Beside the grey box and in the action.
  expect(screen.getAllByText(webhooksOff)).toHaveLength(2);
  expect(screen.queryByText(workspaceWebhookPolicyDescription)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a webhook setting that could not be read can be read again in the list and in the form', async () => {
  const paused = { ...rule, enabled: false, actions: [{ type: 'webhook', endpoint_id: 'owned', message: 'Ready' }] };
  const { webhooksOff, webhookPolicyError } = strings.databaseAutomation;

  api.workspaceWebhookPolicy.mockRejectedValue(new Error('offline'));
  api.list.mockResolvedValue({ items: [paused] });
  api.get.mockResolvedValue(paused);
  api.webhooks.mockResolvedValue({ items: [{ id: 'owned', name: 'Mine', disabled: false }] });
  render(<RuleManager workspace='w' database='d' caps={{ ...extended, workspaceWebhookPolicy: true }} />);
  expect((await screen.findByRole('alert')).textContent).toContain(webhookPolicyError);
  fireEvent.click(screen.getByText('Try again'));
  await screen.findByRole('alert');
  expect(api.workspaceWebhookPolicy).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText('Existing'));
  await screen.findByLabelText('Action');
  expect(screen.getAllByRole('alert')).toHaveLength(2);
  expect(screen.queryByText(webhooksOff)).toBeNull();
  api.workspaceWebhookPolicy.mockResolvedValue({ disable_automation_webhooks: false });
  fireEvent.click(within(screen.getByRole('group', { name: 'Action 1' })).getByText('Try again'));
  await screen.findByRole('option', { name: 'Mine' });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByLabelText('Enabled').disabled).toBe(false);
  fireEvent.click(screen.getByText('Cancel'));
  expect(screen.getByRole('switch').disabled).toBe(false);
});

test('a form that is still reading the webhook setting does not call webhooks forbidden', () => {
  const saved = { ...rule, actions: [{ type: 'webhook', endpoint_id: 'owned', message: 'Ready' }] };

  api.workspaceWebhookPolicy.mockReturnValue(new Promise(() => undefined));
  render(
    <RuleForm
      workspace='w'
      database='d'
      caps={{ ...extended, workspaceWebhookPolicy: true }}
      id={rule.id}
      fields={[]}
      base={saved}
      back={jest.fn()}
      saved={jest.fn()}
      copyFilters={() => []}
    />
  );
  const step = within(screen.getByRole('group', { name: 'Action 1' }));

  expect(step.getByText('Loading…')).toBeTruthy();
  expect(step.queryByText(strings.databaseAutomation.webhooksOff)).toBeNull();
});

const row = 'e5e8c286-c7c7-4c44-8e15-12f6e4987004';
const webhookAction = { type: 'webhook', endpoint_id: 'owned', message: 'Ready' };

test.each([false, true])(
  'the list can copy and turn on an automation with a webhook unless the workspace forbids webhooks (%s)',
  async (forbidden) => {
    api.workspaceWebhookPolicy.mockResolvedValue({ disable_automation_webhooks: forbidden });
    api.list.mockResolvedValue({ items: [{ ...rule, enabled: false, actions: [webhookAction] }] });
    render(<RuleManager workspace='w' database='d' caps={{ ...extended, workspaceWebhookPolicy: true }} />);
    const toggle = await screen.findByRole('switch');

    await act(async () => {
      await api.workspaceWebhookPolicy.mock.results[0].value;
    });
    expect(toggle.disabled).toBe(forbidden);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Options for Existing' }), { key: 'Enter' });
    await screen.findByRole('menuitem', { name: strings.databaseAutomation.history });
    expect(!!screen.queryByRole('menuitem', { name: strings.databaseAutomation.duplicate })).toBe(!forbidden);
  }
);

test.each([undefined, { ...rule, enabled: false, actions: [webhookAction] }])(
  'an automation with a webhook cannot be created or turned on in the form once the workspace forbids webhooks (%#)',
  async (base) => {
    const text = strings.databaseAutomation;

    api.webhooks.mockResolvedValue({ items: [{ id: 'owned', name: 'Inventory', disabled: false }] });
    const form = (allowed: boolean) => (
      <RuleForm
        workspace='w'
        database='d'
        id='rule'
        base={base}
        activate
        fields={[]}
        caps={extended}
        workspaceWebhookPolicy={{ state: allowed ? 'allowed' : 'off', retry: jest.fn() }}
        copyFilters={() => []}
        back={jest.fn()}
        saved={jest.fn()}
      />
    );
    const { rerender } = render(form(true));

    if (!base) {
      fireEvent.change(screen.getByLabelText(text.action), { target: { value: 'webhook' } });
      await screen.findByRole('option', { name: 'Inventory' });
      fireEvent.change(screen.getByLabelText(text.endpoint), { target: { value: 'owned' } });
      fireEvent.change(screen.getByLabelText(/message$/i), { target: { value: 'Ready' } });
    }

    await screen.findByRole('option', { name: 'Inventory' });
    expect(screen.getByText(text.save).disabled).toBe(false);
    rerender(form(false));
    expect(screen.getByText(text.save).disabled).toBe(true);
  }
);

test('only owners can invoke manual rules and manage database calendars, but row editors can schedule', async () => {
  const mine = { ...rule, trigger: { type: 'manual' }, owner_uid: '52' };
  const shared = { ...mine, id: 'other', name: 'Team rule', owner_uid: '53' };
  const calendars = [mine, shared].map((r) => ({
    ...r,
    id: r.id + '-weekly',
    name: r.name + ' weekly',
    trigger: { type: 'scheduled' },
  }));

  api.list.mockResolvedValue({ items: [mine, shared, ...calendars] });
  const ui = fullManager();

  await screen.findByText('Team rule');
  expect(screen.getAllByRole('button', { name: /^Options for / })).toHaveLength(4);
  expect(screen.getAllByText('Run now')).toHaveLength(1);
  expect(screen.getAllByText('Schedule')).toHaveLength(1);
  ui.rerender(<RuleManager workspace='w' database='d' viewerUid='52' rowScope={row} caps={extended} />);
  await screen.findByText('Team rule');
  expect(screen.getAllByText('Run now')).toHaveLength(1);
  expect(screen.getAllByText('Schedule')).toHaveLength(2);
  fireEvent.click(screen.getByText('Run now'));
  expect(screen.getByLabelText('Row').value).toBe(row);
  expect(usePublishedRowOrders).not.toHaveBeenCalled();
});

test('a row picker limits the suggestions without dropping a match beyond the initial window', async () => {
  api.list.mockResolvedValue({ items: [{ ...rule, trigger: { type: 'manual' } }] });
  jest.mocked(usePublishedRowOrders).mockReturnValue({
    published: true,
    rows: [...Array.from({ length: 150 }, (_, i) => ({ id: 'a' + i, height: 36 })), { id: row, height: 36 }],
  });
  fullManager();
  fireEvent.click(await screen.findByText('Run now'));
  fireEvent.focus(screen.getByLabelText('Row'));
  expect(screen.getAllByRole('option')).toHaveLength(50);
  fireEvent.change(screen.getByLabelText('Row'), { target: { value: row.toUpperCase() } });
  expect(screen.getByLabelText('Row').getAttribute('data-row-id')).toBe(row);
  expect(screen.queryByRole('listbox')).toBeNull();
});

test('manual invocation retries ambiguous requests with the same key and revision', async () => {
  api.list.mockResolvedValue({ items: [{ ...rule, trigger: { type: 'manual' } }] });
  api.run
    .mockRejectedValueOnce(new Error('network'))
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce('the-run');
  fullManager();
  fireEvent.click(await screen.findByText('Run now'));
  fireEvent.change(screen.getByLabelText('Row'), { target: { value: row } });
  fireEvent.click(screen.getByText('Run now'));
  await screen.findByRole('alert');
  fireEvent.change(screen.getByLabelText('Row'), { target: { value: 'c9469022-17d5-4f12-9397-61814e159329' } });
  fireEvent.click(screen.getByText('Run now'));
  await screen.findByRole('alert');
  fireEvent.change(screen.getByLabelText('Row'), { target: { value: row } });
  fireEvent.click(screen.getByText('Run now'));
  await screen.findByText('Run queued.');
  expect(api.run.mock.calls[0]).toEqual(['w', 'd', 'rule', 5, row, expect.any(String)]);
  expect(api.run.mock.calls[1][5]).not.toEqual(api.run.mock.calls[0][5]);
  expect(api.run.mock.calls[2]).toEqual(api.run.mock.calls[0]);
});

test('a row menu runs only enabled manual rules owned by the current member and binds retries to the open row', async () => {
  const owner = '9007199254740993';
  const raw = JSON.stringify({
    items: [
      { ...rule, name: 'Own "owner_uid":123', owner_uid: 'OWNER', trigger: { type: 'manual' } },
      { ...rule, id: 'other', name: 'Other member', owner_uid: 'OTHER', trigger: { type: 'manual' } },
      { ...rule, id: 'disabled', name: 'Paused', owner_uid: 'OWNER', enabled: false, trigger: { type: 'manual' } },
      { ...rule, id: 'scheduled', name: 'Automatic', owner_uid: 'OWNER', trigger: { type: 'scheduled' } },
    ],
  })
    .replace(/"OWNER"/g, owner)
    .replace(/"OTHER"/g, '9007199254740992');

  api.list.mockResolvedValue(parseRuleList(raw) as { items: DatabaseRule[] });
  api.run.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce('run');
  jest
    .mocked(useCurrentUserOptional)
    .mockReturnValue({ attributionUid: owner } as ReturnType<typeof useCurrentUserOptional>);
  jest
    .mocked(useUserWorkspaceInfoOptional)
    .mockReturnValue({ workspaces: [{ id: 'w', role: Role.Member }] } as ReturnType<
      typeof useUserWorkspaceInfoOptional
    >);
  const info = {
    status: 'ready',
    info: {
      enable_database_automations: true,
      database_automation_triggers: ['manual'],
      database_automation_actions: ['notify'],
    },
  } as ReturnType<typeof getServerInfoSnapshot>;

  jest.mocked(getServerInfoSnapshot).mockReturnValue(info);
  const prepare = jest.fn().mockResolvedValue(true);

  render(
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
      <DropdownMenuContent>
        <AutomationButton rowId={row} prepare={prepare} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const item = await screen.findByRole('menuitem', { name: 'Run now' });

  await act(async () => {
    fireEvent.click(item);
  });
  const available = await screen.findByRole('button', { name: 'Own "owner_uid":123' }, { timeout: 5000 });

  expect(screen.queryByText('Other member')).toBeNull();
  expect(screen.queryByText('Paused')).toBeNull();
  expect(screen.queryByText('Automatic')).toBeNull();
  expect(screen.queryByText('New automation')).toBeNull();
  expect(prepare).toHaveBeenCalledTimes(1);
  fireEvent.click(available);
  const rowInput = screen.getByLabelText('Row');

  expect(rowInput.readOnly).toBe(true);
  expect(rowInput.value).toEqual(row);
  fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
  await screen.findByText('Run queued.');
  expect(api.run.mock.calls[0]).toEqual(['w', 'd', 'rule', 5, row, expect.any(String)]);
  expect(api.run.mock.calls[1]).toEqual(api.run.mock.calls[0]);
});

function signInGuest() {
  jest
    .mocked(useCurrentUserOptional)
    .mockReturnValue({ uuid: 'guest', attributionUid: '5' } as ReturnType<typeof useCurrentUserOptional>);
  jest
    .mocked(useUserWorkspaceInfoOptional)
    .mockReturnValue({ workspaces: [{ id: 'w', role: Role.Guest }] } as ReturnType<typeof useUserWorkspaceInfoOptional>);
  jest.mocked(getServerInfoSnapshot).mockReturnValue({
    status: 'ready',
    info: {
      enable_database_automations: true,
      database_automation_triggers: ['row_created', 'manual'],
      database_automation_actions: ['notify'],
      database_automation_scope_features: ['row_scoped_v1'],
    },
  } as ReturnType<typeof getServerInfoSnapshot>);
}

test('whoever may only read a row gets no automations entry and sends no request for it', () => {
  signInGuest();
  mockContext = { readOnly: true, canWrite: false };
  render(<AutomationButton rowId={row} standaloneRow />);
  expect(screen.queryByText('Automations for this row')).toBeNull();
  expect(api.list).not.toHaveBeenCalled();
});

test('a guest who may edit a row opens its automations at once, also on a locked page', async () => {
  signInGuest();
  mockContext = { readOnly: true, canWrite: true };
  const mine = { ...rule, trigger: { type: 'manual' }, owner_uid: '5' };
  const shared = { ...mine, id: 'other', name: 'Other owner', owner_uid: '6' };

  api.list.mockImplementation(async (_workspace, _database, _signal, target) => {
    if (target === row) return { items: [mine, shared] };
    throw Error('Row access denied');
  });
  api.get.mockResolvedValue(mine);
  render(<AutomationButton rowId={row} standaloneRow />);
  const entry = screen.getByRole('button', { name: 'Automations for this row' });

  expect(api.list).not.toHaveBeenCalled();
  fireEvent.click(entry);
  await screen.findByText('Other owner');
  expect(screen.getAllByRole('button', { name: 'Run now' })).toHaveLength(1);
  fireEvent.click(screen.getByText('Existing'));
  await screen.findByLabelText('Name');
  expect(api.get).toHaveBeenCalledWith('w', 'd', 'rule', expect.anything(), row);
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'For this row' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, { name: 'For this row' }, row));
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Scoped creation' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.create).toHaveBeenCalledWith(
      'w',
      'd',
      expect.any(String),
      expect.objectContaining({ name: 'Scoped creation' }),
      row
    )
  );
  fireEvent.click(await screen.findByText('Existing'));
  fireEvent.click(await screen.findByText('Delete'));
  fireEvent.click(screen.getByText('Delete'));
  await waitFor(() => expect(api.remove).toHaveBeenCalledWith('w', 'd', 'rule', 5, row));
  expect(api.list.mock.calls.every((args) => args[3] === row)).toBe(true);
});

test('a draft for a row stays when its author may no longer edit the row', async () => {
  signInGuest();
  const ui = render(<AutomationButton rowId={row} standaloneRow />);

  fireEvent.click(screen.getByRole('button', { name: 'Automations for this row' }));
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'My draft' } });
  mockContext = { readOnly: true, canWrite: false };
  ui.rerender(<AutomationButton rowId={row} standaloneRow />);
  expect(screen.getByDisplayValue('My draft')).toBeTruthy();
});

test.each(['Escape', 'Close'])(
  'the entries of a row menu never move, and %s closes the menu together with the dialog',
  async (way) => {
    signInGuest();
    render(
      <RowActionsMenu rowId={row}>
        <AutomationButton rowId={row} />
        <DropdownMenuItem>Duplicate</DropdownMenuItem>
      </RowActionsMenu>
    );
    const trigger = screen.getByRole('button', { name: 'More row actions' });

    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Automations for this row',
      'Duplicate',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Automations for this row' }));
    await screen.findByText('Existing');
    const dialog = screen.getByRole('dialog', { name: 'Automations for this row' });

    if (way === 'Escape') fireEvent.keyDown(dialog, { key: 'Escape' });
    else fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('menu')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(document.body.style.pointerEvents).toBe('');
  }
);

test('scheduled notifications require explicit recipients on switching triggers and adding steps', async () => {
  api.create.mockResolvedValue(rule);
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Weekly review' } });
  fireEvent.change(screen.getByLabelText('When'), { target: { value: 'scheduled' } });
  expect(screen.queryByLabelText('Notify the person who made the change')).toBeNull();
  expect(screen.getByText('Save').disabled).toBe(true);
  const selectMember = (index: number) => {
    const picker = screen.getAllByLabelText('Workspace members')[index];

    within(picker).getByText('Morgan').selected = true;
    fireEvent.change(picker);
  };

  selectMember(0);
  expect(screen.getByText('Save').disabled).toBe(false);
  fireEvent.click(screen.getByText('Add action'));
  expect(screen.getByText('Save').disabled).toBe(true);
  fireEvent.change(screen.getAllByLabelText('Action')[1], { target: { value: 'set_property' } });
  fireEvent.change(screen.getAllByLabelText('Action')[1], { target: { value: 'notify' } });
  expect(screen.getByText('Save').disabled).toBe(true);
  selectMember(1);
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  const notification = { type: 'notify', notify_actor: false, user_ids: ['825119c1-c9e1-4bcd-b54c-b31ba43ee9de'] };

  expect(api.create.mock.calls[0][3].actions).toEqual([notification, notification]);
  expect(validRule({ ...rule, trigger: { type: 'scheduled' } })).toBe(false);
});

test('a calendar loads its current revision and saves local wall time, frequency and timezone', async () => {
  const scheduled = { ...rule, trigger: { type: 'scheduled' } };
  const base = {
    row_id: row,
    revision: 7,
    local_time: '09:00:00',
    starts_on: '2026-03-01',
    ends_on: '2027-03-01',
    timezone: 'Europe/Paris',
    frequency: 'monthly' as const,
    next_due_at: null,
  };

  api.list.mockResolvedValue({ items: [scheduled] });
  api.get.mockResolvedValue({ ...scheduled, revision: base.revision });
  api.getSchedule.mockResolvedValue(base);
  api.putSchedule.mockResolvedValue({ ...base, revision: 8 });
  fullManager();
  fireEvent.click(await screen.findByText('Schedule'));
  await screen.findByDisplayValue('Europe/Paris');
  expect(screen.queryByLabelText('Repeat interval')).toBeNull();
  fireEvent.change(screen.getByLabelText('Repeat'), { target: { value: 'weekly' } });
  fireEvent.change(screen.getByLabelText('Local time'), { target: { value: '10:30' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.putSchedule).toHaveBeenCalledWith('w', 'd', 'rule', 7, {
      row_id: row,
      frequency: 'weekly',
      starts_on: '2026-03-01',
      ends_on: '2027-03-01',
      local_time: '10:30:00',
      timezone: 'Europe/Paris',
    })
  );
});

test.each([false, true])(
  'only a capable editor can replace an existing custom calendar with a simple one (%s)',
  async (customRecurrence) => {
    const scheduled = { ...rule, actions: [{ type: 'notify', user_ids: [row] }], trigger: { type: 'scheduled' } };
    const base = {
      revision: 6,
      frequency: 'weekly' as const,
      interval: 1,
      weekdays: [3],
      starts_on: '2026-11-18',
      local_time: '08:00:00',
      timezone: 'UTC',
      next_due_at: null,
    };

    api.list.mockResolvedValue({ items: [scheduled] });
    api.get.mockResolvedValue({ ...scheduled, revision: base.revision });
    api.getSchedule.mockResolvedValue(base);
    api.putSchedule.mockResolvedValue({ ...base, revision: 7 });
    render(<RuleManager workspace='w' database='d' viewerUid='52' caps={{ ...extended, customRecurrence }} />);
    fireEvent.click(await screen.findByText('Schedule'));
    if (!customRecurrence) {
      await screen.findByRole('alert');
      expect(screen.getByText('Save').disabled).toBe(true);
      expect(api.putSchedule).not.toHaveBeenCalled();
      return;
    }

    await screen.findByLabelText('Weekdays');
    await waitFor(() => expect(screen.getByLabelText('Repeat').value).toBe('weekly'));
    fireEvent.change(screen.getByLabelText('Repeat'), { target: { value: 'daily' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(api.putSchedule).toHaveBeenCalledWith(
        'w',
        'd',
        'rule',
        6,
        expect.objectContaining({ frequency: 'daily', interval: 1, replace_custom_recurrence: true })
      )
    );
  }
);

test.each([true, false])('calendar uses the fresh server row requirement (%s) through Save', async (required) => {
  const scheduled = {
    ...rule,
    trigger: { type: 'scheduled' },
    actions: [{ type: required ? 'create_row' : 'set_property' }],
  };
  const state: ScheduleState = {
    frequency: 'daily',
    local_time: '09:00:00',
    timezone: 'UTC',
    starts_on: '2026-11-18',
    revision: 6,
    next_due_at: null,
  };

  api.list.mockResolvedValue({ items: [{ ...scheduled, requires_source_row: !required }] });
  api.get.mockResolvedValue({ ...scheduled, revision: 6, requires_source_row: required });
  api.getSchedule.mockResolvedValue(state);
  api.putSchedule.mockResolvedValue(state);
  fullManager();
  fireEvent.click(await screen.findByText('Schedule'));
  await screen.findByDisplayValue(state.starts_on);
  const rowInput = screen.getByLabelText(required ? 'Row' : 'Row (optional)');

  expect(rowInput.required).toBe(required);
  if (required) {
    expect(screen.getByText('Save').disabled).toBe(true);
    fireEvent.submit(screen.getByText('Save').closest('form')!);
    expect(api.putSchedule).not.toHaveBeenCalled();
    fireEvent.change(rowInput, { target: { value: '00000000-0000-0000-0000-000000000000' } });
    expect(screen.getByText('Save').disabled).toBe(true);
    fireEvent.change(rowInput, { target: { value: row } });
  }

  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.putSchedule).toHaveBeenCalledWith(
      'w',
      'd',
      'rule',
      6,
      expect.objectContaining({ row_id: required ? row : undefined })
    )
  );
});

test('calendar reloads a concurrently edited rule before saving its new row requirement', async () => {
  const scheduled = { ...rule, trigger: { type: 'scheduled' }, requires_source_row: false };
  const state: ScheduleState = {
    frequency: 'daily',
    local_time: '09:00:00',
    timezone: 'UTC',
    starts_on: '2026-11-18',
    revision: 6,
    next_due_at: null,
  };

  api.list.mockResolvedValue({ items: [scheduled] });
  api.get.mockResolvedValueOnce(scheduled).mockResolvedValue({ ...scheduled, revision: 6, requires_source_row: true });
  api.getSchedule.mockResolvedValue(state);
  fullManager();
  fireEvent.click(await screen.findByText('Schedule'));
  fireEvent.click(await screen.findByText('Reload saved version'));
  await screen.findByDisplayValue(state.starts_on);
  expect(screen.getByLabelText('Row').required).toBe(true);
  expect(screen.getByText('Save').disabled).toBe(true);
  expect(api.putSchedule).not.toHaveBeenCalled();
});

test('older calendars distinguish source fields and row IDs from row-independent actions, filters and formulas', () => {
  const fieldText = { parts: [{ type: 'field' as const, field_id: 'title' }] };
  const check = (action: RuleAction, conditions: unknown[] = []) =>
    scheduleRequiresSourceRow({ ...rule, actions: [action], conditions, trigger: { type: 'scheduled' } });
  const define = (value: PropertyValue) => check({ type: 'define_variable', value });
  const literal = { kind: 'number', value: 1 };
  const nested = (value: PropertyValue): PropertyValue => ({
    kind: 'formula',
    value: { operator: 'add', left: literal, right: value },
  });

  expect(check({ type: 'create_row' }, [{}])).toBe(true);
  for (const action of [
    { type: 'set_property' },
    { type: 'webhook_properties' },
    { type: 'notify', notify_actor: true },
    { type: 'notify', person_field_ids: ['owner'] },
    { type: 'notify', message_template: fieldText },
    { type: 'edit_row', row: { type: 'trigger' as const } },
    { type: 'create_row', properties: [{ field_id: 'dest', value: nested({ kind: 'field', field_id: 'source' }) }] },
    { type: 'edit_row', properties: [{ field_id: 'dest', value: { kind: 'template', parts: fieldText.parts } }] },
    { type: 'webhook', message: fieldText },
    { type: 'slack', message: fieldText },
    { type: 'email', subject: fieldText },
    { type: 'connected_email', to: [fieldText] },
    { type: 'addressed_email', sender_name: fieldText },
    { type: 'addressed_email', bcc: [fieldText] },
    { type: 'member_addressed_email', reply_to: { type: 'person_field' as const, field_id: 'owner' } },
    { type: 'member_addressed_email', cc: [{ type: 'address' as const, value: fieldText }] },
  ])
    expect(check(action)).toBe(true);
  for (const expression of ['prop("title")', 'if(false, id(), "x")', 'bad(']) {
    expect(define(nested({ kind: 'expression', expression }))).toBe(true);
  }

  for (const expression of ['now()', '"prop() and id() are literals"', 'if(true, 1, 2)']) {
    expect(define(nested({ kind: 'expression', expression }))).toBe(false);
  }

  const targets: TargetRow[] = [
    { type: 'step', action_index: 0 },
    { type: 'id', row_id: row },
    { type: 'matching', conditions: [{}] },
  ];

  for (const target of targets) {
    expect(check({ type: 'edit_row', row: target, properties: [{ field_id: 'dest', value: literal }] })).toBe(false);
  }

  expect(check({ type: 'notify', user_ids: [row] })).toBe(false);
  expect(check({ type: 'future_action' })).toBe(true);
  expect(check({ type: 'member_addressed_email', to: [{ type: 'workspace_user', user_id: row }] })).toBe(false);
});

test('selected webhook properties require a live source row for triggers and schedules', async () => {
  const webhook = { type: 'webhook_properties', endpoint_id: 'ep', message: 'Info', property_ids: ['field'] };
  const scheduled = { ...rule, actions: [webhook], trigger: { type: 'scheduled' } };
  const calendar = {
    revision: 6,
    frequency: 'daily' as const,
    starts_on: '2026-11-18',
    local_time: '08:00:00',
    timezone: 'UTC',
    next_due_at: null,
  };

  expect(validRule({ ...scheduled, trigger: { type: 'row_deleted' } })).toBe(false);
  expect(
    validRule({
      ...scheduled,
      trigger: { type: 'row_events', match: 'any', triggers: [{ type: 'row_deleted' }, { type: 'row_created' }] },
    })
  ).toBe(false);
  expect(validRule({ ...scheduled, trigger: { type: 'manual' } })).toBe(true);
  api.list.mockResolvedValue({ items: [scheduled] });
  api.get.mockResolvedValue({ ...scheduled, revision: calendar.revision });
  api.getSchedule.mockResolvedValue(calendar);
  api.putSchedule.mockResolvedValue(calendar);
  fullManager();
  fireEvent.click(await screen.findByText('Schedule'));
  const input = await screen.findByLabelText('Row');

  await screen.findByDisplayValue(calendar.starts_on);
  expect(screen.getByText('Save').disabled).toBe(true);
  fireEvent.change(input, { target: { value: row } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.putSchedule).toHaveBeenCalledWith('w', 'd', 'rule', 6, expect.objectContaining({ row_id: row }))
  );
});

test('custom calendars keep their anchor and selected ISO weekdays and clear weekdays on a yearly switch', async () => {
  const scheduled = { ...rule, actions: [{ type: 'notify', user_ids: [row] }], trigger: { type: 'scheduled' } };
  const base = {
    revision: 7,
    starts_on: '2026-11-18',
    local_time: '09:00:00',
    timezone: 'Europe/Paris',
    frequency: 'weekly' as const,
    interval: 2,
    weekdays: [1, 5],
    next_due_at: null,
  };

  api.list.mockResolvedValue({ items: [scheduled] });
  api.get.mockResolvedValue({ ...scheduled, revision: base.revision });
  api.getSchedule.mockResolvedValue(base);
  api.putSchedule.mockResolvedValue(base);
  render(<RuleManager workspace='w' database='d' viewerUid='52' caps={{ ...extended, customRecurrence: true }} />);
  fireEvent.click(await screen.findByText('Schedule'));
  await waitFor(() => expect(screen.getByLabelText('Repeat interval').value).toBe('2'));
  expect(Array.from(screen.getByLabelText('Weekdays').selectedOptions, (o) => o.value)).toEqual(['1', '5']);
  fireEvent.change(screen.getByLabelText('Repeat interval'), { target: { value: '1000' } });
  expect(screen.getByText('Save').disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Repeat interval'), { target: { value: '3' } });
  fireEvent.change(screen.getByLabelText('Repeat'), { target: { value: 'yearly' } });
  expect(screen.queryByLabelText('Weekdays')).toBeNull();
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.putSchedule).toHaveBeenCalledWith(
      'w',
      'd',
      'rule',
      7,
      expect.objectContaining({ frequency: 'yearly', interval: 3, starts_on: '2026-11-18', weekdays: undefined })
    )
  );
});

test('duplicate retries the disabled scheduled copy under the same ID and never copies runtime or actor data', async () => {
  const original = { ...rule, trigger: { type: 'scheduled' } };
  const calendar = {
    revision: 5,
    frequency: 'weekly' as const,
    starts_on: '2026-11-18',
    local_time: '09:00:00',
    timezone: 'UTC',
    next_due_at: null,
  };

  api.list.mockResolvedValue({ items: [original] });
  api.get.mockResolvedValue(original);
  api.create.mockImplementation(async (_w, _d, id, data) => ({ ...rule, ...data, id, revision: 1 }));
  api.getSchedule.mockImplementation(async (_w, _d, id) => {
    if (id === original.id) return calendar;
    throw Object.assign(new Error('Missing schedule'), { code: -2 });
  });
  api.putSchedule.mockRejectedValueOnce(Error('network')).mockResolvedValue({ ...calendar, revision: 2 });
  fullManager();
  await chooseRuleOption('Duplicate');
  await screen.findByRole('alert');
  await chooseRuleOption('Duplicate');
  await waitFor(() => expect(api.putSchedule).toHaveBeenCalledTimes(2));
  const [[, , id, draft], [, , retryId, retryDraft]] = api.create.mock.calls;

  expect(id).toEqual(retryId);
  expect(id).not.toEqual(original.id);
  expect(retryDraft).toEqual(draft);
  expect(draft).toEqual({
    name: 'Copy of Existing',
    enabled: false,
    conditions: original.conditions,
    timezone: original.timezone,
    actions: original.actions,
    trigger: original.trigger,
  });
  expect(api.putSchedule.mock.calls[0]).toEqual([
    'w',
    'd',
    id,
    1,
    expect.objectContaining({ frequency: 'weekly', starts_on: '2026-11-18' }),
  ]);
  expect(api.putSchedule.mock.calls[1]).toEqual(api.putSchedule.mock.calls[0]);
});

test('no copy is made when the automation changed before its schedule was read', async () => {
  const original = { ...rule, trigger: { type: 'scheduled' } };

  api.list.mockResolvedValue({ items: [original] });
  api.get.mockResolvedValue(original);
  api.getSchedule.mockResolvedValue({
    revision: 6,
    frequency: 'weekly',
    starts_on: '2026-11-18',
    local_time: '09:00:00',
    timezone: 'UTC',
    next_due_at: '2026-11-25T09:00:00Z',
  });
  fullManager();
  await chooseRuleOption(strings.databaseAutomation.duplicate);
  await screen.findByRole('alert');
  expect(api.create).not.toHaveBeenCalled();
});

test('a new automation starts in the time zone of the browser', async () => {
  const text = strings.databaseAutomation;

  api.create.mockResolvedValue(rule);
  manager();
  const create = await screen.findByText(text.create);
  const Format = Intl.DateTimeFormat;
  const browser = jest
    .spyOn(Intl, 'DateTimeFormat')
    .mockImplementation((locale, options) => new Format(locale, { timeZone: 'Asia/Tokyo', ...options }));

  fireEvent.click(create);
  browser.mockRestore();
  fireEvent.click(screen.getByText(text.save));
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  expect(api.create.mock.calls[0][3].timezone).toBe('Asia/Tokyo');
});

test('a Duplicate that is repeated after an edit of the original copies the new content', async () => {
  const edited = { ...rule, name: 'Edited', revision: 6 };

  api.list.mockResolvedValueOnce({ items: [rule] }).mockResolvedValue({ items: [edited] });
  api.get.mockResolvedValueOnce(rule).mockResolvedValue(edited);
  api.create.mockRejectedValueOnce(new Error('Response lost')).mockResolvedValue(rule);
  manager();
  await chooseRuleOption('Duplicate');
  await chooseRuleOption('Duplicate', 'Edited');
  await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
  expect(api.create.mock.calls.map((call) => call[3].name)).toEqual(['Copy of Existing', 'Copy of Edited']);
  expect(new Set(api.create.mock.calls.map((call) => call[2])).size).toBe(2);
});
test.each(['deleted', 'edited', 'given a schedule'])(
  'an unfinished copy is shown, and once it is %s Duplicate makes a new one',
  async (change) => {
    const original = { ...rule, trigger: { type: 'scheduled' } };
    const calendar = { frequency: 'daily' as const, starts_on: '2026-11-18', local_time: '09:00:00', timezone: 'UTC' };
    let items: DatabaseRule[] = [original];

    api.list.mockImplementation(async () => ({ items }));
    api.get.mockImplementation(async (_w, _d, id) => items.find((item) => item.id === id)!);
    api.getSchedule.mockImplementation(async (_w, _d, id) =>
      id === original.id ? { ...calendar, revision: 5 } : Promise.reject({ code: -2 })
    );
    api.create.mockImplementation(async (_w, _d, id, data) => {
      const copy = { ...original, ...data, id, revision: 1 };

      items = [...items, copy];
      return copy;
    });
    api.putSchedule.mockRejectedValueOnce(new Error('Response lost')).mockResolvedValue({ ...calendar, revision: 2 });
    api.remove.mockImplementation(async (_w, _d, id) => {
      items = items.filter((item) => item.id !== id);
    });
    fullManager();
    await chooseRuleOption('Duplicate');
    await screen.findByText('Copy of Existing');
    if (change === 'deleted') {
      await chooseRuleOption('Delete', 'Copy of Existing');
      fireEvent.click(screen.getByText('Delete'));
    } else if (change === 'edited') {
      fireEvent.click(screen.getByText('Copy of Existing'));
      fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'My copy' } });
      fireEvent.click(screen.getByText('Save'));
    } else {
      fireEvent.click(screen.getAllByText('Schedule')[1]);
      fireEvent.click(await screen.findByText('Back'));
    }

    await chooseRuleOption('Duplicate');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(new Set(api.create.mock.calls.map((call) => call[2])).size).toBe(2);
  }
);
test.each(['Cancel', 'Duplicate'])('a schedule that is over is left out only after a question (%s)', async (answer) => {
  const original = { ...rule, trigger: { type: 'scheduled' } };

  api.list.mockResolvedValue({ items: [original] });
  api.get.mockResolvedValue(original);
  api.getSchedule.mockResolvedValueOnce({
    revision: 5,
    frequency: 'daily',
    starts_on: '2026-01-01',
    ends_on: '2026-03-31',
    local_time: '09:00:00',
    timezone: 'UTC',
    next_due_at: null,
  });
  api.getSchedule.mockRejectedValue({ code: -2 });
  api.create.mockRejectedValueOnce(new Error('Response lost')).mockResolvedValue({ ...original, id: 'copy' });
  fullManager();
  await chooseRuleOption('Duplicate');
  expect((await screen.findByRole('alert')).textContent).toContain('Duplicate without a schedule?');
  expect(api.create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(answer));
  await screen.findByRole('switch');
  if (answer === 'Cancel') {
    expect(api.create).not.toHaveBeenCalled();
    return;
  }

  // The answer holds for the retry too.
  await screen.findByText(/^Could not finish copying the automation/);
  await chooseRuleOption('Duplicate');
  await waitFor(() => expect(api.list).toHaveBeenCalledTimes(3));
  expect(api.create).toHaveBeenCalledTimes(2);
  expect(api.create.mock.calls[1]).toEqual(api.create.mock.calls[0]);
  expect(api.putSchedule).not.toHaveBeenCalled();
});
test('a schedule that the server stopped is copied while it has runs left', async () => {
  const original = { ...rule, trigger: { type: 'scheduled' } };
  const calendar = {
    frequency: 'daily' as const,
    starts_on: '2026-01-01',
    ends_on: '2199-12-31',
    local_time: '09:00:00',
    timezone: 'UTC',
  };

  api.list.mockResolvedValue({ items: [original] });
  api.get.mockResolvedValue(original);
  api.getSchedule.mockResolvedValueOnce({ ...calendar, revision: 5, next_due_at: null });
  api.getSchedule.mockRejectedValue({ code: -2 });
  api.create.mockResolvedValue({ ...original, id: 'copy', revision: 1 });
  api.putSchedule.mockResolvedValue({ ...calendar, revision: 2 });
  fullManager();
  await chooseRuleOption('Duplicate');
  await waitFor(() => expect(api.putSchedule).toHaveBeenCalled());
  expect(api.putSchedule.mock.calls[0]).toEqual(['w', 'd', 'copy', 1, expect.objectContaining(calendar)]);
});
test('the first calendar can be saved after the API returns record not found', async () => {
  const scheduled = { ...rule, actions: [{ type: 'notify', user_ids: [row] }], trigger: { type: 'scheduled' } };

  api.list.mockResolvedValue({ items: [scheduled] });
  api.get.mockResolvedValue(scheduled);
  api.getSchedule.mockRejectedValue({ code: -2 });
  api.putSchedule.mockResolvedValue({
    revision: 6,
    frequency: 'daily',
    starts_on: '2026-12-01',
    local_time: '09:00:00',
    timezone: 'UTC',
    next_due_at: null,
  });
  fullManager();
  fireEvent.click(await screen.findByText('Schedule'));
  await waitFor(() => expect(screen.getByLabelText('Row (optional)').closest('fieldset')?.disabled).toBe(false));
  fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-12-01' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.putSchedule).toHaveBeenCalledWith(
      'w',
      'd',
      'rule',
      5,
      expect.objectContaining({ row_id: undefined, starts_on: '2026-12-01', frequency: 'daily', timezone: 'UTC' })
    )
  );
});

test('edits earlier variables and destination fields without changing a step result or a template', async () => {
  const actions: RuleAction[] = [
    { type: 'define_variable', name: 'label', value: { kind: 'text', value: 'before' } },
    {
      type: 'create_row',
      database_id: 'target',
      view_id: 'view',
      properties: [{ field_id: 'title', value: { kind: 'variable', name: 'label' } }],
    },
    {
      type: 'edit_row',
      database_id: 'target',
      row: { type: 'step', action_index: 1 },
      properties: [
        {
          field_id: 'title',
          value: {
            kind: 'template',
            parts: [
              { type: 'text', value: 'Updated ' },
              { type: 'step_row_id', action_index: 1 },
            ],
          },
        },
      ],
    },
    {
      type: 'email',
      recipient_id: '8c313732-df09-445c-b6d1-21fff973252b',
      subject: 'Updated',
      message: { parts: [{ type: 'variable', name: 'label' }] },
    },
  ];
  const saved = { ...rule, actions };

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  api.databases.mockResolvedValue({
    databases: [{ database_id: 'target', views: [{ view_id: 'view', name: 'Tasks' }] }],
    has_more: false,
  });
  api.fields.mockResolvedValue([{ id: 'title', name: 'Title', field_type_id: 0 }]);
  api.patch.mockResolvedValue(saved);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  await screen.findByDisplayValue('before');
  fireEvent.change(screen.getByDisplayValue('before'), { target: { value: 'after' } });
  await screen.findAllByDisplayValue('Title');
  expect(screen.getByDisplayValue('Avery')).toBeTruthy();
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, {
      actions: [{ ...actions[0], value: { kind: 'text', value: 'after' } }, ...actions.slice(1)],
    })
  );
  const reordered = reorderActions(actions, [actions[1], actions[0], actions[2], actions[3]]);

  expect(reordered[2].row).toEqual({ type: 'step', action_index: 0 });
  expect(reordered[2].properties?.[0].value.parts?.[1]).toEqual({ type: 'step_row_id', action_index: 0 });
  expect(validRule({ ...saved, actions: reordered })).toBe(false);
});

test('webhook property actions store selected IDs and write-only headers stay with endpoint registration', async () => {
  const endpoint = { id: 'owned', name: 'Review webhook', disabled: false };

  api.webhooks.mockResolvedValue({ items: [endpoint] });
  api.createWebhook.mockResolvedValue({ endpoint, signing_secret: 'signing-key' });
  api.create.mockResolvedValue(rule);
  const info = {
    enable_database_automations: true,
    database_automation_triggers: ['row_created'],
    database_automation_actions: ['webhook', 'webhook_properties'],
  };

  expect(ruleCapabilities(info as ServerInfo).actions).toEqual(['webhook']);
  expect(ruleCapabilities(info as ServerInfo).webhookReceipts).toBe(false);
  expect(
    ruleCapabilities({ ...info, database_automation_webhook_features: ['endpoint_receipts_v1'] } as ServerInfo)
      .webhookReceipts
  ).toBe(true);
  const server = ruleCapabilities({
    ...info,
    database_automation_webhook_features: ['headers_v1', 'selected_properties_v1'],
  } as ServerInfo);

  render(<RuleManager workspace='w' database='d' caps={server} />);
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Publish review' } });
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'webhook_properties' } });
  fireEvent.click(screen.getByText('Register endpoint'));
  const names = screen.getAllByLabelText('Name');

  fireEvent.change(names[names.length - 1], { target: { value: 'Review webhook' } });
  fireEvent.change(screen.getByLabelText('HTTPS URL'), { target: { value: 'https://example.org/review' } });
  fireEvent.click(screen.getByText('Add header'));
  fireEvent.change(screen.getByLabelText('Header name'), { target: { value: 'Authorization' } });
  const header = screen.getByLabelText('Header value');

  expect(header.type).toBe('password');
  fireEvent.change(header, { target: { value: 'private-fixture' } });
  fireEvent.click(screen.getByText('Confirm'));
  await waitFor(() =>
    expect(api.createWebhook).toHaveBeenCalledWith(
      'w',
      'Review webhook',
      'https://example.org/review',
      {
        Authorization: 'private-fixture',
      },
      undefined
    )
  );
  await waitFor(() => expect(screen.queryByDisplayValue('private-fixture')).toBeNull());
  const property = screen.getByLabelText('Webhook properties');

  property.options[0].selected = true;
  fireEvent.change(property);
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Status' } });
  expect(screen.getByDisplayValue('signing-key')).toBeTruthy();
  expect(screen.getByText('Save').disabled).toBe(true);
  fireEvent.click(screen.getByText('Finish or discard the pending changes in action 1.'));
  const secret = screen.getByRole('group', { name: /^Signing secret \(shown once\) · / });

  await waitFor(() => expect(document.activeElement).toBe(secret));
  within(secret).getByText('Copy the secret now. You can save the automation after you hide it.');
  fireEvent.click(within(secret).getByText('Hide secret'));
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  expect(api.create.mock.calls[0][3].actions).toEqual([
    { type: 'webhook_properties', endpoint_id: 'owned', property_ids: ['state'], message: 'Status' },
  ]);
});

test('webhook selector follows the authorized pages, excludes disabled endpoints, and saves the identifier', async () => {
  api.create.mockResolvedValue(rule);
  api.webhooks
    .mockResolvedValueOnce({ items: [{ id: 'retired', name: 'Old endpoint', disabled: true }], next_cursor: 'cursor' })
    .mockResolvedValueOnce({ items: [{ id: 'approved', name: 'Inventory', disabled: false }] });
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Send status' } });
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'webhook' } });
  const dropdown = screen.getByLabelText('Webhook endpoint');

  await within(dropdown).findByText('Inventory');
  expect(within(dropdown).queryByText('Old endpoint')).toBeNull();
  fireEvent.change(dropdown, { target: { value: 'approved' } });
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Done' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.create.mock.calls[0][3].actions).toEqual([{ type: 'webhook', endpoint_id: 'approved', message: 'Done' }])
  );
});

test('an endpoint that the server turned off is named where it is used and can only be deleted or replaced', async () => {
  const saved = { ...rule, actions: [{ type: 'webhook', endpoint_id: 'gone', message: 'Ready' }] };

  api.get.mockResolvedValue(saved);
  api.list.mockResolvedValue({ items: [saved] });
  api.webhooks.mockResolvedValue({
    items: [
      { id: 'gone', name: 'Old endpoint', disabled: true, key_version: 1 },
      { id: 'approved', name: 'Inventory', disabled: false, key_version: 1 },
    ],
  });
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  const dropdown = await screen.findByLabelText<HTMLSelectElement>('Webhook endpoint');

  expect((await screen.findByRole('alert')).textContent).toBe(strings.databaseAutomation.endpointOff);
  expect(dropdown.selectedOptions[0].text).toBe('Old endpoint');
  expect(screen.getByText<HTMLButtonElement>('Rotate signing secret').disabled).toBe(true);
  expect(screen.getByText<HTMLButtonElement>('Delete endpoint').disabled).toBe(false);
  fireEvent.change(dropdown, { target: { value: 'approved' } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(within(dropdown).queryByText('Old endpoint')).toBeNull();
  expect(screen.getByText<HTMLButtonElement>('Rotate signing secret').disabled).toBe(false);
});

test('a choice that the lists do not know stays visible and is saved as it was', async () => {
  const slack = { type: 'slack', connection_id: 'colleague', channel_id: 'general', message: 'Ready' };
  const write = { type: 'set_property', field_id: 'deleted', value: { kind: 'text', value: 'Done' } };
  const saved: DatabaseRule = {
    ...rule,
    trigger: { type: 'row_updated', field_ids: ['deleted', 'title'] },
    actions: [slack, { type: 'define_variable', name: 'total', value: { kind: 'variable', name: 'gone' } }, write],
  };

  jest.mocked(listConnections).mockResolvedValue([]);
  jest.mocked(queryIntegration).mockRejectedValue(new Error('not your connection'));
  api.get.mockResolvedValue(saved);
  api.patch.mockResolvedValue(saved);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  await waitFor(() => expect(shown('Slack channel')).toEqual(['Saved choice']));
  expect(shown('Slack connection')).toEqual(['Saved choice']);
  expect(shown('Property')).toEqual(['Saved choice']);
  const watched = screen.getByLabelText('Watched properties (leave empty for all)');

  expect(shown('Watched properties (leave empty for all)')).toEqual(['Saved choice', 'Task title']);
  fireEvent.click(within(watched).getByText('Status'));
  // The variable is gone for certain, so the footer leads to it.
  fireEvent.click(screen.getByText('Complete action 2 before saving.'));
  const second = within(screen.getByRole('group', { name: 'Action 2' }));

  await waitFor(() => expect(document.activeElement).toBe(second.getByLabelText('Value source')));
  expect(shown('Value source', second)).toEqual(['Saved choice']);
  expect(shown('Value', second)).toEqual(['Saved choice']);
  fireEvent.click(second.getByText('Remove action'));
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  expect(api.patch.mock.calls[0][4]).toEqual({
    trigger: { type: 'row_updated', field_ids: ['deleted', 'state', 'title'] },
    actions: [slack, write],
  });
});

test('a property that was only picked does not read as saved after it was deleted', async () => {
  const title = { id: 'title', name: 'Title', type: FieldType.RichText };
  const state = { id: 'state', name: 'State', type: FieldType.SingleSelect };
  const lists = (fields: (typeof title)[]) => (
    <>
      <ConditionFields source={false} conditions={[]} fields={fields} change={jest.fn()} />
      <VariableSelectOptions
        workspace='w'
        source='d'
        fields={fields}
        value={{ kind: 'single_select' }}
        change={jest.fn()}
      />
    </>
  );

  api.databases.mockResolvedValue({ databases: [], has_more: false });
  const { rerender } = render(lists([title, state]));

  await act(async () => fireEvent.change(screen.getByLabelText('Target database'), { target: { value: 'd' } }));
  for (const label of ['Condition property', 'Property']) {
    fireEvent.change(screen.getByLabelText(label), { target: { value: 'state' } });
    expect(shown(label)).toEqual(['State']);
  }

  rerender(lists([title]));
  expect(shown('Condition property')).toEqual(['—']);
  expect(shown('Property')).toEqual(['—']);
});

test('a Slack page that cannot be read says so, keeps the saved channel and can be read again', async () => {
  const saved: DatabaseRule = {
    ...rule,
    actions: [{ type: 'slack', connection_id: 'team', channel_id: 'C2', message: 'Ready' }],
  };
  const team = { id: 'team', provider: 'slack', account_identifier: 'Our team', status: 'active', connected_at: 'now' };
  const page = (id: string, name: string, next_cursor = '') => ({
    channels: [{ id, name }],
    response_metadata: { next_cursor },
  });
  let refuse!: () => void;

  jest.mocked(listConnections).mockResolvedValue([team]);
  jest
    .mocked(queryIntegration)
    .mockResolvedValueOnce(page('C1', 'general', 'next'))
    .mockImplementationOnce(() => new Promise((_, reject) => (refuse = () => reject(new Error('rate limited')))))
    .mockResolvedValueOnce(page('C1', 'general', 'next'))
    .mockResolvedValueOnce(page('C2', 'releases'));
  api.get.mockResolvedValue(saved);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  await waitFor(() => expect(queryIntegration).toHaveBeenCalledTimes(2));
  expect(shown('Slack connection')).toEqual(['Our team']);
  expect(shown('Slack channel')).toEqual(['Loading…']);
  await act(async () => refuse());
  expect(shown('Slack channel')).toEqual(['Saved choice']);
  const alert = screen.getByRole('alert');

  expect(alert.textContent).toContain('Could not load this list.');
  fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(shown('Slack channel')).toEqual(['releases']));
  expect(screen.queryByRole('alert')).toBeNull();
});

test('authoring a grouped property edit keeps the stable field ID, type, operator, and value when saved', async () => {
  const caps = { ...extended, propertyEdited: true };
  const trigger = {
    type: 'row_events',
    match: 'all' as const,
    triggers: [{ type: 'property_edited', field_id: 'title', ty: 0, condition: 4, content: 'Ship' }],
  };
  const stored = { ...rule, trigger };

  expect(canEditRule(stored, extended)).toBe(false);
  expect(canEditRule(stored, caps)).toBe(true);
  expect(canEditRule({ ...stored, trigger: { ...trigger, triggers: [null] as never } }, caps)).toBe(false);
  expect(canEditRule({ ...stored, trigger: { ...trigger, triggers: [] } }, caps)).toBe(false);
  expect(
    canEditRule({ ...stored, trigger: { ...trigger, triggers: [{ ...trigger.triggers[0], condition: 55 }] } }, caps)
  ).toBe(false);
  expect(canEditRule({ ...stored, trigger: trigger.triggers[0] }, caps)).toBe(false);
  api.list.mockResolvedValue({ items: [stored] });
  api.get.mockResolvedValue(stored);
  api.patch.mockResolvedValue({ ...stored, revision: 6 });
  render(<RuleManager workspace='w' database='d' caps={caps} />);
  fireEvent.click(await screen.findByText('Existing'));
  expect((await screen.findByLabelText('Value')).value).toBe('Ship');
  const when = screen.getAllByLabelText('When');

  expect(Array.from(when[0].options, (o) => o.value)).not.toContain('property_edited');
  expect(Array.from(when[1].options, (o) => o.value)).toContain('property_edited');
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'labels' } });
  const options = screen.getByLabelText('Value');

  options.options[0].selected = true;
  fireEvent.change(options);
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, {
      trigger: {
        ...trigger,
        triggers: [{ type: 'property_edited', field_id: 'labels', ty: 4, condition: 2, content: 'done' }],
      },
    })
  );
});

test.each([
  ['option', (field_id: string, option_id: string) => ({ type: 'status_set_to', field_id, option_id })],
  [
    'value',
    (field_id: string, content: string) => ({
      type: 'row_events',
      match: 'any' as const,
      triggers: [{ type: 'property_edited', field_id, ty: FieldType.SingleSelect, condition: 0, content }],
    }),
  ],
] as const)('a trigger forgets the %s that was chosen for another property', async (label, trigger) => {
  const text = strings.databaseAutomation;
  const saved = { ...rule, trigger: trigger('state', 'done') };

  api.patch.mockResolvedValue(saved);
  render(
    <RuleForm
      workspace='w'
      database='d'
      id='rule'
      base={saved}
      fields={[
        { id: 'state', name: 'Status', type: FieldType.SingleSelect },
        { id: 'priority', name: 'Priority', type: FieldType.SingleSelect },
      ]}
      caps={{ ...extended, propertyEdited: true }}
      copyFilters={() => []}
      back={jest.fn()}
      saved={jest.fn()}
    />
  );
  fireEvent.change(screen.getByLabelText(text.property), { target: { value: 'priority' } });
  expect(screen.getByText(text.save).disabled).toBe(true);
  const choices = screen.getByLabelText(text[label]);

  within(choices).getByText('High').selected = true;
  fireEvent.change(choices);
  fireEvent.click(screen.getByText(text.save));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, { trigger: trigger('priority', 'high') })
  );
});

test('creates a property-trigger group from the toolbar and submits only after the operand is valid', async () => {
  api.create.mockResolvedValue(rule);
  render(<RuleManager workspace='w' database='d' caps={{ ...extended, propertyEdited: true }} />);
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ship notices' } });
  fireEvent.change(screen.getByLabelText('When'), { target: { value: 'row_events' } });
  fireEvent.change(screen.getAllByLabelText('When')[1], { target: { value: 'property_edited' } });
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'title' } });
  fireEvent.change(screen.getByLabelText('Operation'), { target: { value: '4' } });
  expect(screen.getByText('Save').disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'Ship' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  expect(api.create.mock.calls[0][3].trigger).toEqual({
    type: 'row_events',
    match: 'any',
    triggers: [{ type: 'property_edited', field_id: 'title', ty: 0, condition: 4, content: 'Ship' }],
  });
});

test('validates property edits using filter operator arity, UTF-8 size, member or row identity, option bounds and finite numbers', () => {
  const valid = (ty: number, condition: number, content: string) =>
    validPropertyEvent({ type: 'property_edited', field_id: 'f', ty, condition, content });

  for (const [ty, op] of [
    [0, 4],
    [6, 2],
    [1, 5],
    [3, 0],
    [4, 2],
    [5, 0],
    [10, 2],
    [15, 1],
  ]) {
    const operand: Record<number, string> = {
      0: 'Ship',
      6: 'https',
      1: '-1.5e2',
      3: 'one',
      4: 'one,two',
      5: '',
      10: JSON.stringify([row]),
      15: JSON.stringify([row]),
    };

    expect(valid(ty, op, operand[ty])).toBe(true);
  }

  expect(valid(1, 0, '0x10')).toBe(false);
  expect(valid(1, 4, 'Infinity')).toBe(false);
  expect(valid(0, 4, '界'.repeat(1366))).toBe(false);
  expect(valid(4, 0, 'one')).toBe(false);
  expect(valid(3, 2, 'one')).toBe(false);
  expect(valid(4, 2, 'one,one')).toBe(false);
  expect(valid(4, 2, Array.from({ length: 33 }, (_, i) => String(i)).join(','))).toBe(false);
  expect(valid(10, 6, '')).toBe(false);
  expect(valid(10, 2, JSON.stringify(['not-a-row']))).toBe(false);
  expect(valid(15, 0, '[]')).toBe(false);
  expect(valid(15, 2, 'anything')).toBe(false);
  expect(valid(5, 1, '')).toBe(true);
  expect(
    ruleCapabilities({ database_automation_trigger_features: ['property_edited_v1'] } as ServerInfo).propertyEdited
  ).toBe(true);
  expect(ruleCapabilities().propertyEdited).toBe(false);
});

test('authors multiple row triggers in a view without losing their field identities', async () => {
  api.create.mockResolvedValue(rule);
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Board events' } });
  fireEvent.change(screen.getByLabelText('When'), { target: { value: 'row_events' } });
  fireEvent.change(screen.getByLabelText('View'), { target: { value: 'board' } });
  expect(screen.queryByLabelText('Match')).toBeNull();
  fireEvent.change(screen.getAllByLabelText('When')[1], { target: { value: 'row_updated' } });
  fireEvent.click(screen.getByText('Add trigger'));
  fireEvent.change(screen.getByLabelText('Match'), { target: { value: 'all' } });
  fireEvent.change(screen.getAllByLabelText('When')[2], { target: { value: 'status_set_to' } });
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'state' } });
  fireEvent.change(screen.getByLabelText('Option'), { target: { value: 'done' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.create.mock.calls[0][3].trigger).toEqual({
      type: 'row_events',
      match: 'all',
      view_id: 'board',
      triggers: [{ type: 'row_updated' }, { type: 'status_set_to', field_id: 'state', option_id: 'done' }],
    })
  );
});

test('creates a formula assignment with a stable source property and preserves the selected text range', async () => {
  const caps = { ...extended, formulaExpression: true };

  api.create.mockResolvedValue(rule);
  render(<RuleManager workspace='w' database='d' caps={caps} />);
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Label the task' } });
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'set_property' } });
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'title' } });
  fireEvent.change(screen.getByLabelText('Value source'), { target: { value: 'expression' } });
  expect(screen.getByText('Save').disabled).toBe(true);
  const source = screen.getByLabelText('Formula expression');
  const chooser = screen.getByLabelText('Insert source property');

  expect(within(chooser).queryByText('Assignee')).toBeNull();
  fireEvent.change(source, { target: { value: 'upper(task)' } });
  source.setSelectionRange(6, 10);
  fireEvent.change(chooser, { target: { value: 'title' } });
  expect(source.value).toBe('upper(prop("title"))');
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.create.mock.calls[0][3].actions).toEqual([
      { type: 'set_property', field_id: 'title', value: { kind: 'expression', expression: 'upper(prop("title"))' } },
    ])
  );
});

test.each([false, true])(
  'formula variables preserve their date expression and respect scheduled row scope (bound=%s)',
  async (rowBound) => {
    const caps = { ...extended, formulaExpression: true };
    const action = { type: 'define_variable', name: 'year', value: { kind: 'expression', expression: 'year(now())' } };
    const saved = { ...rule, trigger: { type: 'scheduled' }, actions: [action] };

    expect(canEditRule(saved, extended)).toBe(false);
    expect(canEditRule(saved, caps)).toBe(true);
    expect(canEditRule({ ...saved, actions: [{ ...action, value: { ...action.value, options: true } }] }, caps)).toBe(
      false
    );
    api.getSchedule.mockResolvedValue({ row_id: rowBound ? row : undefined } as ScheduleState);
    api.list.mockResolvedValue({ items: [saved] });
    api.get.mockResolvedValue(saved);
    api.patch.mockResolvedValue({ ...saved, revision: 6 });
    render(<RuleManager workspace='w' database='d' caps={caps} />);
    fireEvent.click(await screen.findByText('Existing'));
    const input = await screen.findByLabelText('Formula expression');

    expect(input.value).toBe('year(now())');
    await waitFor(() => expect(api.getSchedule).toHaveBeenCalled());
    if (rowBound) expect(await screen.findByLabelText('Insert source property')).toBeTruthy();
    else expect(screen.queryByLabelText('Insert source property')).toBeNull();
    fireEvent.change(input, { target: { value: 'formatDate(now(), "YYYY")' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, {
        actions: [{ ...action, value: { kind: 'expression', expression: 'formatDate(now(), "YYYY")' } }],
      })
    );
  }
);

test('editing a row offers only the trigger database and rows created in the selected database', async () => {
  const create = (id: string): RuleAction => ({ type: 'create_row', database_id: id, view_id: 'v', properties: [] });
  const edit: RuleAction = {
    type: 'edit_row',
    database_id: 'd',
    row: { type: 'trigger' },
    properties: [{ field_id: 'title', value: { kind: 'text', value: 'Ready' } }],
  };
  const steps = [create('d'), create('dest'), create('d')];
  const saved = { ...rule, actions: [...steps, edit] };
  const dbs = ['d', 'dest', 'empty'].map((database_id) => ({
    database_id,
    views: [{ view_id: 'v', name: database_id }],
  }));

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  api.databases.mockResolvedValue({ databases: dbs, has_more: false });
  api.fields.mockResolvedValue([{ id: 'title', name: 'Title', field_type_id: 0 }]);
  api.patch.mockResolvedValue(saved);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  await screen.findByDisplayValue('Ready');
  const targetRow = screen.getByLabelText('Target row');
  const destination = screen.getAllByLabelText('Target database')[3];

  expect(targetRow.value).toBe('trigger');
  fireEvent.change(targetRow, { target: { value: 'step' } });
  const indices = () => Array.from(screen.getByLabelText('Row from action').options, (o) => o.value).filter(Boolean);

  expect(indices()).toEqual(['0', '2']);
  fireEvent.change(destination, { target: { value: 'empty' } });
  expect(within(targetRow).queryByText('Triggering row')).toBeNull();
  expect(targetRow.value).toBe('id');
  expect(screen.getByLabelText('Row').value).toBe('');
  expect(within(targetRow).queryByRole('option', { name: 'Row from an earlier action' })).toBeNull();
  fireEvent.change(destination, { target: { value: 'dest' } });
  expect(targetRow.value).toBe('step');
  expect(indices()).toEqual(['1']);
  fireEvent.click(screen.getAllByText('Add a property')[3]);
  await waitFor(() => expect(within(screen.getByLabelText('Property')).getByText('Title')).toBeTruthy());
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'title' } });
  fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'Assigned' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, {
      actions: [...steps, expect.objectContaining({ database_id: 'dest', row: { type: 'step', action_index: 1 } })],
    })
  );
});

test('legacy mismatched row targets survive metadata changes and require repair for behavioral saves', async () => {
  const edit: RuleAction = {
    type: 'edit_row',
    database_id: 'dest',
    row: { type: 'trigger' },
    properties: [{ field_id: 'title', value: { kind: 'text', value: 'Before' } }],
  };
  const saved = { ...rule, actions: [edit] };

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  api.databases.mockResolvedValue({
    databases: [{ database_id: 'dest', views: [{ view_id: 'v', name: 'Tasks' }] }],
    has_more: false,
  });
  api.fields.mockResolvedValue([{ id: 'title', name: 'Title', field_type_id: 0 }]);
  api.patch.mockResolvedValue(saved);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  fireEvent.change(await screen.findByDisplayValue('Before'), { target: { value: 'After' } });
  expect(screen.getByText('Save').disabled).toBe(true);
  fireEvent.change(screen.getByDisplayValue('After'), { target: { value: 'Before' } });
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New name' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, { name: 'New name' }));

  for (const [id, valid] of [
    ['', false],
    ['bad-id', false],
    ['ABCD0000-0000-0000-0000-000000000001', true],
    ['00000000-0000-0000-0000-000000000000', false],
    [row, true],
  ] as const) {
    expect(validRule({ ...saved, actions: [{ ...edit, row: { type: 'id', row_id: id } }] }, [], false, 'd')).toBe(valid);
  }

  const sameDb = { ...edit, database_id: 'd' };
  const triggerValid = (type: string, bound = false) =>
    validRule({ ...saved, trigger: { type }, actions: [sameDb] }, [], bound, 'd');

  expect(triggerValid('row_created')).toBe(true);
  expect(triggerValid('row_deleted')).toBe(false);
  expect(triggerValid('scheduled')).toBe(false);
  expect(triggerValid('scheduled', true)).toBe(true);
  expect(
    validRule(
      {
        ...saved,
        actions: [
          { type: 'create_row', database_id: 'd', view_id: 'v', properties: [] },
          { ...edit, row: { type: 'step', action_index: 0 } },
        ],
      },
      [],
      false,
      'd'
    )
  ).toBe(false);
});

test.each(['single_select', 'multi_select'])(
  'authors a %s constant from an explicitly selected remote property',
  async (kind) => {
    const multi = kind === 'multi_select';
    const definition = { type: 'define_variable', name: 'choice', value: { kind: 'text', value: 'before' } };
    const saved = { ...rule, trigger: { type: 'scheduled' }, actions: [definition] };
    const target = (id: string, type: number) => ({
      id,
      name: id,
      field_type_id: type,
      type_option: {
        content: {
          options: [
            { id: id + '-ready', name: 'Ready' },
            { id: id + '-done', name: 'Done' },
          ],
        },
      },
    });

    api.list.mockResolvedValue({ items: [saved] });
    api.get.mockResolvedValue(saved);
    api.getSchedule.mockRejectedValue({ code: -2 });
    api.databases.mockResolvedValue({
      has_more: false,
      databases: [{ database_id: 'dest', views: [{ view_id: 'v', name: 'Archive' }] }],
    });
    api.fields.mockResolvedValue([target('stage', 3), target('tags', 4), target('another', multi ? 4 : 3)]);
    api.patch.mockResolvedValue(saved);
    fullManager();
    fireEvent.click(await screen.findByText('Existing'));
    fireEvent.change(await screen.findByLabelText('Value source'), { target: { value: kind } });
    expect(screen.queryByLabelText('Option')).toBeNull();
    const database = screen.getByLabelText('Target database');

    await within(database).findByText('Archive');
    fireEvent.change(database, { target: { value: 'dest' } });
    const property = screen.getByLabelText('Property');
    const id = multi ? 'tags' : 'stage';

    await within(property).findByText(id);
    expect(within(property).queryByText(multi ? 'stage' : 'tags')).toBeNull();
    expect(screen.queryByLabelText('Option')).toBeNull();
    fireEvent.change(property, { target: { value: id } });
    const options = screen.getByLabelText('Option');

    if (multi) {
      for (const option of Array.from(options.options)) option.selected = true;
      fireEvent.change(options);
    } else {
      fireEvent.change(options, { target: { value: id + '-ready' } });
    }

    expect(screen.getByLabelText('Value').textContent).toBe(multi ? 'Ready, Done' : 'Ready');
    fireEvent.change(property, { target: { value: 'another' } });
    expect(screen.getByLabelText('Value').textContent).toBe('Saved choice');
    expect(within(screen.getByLabelText('Option')).getByText('Ready').value).toBe('another-ready');
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, {
        actions: [{ ...definition, value: { kind, value: multi ? [id + '-ready', id + '-done'] : id + '-ready' } }],
      })
    );
  }
);

test('an unbound schedule chooses local property options even without permission to list other databases', async () => {
  const action = { type: 'define_variable', name: 'pick', value: { kind: 'text', value: 'initial' } };
  const saved = { ...rule, actions: [action], trigger: { type: 'scheduled' } };

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  api.getSchedule.mockRejectedValue({ code: -2 });
  api.databases.mockRejectedValue({ code: 1012 });
  api.patch.mockResolvedValue(saved);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  fireEvent.change(await screen.findByLabelText('Value source'), { target: { value: 'single_select' } });
  fireEvent.change(screen.getByLabelText('Target database'), { target: { value: 'd' } });
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'state' } });
  fireEvent.change(screen.getByLabelText('Option'), { target: { value: 'done' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, {
      actions: [{ ...action, value: { kind: 'single_select', value: 'done' } }],
    })
  );
  expect(api.fields).not.toHaveBeenCalled();
});

test('a saved Person variable preserves an unavailable member while choosing an authorized person', async () => {
  const missing = 'dc7c50db-1fcc-4c22-af9e-6126e41b81ac';
  const member = '825119c1-c9e1-4bcd-b54c-b31ba43ee9de';
  const definition = { type: 'define_variable', name: 'reviewers', value: { kind: 'person', value: [missing] } };
  const saved = { ...rule, actions: [definition] };

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  api.patch.mockResolvedValue(saved);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  expect((await screen.findByLabelText('Value source')).value).toBe('person');
  expect(screen.getByText(missing)).toBeTruthy();
  const picker = screen.getByLabelText('Workspace members');

  within(picker).getByText('Morgan').selected = true;
  fireEvent.change(picker);
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, {
      actions: [{ ...definition, value: { kind: 'person', value: [missing, member] } }],
    })
  );
});

test('legacy select constants retain saved IDs when the destination catalog is unavailable', async () => {
  const constant = { kind: 'multi_select_delta', operation: 'remove' as const, value: ['old-option', 'late'] };
  const definition = { type: 'define_variable', name: 'tags', value: constant };
  const saved = { ...rule, actions: [definition] };
  const content = JSON.stringify({ options: [{ id: 'late', name: 'Late' }] });
  const labels = new Map<string, unknown>([
    [YjsDatabaseKey.type, FieldType.MultiSelect],
    [YjsDatabaseKey.type_option, new Map([['4', new Map([[YjsDatabaseKey.content, content]])]])],
  ]);

  jest
    .mocked(useDatabaseFields)
    .mockReturnValue(new Map([['labels', labels]]) as unknown as ReturnType<typeof useDatabaseFields>);
  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  api.databases.mockRejectedValue({ code: 1012 });
  api.patch.mockResolvedValue(saved);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  expect((await screen.findByLabelText('Value')).textContent).toBe('Saved choice, Late');
  expect(screen.getByLabelText('Operation').value).toBe('remove');
  expect(await screen.findByText('Retry')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Variable name'), { target: { value: 'archived_tags' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, {
      actions: [{ ...definition, name: 'archived_tags', value: constant }],
    })
  );
});

test('downstream select assignments use authorized option IDs for constants and aliases and look up each destination once', async () => {
  const define = (name: string, value: PropertyValue): RuleAction => ({ type: 'define_variable', name, value });
  const steps = [
    define('direct', { kind: 'multi_select', value: ['one'] }),
    define('alias', { kind: 'variable', name: 'direct' }),
    define('people', { kind: 'person', value: [row] }),
  ];
  const options = (id: string) => [{ id, name: 'Same label' }];
  const names = (kind: string, id: string) => workflowVariableChoices(steps, [], [kind], options(id)).map((v) => v.name);

  expect(names('multi_select', 'one')).toEqual(['direct', 'alias']);
  expect(names('multi_select', 'other')).toEqual([]);
  expect(names('single_select', 'one')).toEqual([]);
  expect(names('person', 'one')).toEqual(['people']);
  const assignment = { field_id: 'tags', value: { kind: 'variable', name: 'alias' } };
  const actions = [
    ...steps,
    { type: 'set_property', ...assignment },
    { type: 'create_row', database_id: 'dest', properties: [assignment, { ...assignment, field_id: 'priorities' }] },
  ];
  const catalog = jest.fn(async (_db: string, ids: string[]) =>
    ids.map((id) => ({ id, type: 4, options: options('one') }))
  );

  expect(await selectAssignmentsFit('d', actions, catalog)).toBe(true);
  expect(catalog.mock.calls).toEqual([
    ['d', ['tags']],
    ['dest', ['tags', 'priorities']],
  ]);
  expect(
    await selectAssignmentsFit('d', actions, async () => [{ id: 'tags', type: 4, options: options('other') }])
  ).toBe(false);
});

test('saving a changed select constant rechecks the field consuming its alias before sending the patch', async () => {
  const first = { type: 'define_variable', name: 'label', value: { kind: 'single_select', value: 'old' } };
  const alias = { type: 'define_variable', name: 'alias', value: { kind: 'variable', name: 'label' } };
  const create = {
    type: 'create_row',
    database_id: 'dest',
    view_id: 'v',
    properties: [{ field_id: 'stage', value: { kind: 'variable', name: 'alias' } }],
  };
  const saved = { ...rule, actions: [first, alias, create] };
  const target = (id: string, ids: string[]) => ({
    id,
    name: id,
    field_type_id: 3,
    type_option: { content: { options: ids.map((option) => ({ id: option, name: 'Review' })) } },
  });

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  api.databases.mockResolvedValue({
    has_more: false,
    databases: [{ database_id: 'dest', views: [{ view_id: 'v', name: 'Archive' }] }],
  });
  api.fields.mockResolvedValue([target('stage', ['old', 'good']), target('other', ['bad'])]);
  api.patch.mockResolvedValue(saved);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  const editor = within(await screen.findByRole('group', { name: 'Action 1' }));
  const db = editor.getByLabelText('Target database');

  await within(db).findByText('Archive');
  fireEvent.change(db, { target: { value: 'dest' } });
  const property = editor.getByLabelText('Property');

  await within(property).findByText('other');
  fireEvent.change(property, { target: { value: 'other' } });
  fireEvent.change(editor.getByLabelText('Option'), { target: { value: 'bad' } });
  fireEvent.click(screen.getByText('Save'));
  await screen.findByRole('alert');
  expect(api.patch).not.toHaveBeenCalled();
  fireEvent.change(property, { target: { value: 'stage' } });
  fireEvent.change(editor.getByLabelText('Option'), { target: { value: 'good' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, {
      actions: [{ ...first, value: { kind: 'single_select', value: 'good' } }, alias, create],
    })
  );
});

test('leaving the form during destination verification prevents a late rule write', async () => {
  const variable = { type: 'define_variable', name: 'value', value: { kind: 'single_select', value: 'ready' } };
  const create = {
    type: 'create_row',
    database_id: 'dest',
    view_id: 'v',
    properties: [{ field_id: 'stage', value: { kind: 'variable', name: 'value' } }],
  };
  const saved = { ...rule, actions: [variable, create] };
  const fields = [
    {
      id: 'stage',
      name: 'Stage',
      field_type_id: 3,
      type_option: { content: { options: [{ id: 'ready', name: 'Ready' }] } },
    },
  ];

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  api.databases.mockResolvedValue({
    has_more: false,
    databases: [{ database_id: 'dest', views: [{ view_id: 'v', name: 'Archive' }] }],
  });
  let resolve!: (result: typeof fields) => void;

  api.fields.mockResolvedValueOnce(fields).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  const page = fullManager();

  fireEvent.click(await screen.findByText('Existing'));
  await screen.findByDisplayValue('Stage');
  fireEvent.change(screen.getByLabelText('Time zone'), { target: { value: 'Europe/Paris' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.fields).toHaveBeenCalledTimes(2));
  page.unmount();
  await act(async () => resolve(fields));
  expect(api.patch).not.toHaveBeenCalled();
});

test('a cross-database formula uses source field IDs and retains the target database, row and field', async () => {
  const saved = {
    ...rule,
    actions: [
      {
        type: 'edit_row',
        database_id: 'dest',
        row: { type: 'id' as const, row_id: row },
        properties: [{ field_id: 'total', value: { kind: 'number', value: 1 } }],
      },
    ],
  };

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  api.patch.mockResolvedValue(saved);
  api.databases.mockResolvedValue({
    databases: [{ database_id: 'dest', views: [{ view_id: 'v', name: 'Summary' }] }],
    has_more: false,
  });
  api.fields.mockResolvedValue([{ id: 'total', name: 'Target total', field_type_id: 1 }]);
  render(<RuleManager workspace='w' database='d' caps={{ ...extended, formulaExpression: true }} />);
  fireEvent.click(await screen.findByText('Existing'));
  await screen.findByDisplayValue('Target total');
  fireEvent.change(screen.getByLabelText('Value source'), { target: { value: 'expression' } });
  const chooser = screen.getByLabelText('Insert source property');

  expect(within(chooser).queryByText('Target total')).toBeNull();
  fireEvent.change(chooser, { target: { value: 'title' } });
  fireEvent.change(screen.getByLabelText('Formula expression'), { target: { value: 'length(prop("title"))' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() =>
    expect(api.patch.mock.calls[0][4]).toEqual({
      actions: [
        {
          ...saved.actions[0],
          properties: [{ field_id: 'total', value: { kind: 'expression', expression: 'length(prop("title"))' } }],
        },
      ],
    })
  );
});

test('formula capability, UTF-8 limits, nested operands and cross-database assignments use the same contract', () => {
  const caps = ruleCapabilities({
    enable_database_automations: true,
    database_automation_triggers: ['row_created'],
    database_automation_actions: ['create_row', 'edit_row', 'set_property', 'define_variable'],
    database_automation_value_features: ['formula_expression_v1'],
  } as ServerInfo);
  const expression = { kind: 'expression', expression: 'prop("cost") * 2' };
  const literal = { kind: 'number', value: 1 };
  const legacy = { kind: 'formula', value: { operator: 'add' as const, left: literal, right: literal } };
  const mixed = { ...legacy, value: { ...legacy.value, right: expression } };
  const valid = (value: typeof expression) =>
    validRule({ ...rule, actions: [{ type: 'define_variable', name: 'x', value }] });

  expect(caps.formulaExpression).toBe(true);
  expect(ruleCapabilities().formulaExpression).toBe(false);
  for (const type of ['create_row', 'edit_row']) {
    const saved = {
      ...rule,
      actions: [
        {
          type,
          database_id: 'dest',
          ...(type === 'create_row' ? { view_id: 'view' } : { row: { type: 'trigger' as const } }),
          properties: [{ field_id: 'total', value: mixed }],
        },
      ],
    };

    expect(canEditRule(saved, caps)).toBe(true);
    expect(canEditRule(saved, extended)).toBe(false);
    expect(
      canEditRule(
        { ...saved, actions: [{ ...saved.actions[0], properties: [{ field_id: 'total', value: legacy }] }] },
        extended
      )
    ).toBe(true);
  }

  expect(valid({ ...expression, expression: '界'.repeat(1365) + '0' })).toBe(true);
  expect(valid({ ...expression, expression: '界'.repeat(1366) })).toBe(false);
  expect(valid({ ...expression, expression: '  ' })).toBe(false);
  expect(valid({ ...expression, expression: 'a\0b' })).toBe(false);
});

test('authors a matching-row numerical assignment from a checked expression and retains its filter group', async () => {
  const destination = '35f36cb3-7d0a-48a1-9211-92ecc4de6005';
  const saved = {
    ...rule,
    actions: [
      {
        type: 'edit_row',
        database_id: destination,
        row: { type: 'matching' as const, conditions: [] },
        properties: [{ field_id: 'count', value: { kind: 'number', value: 1 } }],
      },
    ],
  };

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  api.patch.mockResolvedValue(saved);
  api.databases.mockResolvedValue({
    databases: [{ database_id: destination, views: [{ view_id: 'tasks', name: 'Tasks' }] }],
    has_more: false,
  });
  api.fields.mockResolvedValue([
    { id: 'title', name: 'Title', field_type_id: 0 },
    { id: 'count', name: 'Count', field_type_id: 1 },
  ]);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  await screen.findByDisplayValue('Count');
  fireEvent.change(screen.getByLabelText('Condition property'), { target: { value: 'title' } });
  fireEvent.click(screen.getByText('Add group'));
  fireEvent.change(screen.getAllByLabelText('Value')[0], { target: { value: 'Ready' } });
  fireEvent.change(screen.getByLabelText('Value source'), { target: { value: 'formula' } });
  fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'multiply' } });
  const first = within(screen.getByRole('group', { name: 'First value' }));
  const second = within(screen.getByRole('group', { name: 'Second value' }));

  fireEvent.change(first.getByLabelText('Value'), { target: { value: '3' } });
  fireEvent.change(second.getByLabelText('Value'), { target: { value: '4' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  expect(api.patch.mock.calls[0][4].actions).toMatchObject([
    {
      type: 'edit_row',
      row: {
        type: 'matching',
        conditions: [{ filter_type: 1, children: [{ field_id: 'title', condition: 0, content: 'Ready' }] }],
      },
      properties: [
        {
          field_id: 'count',
          value: {
            kind: 'formula',
            value: { operator: 'multiply', left: { kind: 'number', value: 3 }, right: { kind: 'number', value: 4 } },
          },
        },
      ],
    },
  ]);
});

test('the Gmail action stores a selected sender and templated or literal external recipient', async () => {
  (listConnections as jest.MockedFunction<typeof listConnections>).mockResolvedValue([
    { id: 'mail', provider: 'gmail', connected_at: '2026-01-01', status: 'active', account_identifier: 'Work Gmail' },
    {
      id: 'slack',
      provider: 'slack',
      connected_at: '2026-01-01',
      status: 'active',
      account_identifier: 'Slack account',
    },
    { id: 'old', provider: 'gmail', connected_at: '2026-01-01', status: 'revoked', account_identifier: 'Old Gmail' },
  ]);
  api.create.mockResolvedValue(rule);
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Customer update' } });
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'connected_email' } });
  await within(screen.getByLabelText('Gmail account')).findByText('Work Gmail');
  expect(within(screen.getByLabelText('Gmail account')).queryByText('Old Gmail')).toBeNull();
  expect(within(screen.getByLabelText('Gmail account')).queryByText('Slack account')).toBeNull();
  fireEvent.change(screen.getByLabelText('Gmail account'), { target: { value: 'mail' } });
  fireEvent.change(screen.getByLabelText('Recipient address'), { target: { value: 'reviewer@example.test' } });
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Update' } });
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Ready' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  expect(api.create.mock.calls[0][3].actions).toEqual([
    {
      type: 'connected_email',
      connection_id: 'mail',
      to: ['reviewer@example.test'],
      subject: 'Update',
      message: 'Ready',
    },
  ]);
});

test('addressed Gmail saves visible and private recipients on the selected grant', async () => {
  (listConnections as jest.MockedFunction<typeof listConnections>).mockResolvedValue([
    { id: 'mail', provider: 'gmail', connected_at: '2026-01-01', status: 'active', account_identifier: 'Work Gmail' },
    {
      id: 'slack',
      provider: 'slack',
      connected_at: '2026-01-01',
      status: 'active',
      account_identifier: 'Slack account',
    },
  ]);
  api.create.mockResolvedValue(rule);
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Customer update' } });
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'addressed_email' } });
  await within(screen.getByLabelText('Gmail account')).findByText('Work Gmail');
  expect(within(screen.getByLabelText('Gmail account')).queryByText('Slack account')).toBeNull();
  fireEvent.change(screen.getByLabelText('Gmail account'), { target: { value: 'mail' } });
  fireEvent.change(screen.getByLabelText('To'), { target: { value: 'reviewer@example.test' } });
  fireEvent.click(screen.getByText('Add Cc recipient'));
  fireEvent.change(screen.getByLabelText('Cc'), { target: { value: 'team@example.test' } });
  fireEvent.click(screen.getByText('Add Bcc recipient'));
  fireEvent.change(screen.getByLabelText('Bcc'), { target: { value: 'private@example.test' } });
  fireEvent.change(screen.getByLabelText('Reply-To'), { target: { value: 'reply@example.test' } });
  fireEvent.change(screen.getByLabelText('Sender name'), { target: { value: 'Review team' } });
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Update' } });
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Ready' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  expect(api.create.mock.calls[0][3].actions).toEqual([
    {
      type: 'addressed_email',
      cc: ['team@example.test'],
      bcc: ['private@example.test'],
      reply_to: 'reply@example.test',
      sender_name: 'Review team',
      connection_id: 'mail',
      to: ['reviewer@example.test'],
      subject: 'Update',
      message: 'Ready',
    },
  ]);
});

test('Gmail member addressing persists four typed sources without exposing member email addresses', async () => {
  (listConnections as jest.MockedFunction<typeof listConnections>).mockResolvedValue([
    { id: 'mail', provider: 'gmail', connected_at: '2026-01-01', status: 'active', account_identifier: 'Work Gmail' },
  ]);
  fullManager();
  api.create.mockResolvedValue(rule);
  fireEvent.click(await screen.findByText('New automation'));
  const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  choose('Name', 'Send update');
  choose('Action', 'member_addressed_email');
  await within(screen.getByLabelText('Gmail account')).findByText('Work Gmail');
  choose('Gmail account', 'mail');
  choose('To recipient source', 'actor');
  fireEvent.click(screen.getByText('Add Cc recipient'));
  choose('Cc recipient source', 'workspace_user');
  await within(screen.getByLabelText('Workspace members')).findByText('Morgan');
  choose('Workspace members', '825119c1-c9e1-4bcd-b54c-b31ba43ee9de');
  fireEvent.click(screen.getByText('Add Bcc recipient'));
  choose('Bcc recipient source', 'person_field');
  choose('Property', 'assignee');
  choose('Reply-To recipient source', 'address');
  choose('Reply-To', 'updates@example.test');
  choose('Sender name', 'Reviews');
  choose('Subject', 'Status');
  choose('Message', 'Approved');
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  expect(api.create.mock.calls[0][3].actions).toEqual([
    {
      type: 'member_addressed_email',
      connection_id: 'mail',
      subject: 'Status',
      message: 'Approved',
      sender_name: 'Reviews',
      to: [{ type: 'actor' }],
      cc: [{ type: 'workspace_user', user_id: '825119c1-c9e1-4bcd-b54c-b31ba43ee9de' }],
      bcc: [{ type: 'person_field', field_id: 'assignee' }],
      reply_to: { type: 'address', value: 'updates@example.test' },
    },
  ]);
});

test('another kind of Gmail step keeps the account, the texts and the addresses that it can hold', async () => {
  const mail = { connection_id: 'mail', subject: 'Status', message: 'Approved' };
  const saved = { ...rule, actions: [{ type: 'connected_email', ...mail, to: ['reviewer@example.test'] }] };
  const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const texts = (...labels: string[]) => labels.map((label) => screen.getByLabelText(label).value);

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  api.patch.mockResolvedValue(saved);
  jest.mocked(listConnections).mockResolvedValue([]);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  await screen.findByLabelText('Recipient address');
  choose('Action', 'addressed_email');
  expect(texts('To', 'Subject')).toEqual(['reviewer@example.test', 'Status']);
  fireEvent.click(screen.getByText('Add Cc recipient'));
  choose('Cc', 'team@example.test');
  choose('Reply-To', 'reply@example.test');
  choose('Sender name', 'Reviews');

  choose('Action', 'member_addressed_email');
  expect(texts('To', 'Cc', 'Reply-To', 'Sender name')).toEqual([
    'reviewer@example.test',
    'team@example.test',
    'reply@example.test',
    'Reviews',
  ]);
  choose('Cc recipient source', 'actor');
  choose('Reply-To recipient source', 'actor');

  // This kind cannot write to members: the field asks for an address, so that nobody is left out unnoticed.
  choose('Action', 'addressed_email');
  expect(texts('To', 'Cc', 'Reply-To', 'Sender name')).toEqual(['reviewer@example.test', '', '', 'Reviews']);
  expect(screen.getByText('Save').disabled).toBe(true);
  choose('Cc', 'lead@example.test');
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  expect(api.patch.mock.calls[0][4].actions).toEqual([
    {
      type: 'addressed_email',
      ...mail,
      to: ['reviewer@example.test'],
      cc: ['lead@example.test'],
      sender_name: 'Reviews',
    },
  ]);
});

test('a Gmail step without Cc and a step of a kind that has nothing in common hold no other fields', () => {
  const mail = { connection_id: 'mail', subject: 'Status', message: 'Approved' };
  const action: RuleAction = {
    type: 'member_addressed_email',
    ...mail,
    to: [{ type: 'address', value: 'a@example.test' }],
    cc: [{ type: 'actor' }],
    sender_name: 'Reviews',
  };

  expect(changeActionType(action, 'connected_email', false)).toStrictEqual({
    type: 'connected_email',
    ...mail,
    to: ['a@example.test'],
  });
  expect(changeActionType(action, 'slack', false)).toStrictEqual({
    type: 'slack',
    connection_id: '',
    channel_id: '',
    message: '',
  });
});

test.each([false, true])(
  'scheduled Gmail offers property recipients only for a bound row and never offers actor (bound=%s)',
  async (rowBound) => {
    const saved = {
      ...rule,
      trigger: { type: 'scheduled' },
      actions: [
        {
          type: 'member_addressed_email',
          connection_id: 'mail',
          subject: 'Review',
          message: 'Ready',
          to: [{ type: 'address' as const, value: 'old@example.test' }],
        },
      ],
    };

    api.getSchedule.mockResolvedValue({ row_id: rowBound ? row : undefined } as ScheduleState);
    api.list.mockResolvedValue({ items: [saved] });
    api.get.mockResolvedValue(saved);
    api.patch.mockResolvedValue(saved);
    (listConnections as jest.MockedFunction<typeof listConnections>).mockResolvedValue([]);
    fullManager();
    fireEvent.click(await screen.findByText('Existing'));
    const chooser = await screen.findByLabelText('To recipient source');

    await waitFor(() => expect(api.getSchedule).toHaveBeenCalledTimes(1));
    expect(within(chooser).queryByText(strings.databaseAutomation.recipientKinds.actor)).toBeNull();
    if (rowBound) {
      expect(await within(chooser).findByText('People from a property')).toBeTruthy();
      fireEvent.change(chooser, { target: { value: 'person_field' } });
      fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'assignee' } });
      fireEvent.click(screen.getByText('Save'));
      await waitFor(() =>
        expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, {
          actions: [{ ...saved.actions[0], to: [{ type: 'person_field', field_id: 'assignee' }] }],
        })
      );
    } else {
      expect(within(chooser).queryByText('People from a property')).toBeNull();
    }
  }
);

test('Gmail member selectors respect row scope, calendar binding, discovery, and the ten selector limit', () => {
  const fields = [
    { id: 'creator', name: 'Created by', type: FieldType.CreatedBy },
    { id: 'editor', name: 'Editor', type: FieldType.LastEditedBy },
    { id: 'title', name: 'Title', type: FieldType.RichText },
  ];
  const action: RuleAction = {
    type: 'member_addressed_email',
    connection_id: 'mail',
    subject: 's',
    message: 'm',
    to: [{ type: 'person_field', field_id: 'creator' }],
    reply_to: { type: 'person_field', field_id: 'editor' },
  };
  const saved = { ...rule, actions: [action], trigger: { type: 'scheduled' } };

  expect(canEditRule(saved, extended)).toBe(true);
  expect(
    canEditRule(saved, { ...extended, actions: extended.actions.filter((a) => a !== 'member_addressed_email') })
  ).toBe(false);
  expect(
    canEditRule({ ...saved, actions: [{ ...action, to: [{ type: 'actor', later: true } as never] }] }, extended)
  ).toBe(false);
  expect(validRule(saved, fields, true)).toBe(true);
  expect(validRule(saved, fields)).toBe(false);
  expect(validRule({ ...saved, actions: [{ ...action, to: [{ type: 'actor' }] }] }, fields, true)).toBe(false);
  expect(
    validRule({ ...saved, actions: [{ ...action, to: [{ type: 'person_field', field_id: 'title' }] }] }, fields, true)
  ).toBe(false);
  expect(
    validRule({ ...saved, trigger: { type: 'row_events', match: 'any', triggers: [{ type: 'row_deleted' }] } }, fields)
  ).toBe(false);
  expect(
    validRule(
      {
        ...saved,
        actions: [
          { ...action, to: Array(11).fill({ type: 'address', value: 'member@example.test' }), reply_to: undefined },
        ],
      },
      fields
    )
  ).toBe(false);
  expect(
    validRule(
      { ...saved, actions: [{ ...action, to: [{ type: 'workspace_user', user_id: 'invalid' }], reply_to: undefined }] },
      fields
    )
  ).toBe(false);
  expect(validRule({ ...saved, actions: [{ ...action, to: [], reply_to: undefined }] }, fields)).toBe(false);
  const first: RuleAction = { type: 'create_row' },
    second: RuleAction = { type: 'create_row' };
  const indirect: RuleAction = {
    ...action,
    bcc: [{ type: 'address', value: { parts: [{ type: 'step_row_id', action_index: 0 }] } }],
  };
  const reordered = reorderActions([first, second, indirect], [second, first, indirect]);

  expect(reordered[2]).toEqual({
    ...indirect,
    bcc: [{ type: 'address', value: { parts: [{ type: 'step_row_id', action_index: 1 }] } }],
  });
});

test('a person assignment uses a member UUID and explicitly adds to the existing value', async () => {
  api.create.mockResolvedValue(rule);
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Add reviewer' } });
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'set_property' } });
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'assignee' } });
  fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'add' } });
  const member = within(screen.getByLabelText('Workspace members')).getByText('Avery');

  member.selected = true;
  fireEvent.change(screen.getByLabelText('Workspace members'));
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  expect(api.create.mock.calls[0][3].actions).toEqual([
    {
      type: 'set_property',
      field_id: 'assignee',
      value: { kind: 'person', operation: 'add', value: ['8c313732-df09-445c-b6d1-21fff973252b'] },
    },
  ]);
});

test('composes an in-app notification from a row field and preserves compatibility with literal notifications', async () => {
  api.create.mockResolvedValue(rule);
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Notify with row title' } });
  fireEvent.click(screen.getByText(strings.databaseAutomation.template));
  fireEvent.change(screen.getByLabelText(strings.databaseAutomation.source), { target: { value: 'field' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  const saved = api.create.mock.calls[0][3];
  const notification = saved.actions[0];

  expect(notification).toEqual({
    type: 'notify',
    notify_actor: true,
    message_template: { parts: [{ type: 'field', field_id: expect.any(String) }] },
  });
  expect(canEditRule(saved, caps)).toBe(false);
  expect(
    canEditRule({ ...saved, actions: [{ type: 'notify', notify_actor: true, message: 'Old message' }] }, caps)
  ).toBe(true);
});

test('multi-select delta uses stable IDs and older servers retain the original replacement shape', async () => {
  api.create.mockResolvedValue(rule);
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Add tag' } });
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'set_property' } });
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'labels' } });
  fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'add' } });
  const option = within(screen.getByLabelText('Option')).getByText('Done');

  option.selected = true;
  fireEvent.change(screen.getByLabelText('Option'));
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  const saved = api.create.mock.calls[0][3];

  expect(saved.actions).toEqual([
    {
      type: 'set_property',
      field_id: 'labels',
      value: { kind: 'multi_select_delta', operation: 'add', value: ['done'] },
    },
  ]);
  expect(canEditRule(saved, caps)).toBe(false);
  expect(canEditRule(saved, extended)).toBe(true);
  expect(
    canEditRule(
      { ...saved, actions: [{ type: 'set_property', field_id: 'labels', value: { kind: 'multi_select', value: [] } }] },
      caps
    )
  ).toBe(true);
});

test('edits a saved cross-database selection delta without changing its target or option IDs', async () => {
  const actions: RuleAction[] = [
    {
      type: 'edit_row',
      database_id: 'target',
      row: { type: 'id', row_id: row },
      properties: [
        {
          field_id: 'tags',
          value: { kind: 'multi_select_delta', operation: 'remove', value: ['one'] },
        },
      ],
    },
  ];
  const stored = { ...rule, actions };

  api.list.mockResolvedValue({ items: [stored] });
  api.get.mockResolvedValue(stored);
  api.patch.mockResolvedValue({ ...stored, revision: 6 });
  api.databases.mockResolvedValue({
    has_more: false,
    databases: [{ database_id: 'target', views: [{ view_id: 'v', name: 'Tasks' }] }],
  });
  api.fields.mockResolvedValue([
    { id: 'tags', name: 'Tags', field_type_id: 4, type_option: { content: { options: [{ id: 'one', name: 'One' }] } } },
  ]);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  expect((await screen.findByLabelText('Operation')).value).toBe('remove');
  fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'replace' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  expect(api.patch.mock.calls[0][4].actions?.[0]).toEqual({
    ...actions[0],
    properties: [{ field_id: 'tags', value: { kind: 'multi_select', value: ['one'] } }],
  });
});

test('selects an earlier relation variable, saves the stable name and reopens it', async () => {
  const source: RuleAction = {
    type: 'define_variable',
    name: 'children',
    value: { kind: 'field', field_id: 'subtasks' },
  };
  const alias: RuleAction = { type: 'define_variable', name: 'members', value: { kind: 'variable', name: 'children' } };
  const scalar: RuleAction = { type: 'define_variable', name: 'count', value: { kind: 'number', value: 2 } };
  const edit: RuleAction = {
    type: 'edit_row',
    database_id: 'dst',
    row: { type: 'trigger' },
    properties: [{ field_id: 'title', value: { kind: 'text', value: 'Reviewed' } }],
  };
  const stored = { ...rule, actions: [source, scalar, alias, edit] };
  const changed = { ...edit, row: { type: 'variable' as const, name: 'members' } };
  const saved = { ...stored, revision: 5, actions: [source, scalar, alias, changed] };

  api.list.mockResolvedValue({ items: [stored] });
  api.get.mockResolvedValueOnce(stored).mockResolvedValue(saved);
  api.patch.mockResolvedValue(saved);
  api.databases.mockResolvedValue({
    has_more: false,
    databases: [{ database_id: 'dst', views: [{ view_id: 'v', name: 'Tasks' }] }],
  });
  api.fields.mockResolvedValue([{ id: 'title', name: 'Title', field_type_id: 0 }]);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  fireEvent.change(await screen.findByLabelText('Target row'), { target: { value: 'variable' } });
  const select = screen.getAllByLabelText('Variable name').find((field) => field.tagName === 'SELECT')!;

  expect(Array.from(select.options, (o) => o.value).filter(Boolean)).toEqual(['children', 'members']);
  fireEvent.change(select, { target: { value: 'members' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  expect(api.patch.mock.calls[0][4].actions).toEqual(saved.actions);
  fireEvent.click(await screen.findByText('Existing'));
  expect((await screen.findByLabelText('Target row')).value).toBe('variable');
  expect(screen.getAllByLabelText('Variable name').find((field) => field.tagName === 'SELECT')?.value).toBe('members');
  const fields = [{ id: 'subtasks', name: 'Subtasks', type: FieldType.Relation }];

  expect(validRule(saved, fields)).toBe(true);
  expect(validRule({ ...saved, actions: [source, changed, alias] }, fields)).toBe(false);
  expect(validRule({ ...saved, actions: [scalar, { ...edit, row: { type: 'variable', name: 'count' } }] }, fields)).toBe(
    false
  );
  expect(
    relationVariables(
      [{ type: 'define_variable', name: 'rows', value: { kind: 'relation', value: [] } }, source, scalar, alias],
      fields
    )
  ).toEqual(['rows', 'children', 'members']);
  expect(
    canEditRule(
      { ...saved, actions: [{ ...changed, row: { type: 'variable', name: 'members', future: true } as never }] },
      extended
    )
  ).toBe(false);
});

test('native Button resolution uses the clicked field and row, offers caller-owned accounts, and retries the same payload', async () => {
  const userGrants = [
    {
      id: 'mine',
      provider: 'gmail' as const,
      connected_at: 'now',
      status: 'active' as const,
      account_identifier: 'My Gmail',
    },
    {
      id: 'stale',
      provider: 'gmail' as const,
      connected_at: 'now',
      status: 'revoked' as never,
      account_identifier: 'Old Gmail',
    },
  ];

  jest.mocked(listConnections).mockResolvedValue(userGrants);
  api.webhooks.mockResolvedValue({
    items: [
      { id: 'my-hook', name: 'My endpoint', disabled: false },
      { id: 'old', name: 'disabled', disabled: true },
    ],
  });
  api.list.mockRejectedValue({ code: 1004 });
  api.resolveButton.mockResolvedValue({
    automation_id: 'scoped',
    revision: 7,
    enabled: true,
    connectors: [
      { action_index: 1, kind: 'gmail' },
      { action_index: 2, kind: 'webhook' },
    ],
  });
  api.invokeButton.mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce('request');
  const ui = render(<ButtonControl workspace='w' database='d' row='row-1' field='send' caps={extended} />);
  const send = await screen.findByText('Run now');

  expect((send as HTMLButtonElement).disabled).toBe(true);
  expect(api.resolveButton).toHaveBeenCalledWith('w', 'd', 'row-1', 'send', expect.any(AbortSignal));
  expect(screen.queryByText('Set up for this row')).toBeNull();
  expect(screen.queryByText('Old Gmail')).toBeNull();
  expect(screen.queryByText('disabled')).toBeNull();
  fireEvent.change(screen.getByLabelText(accountLabel(2, 'Gmail')), { target: { value: 'mine' } });
  fireEvent.change(screen.getByLabelText('Action 3 · Webhook endpoint'), { target: { value: 'my-hook' } });
  fireEvent.click(send);
  fireEvent.click(await screen.findByText('Retry'));
  await screen.findByText('Run queued.');
  const first = api.invokeButton.mock.calls[0];

  expect(first).toEqual([
    'w',
    'd',
    'row-1',
    'send',
    {
      request_id: expect.any(String),
      automation_id: 'scoped',
      expected_revision: 7,
      connections: [
        { action_index: 1, connection_id: 'mine' },
        { action_index: 2, connection_id: 'my-hook' },
      ],
    },
  ]);
  expect(api.invokeButton.mock.calls[1]).toEqual(first);
  expect(api.run).not.toHaveBeenCalled();
  ui.unmount();
  api.resolveButton.mockResolvedValue({ automation_id: 'shared', revision: 1, enabled: true, connectors: [] });
  api.invokeButton.mockResolvedValue('new');
  render(<ButtonControl workspace='w' database='d' row='row-2' field='send' caps={extended} />);
  fireEvent.click(await screen.findByText('Run now'));
  await screen.findByText('Run queued.');
  expect(api.invokeButton.mock.calls[2][4].request_id).not.toBe(first[4].request_id);
});
test.each(['gmail', 'slack'] as const)(
  'a Button clicker can connect their first %s account before invoking',
  async (provider) => {
    api.list.mockRejectedValue({ code: 1004 });
    api.resolveButton.mockResolvedValue({
      automation_id: 'shared',
      revision: 2,
      enabled: true,
      connectors: [
        { action_index: 0, kind: provider },
        { action_index: 1, kind: provider },
      ],
    });
    jest
      .mocked(listConnections)
      .mockResolvedValueOnce([])
      .mockResolvedValue([
        { id: 'my-new-grant', provider, status: 'active', connected_at: '2026-11-19', account_identifier: 'My account' },
      ]);
    jest.mocked(authorizeIntegration).mockResolvedValue({ connectionId: 'attempt', oauthQuery: 'completed' });
    jest.mocked(confirmConnection).mockResolvedValue({
      success: true,
      connection: { id: 'my-new-grant', provider, status: 'active', connected_at: '2026-11-19' },
    });
    render(<ButtonControl workspace='w' database='d' row='row' field='send' caps={extended} />);

    const link = await screen.findByRole('button', { name: provider === 'gmail' ? 'Connect Gmail' : 'Connect Slack' });

    expect(screen.queryByText('Set up for this row')).toBeNull();
    fireEvent.click(link);
    await waitFor(() => expect(screen.getAllByRole('option', { name: 'My account' })).toHaveLength(2));
    expect(authorizeIntegration).toHaveBeenCalledWith('w', provider, expect.any(AbortSignal));
    expect(confirmConnection).toHaveBeenCalledWith('w', provider, 'attempt', 'completed', expect.any(AbortSignal));
    expect(api.invokeButton).not.toHaveBeenCalled();
    for (const step of [1, 2])
      fireEvent.change(screen.getByLabelText(accountLabel(step, provider === 'gmail' ? 'Gmail' : 'Slack')), {
        target: { value: 'my-new-grant' },
      });
    fireEvent.click(screen.getByText('Run now'));
    await screen.findByText('Run queued.');
    expect(api.invokeButton).toHaveBeenCalledWith(
      'w',
      'd',
      'row',
      'send',
      expect.objectContaining({
        connections: [0, 1].map((action_index) => ({ action_index, connection_id: 'my-new-grant' })),
      })
    );
  }
);
test.each(['Button', 'step'])('a %s offers Slack teams by name and Gmail accounts by address', async (place) => {
  jest.mocked(listConnections).mockResolvedValue(
    [
      { id: 'a', provider: 'slack', account_identifier: 'T024BE7LD', metadata: { team_name: 'Acme' } },
      { id: 'b', provider: 'slack', account_identifier: 'T0G9PQBBK', metadata: { team_name: 'Club' } },
      { id: 'c', provider: 'gmail', account_identifier: 'ann@work.test', metadata: { account_name: 'Ann' } },
      { id: 'd', provider: 'gmail', account_identifier: 'ann@home.test', metadata: { account_name: 'Ann' } },
    ].map((account) => ({ ...account, status: 'active', connected_at: '2026-11-19' }))
  );
  const offers = (label: string, names: string[]) =>
    waitFor(() => {
      const options = within(screen.getByLabelText(label)).getAllByRole<HTMLOptionElement>('option');

      expect(options.filter((option) => option.value).map((option) => option.textContent)).toEqual(names);
    });

  if (place === 'Button') {
    api.resolveButton.mockResolvedValue({
      automation_id: 'shared',
      revision: 1,
      enabled: true,
      connectors: ['slack', 'gmail'].map((kind, action_index) => ({ action_index, kind })),
    });
    render(<ButtonControl workspace='w' database='d' row='row' field='send' caps={extended} />);
    await screen.findByText('Run now');
    await offers(accountLabel(1, 'Slack'), ['Acme', 'Club']);
    await offers(accountLabel(2, 'Gmail'), ['ann@work.test', 'ann@home.test']);
    return;
  }

  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'slack' } });
  await offers(strings.databaseAutomation.connection, ['Acme', 'Club']);
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'connected_email' } });
  await offers(strings.databaseAutomation.gmail, ['ann@work.test', 'ann@home.test']);
});
test('a row editor can create the first override without changing the shared definition or schema', async () => {
  api.list.mockResolvedValue({ items: [] });
  api.resolveButton.mockRejectedValue({ code: -2 });
  api.create.mockResolvedValue(rule);
  render(<ButtonControl workspace='w' database='d' row='row-1' field='send' caps={extended} />);
  fireEvent.click(await screen.findByText('Set up for this row'));
  expect(screen.queryByLabelText('Trigger')).toBeNull();
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Local review' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  expect(api.create).toHaveBeenCalledWith(
    'w',
    'd',
    expect.any(String),
    expect.objectContaining({ trigger: { type: 'button', field_id: 'send' }, name: 'Local review' }),
    'row-1'
  );
  expect(api.patch).not.toHaveBeenCalled();
});
test('the row of a Button finds its own automation again after a lost answer', async () => {
  const stored = { ...rule, trigger: { type: 'button', field_id: 'send' } };

  api.list.mockResolvedValueOnce({ items: [] }).mockResolvedValue({ items: [stored] });
  api.resolveButton.mockRejectedValue({ code: -2 });
  api.create.mockRejectedValue(new Error('Response lost'));
  api.get.mockResolvedValue(stored);
  render(<ButtonControl workspace='w' database='d' row='row-1' field='send' caps={extended} />);
  fireEvent.click(await screen.findByText('Set up for this row'));
  fireEvent.click(screen.getByText('Save'));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByText('Cancel'));
  fireEvent.click(await screen.findByText('Set up for this row'));
  expect(await screen.findByDisplayValue('Existing')).toBeTruthy();
});
test('the Button trigger requires both discovery signals and an actual Button property', () => {
  const info = {
    enable_database_automations: true,
    database_automation_triggers: ['row_created', 'button'],
    database_automation_actions: ['notify'],
  } as ServerInfo;
  const old = ruleCapabilities(info);
  const current = ruleCapabilities({ ...info, database_automation_scope_features: ['row_scoped_v1'] });
  const saved = { ...rule, trigger: { type: 'button', field_id: 'send' } };

  expect(canEditRule(saved, old)).toBe(false);
  expect(canEditRule(saved, current)).toBe(true);
  expect(validRule(saved, [{ id: 'send', name: 'Send', type: FieldType.Button }])).toBe(true);
  expect(validRule(saved, [{ id: 'send', name: 'Send', type: FieldType.RichText }])).toBe(false);
});

test('renders 128 Button cells without resolving bindings or fetching the clicking member’s accounts', async () => {
  const enabled = {
    enable_database_automations: true,
    database_automation_triggers: ['button'],
    database_automation_scope_features: ['row_scoped_v1'],
    database_automation_actions: ['notify'],
  } as ServerInfo;
  const view = { workspaceId: 'w' } as ReturnType<typeof useDatabaseContextOptional>;
  const server = { status: 'ready', info: enabled } as ReturnType<typeof getServerInfoSnapshot>;

  jest.mocked(useDatabaseContextOptional).mockReturnValue(view);
  jest.mocked(useCurrentUserOptional).mockReturnValue({ uuid: 'clicker' } as ReturnType<typeof useCurrentUserOptional>);
  jest.mocked(getServerInfoSnapshot).mockReturnValue(server);
  const field = { get: (key: string) => (key === 'name' ? 'Request review' : undefined) } as unknown as YDatabaseField;
  const cells = Array.from({ length: 128 }, (_, i) => (
    <ButtonCell field={field} key={i} rowId={String(i)} fieldId='send' />
  ));
  const ui = render(<ButtonDialogHost>{cells}</ButtonDialogHost>);

  expect(screen.getAllByRole('button', { name: 'Request review' })).toHaveLength(128);
  expect(api.resolveButton).not.toHaveBeenCalled();
  expect(api.list).not.toHaveBeenCalled();
  expect(listConnections).not.toHaveBeenCalled();
  expect(api.webhooks).not.toHaveBeenCalled();
  api.list.mockResolvedValue({ items: [] });
  api.resolveButton.mockResolvedValue({ automation_id: 'bound', revision: 1, enabled: true, connectors: [] });
  fireEvent.click(screen.getAllByRole('button', { name: 'Request review' })[64]);
  await screen.findByText('Run now');
  expect(api.resolveButton).toHaveBeenCalledTimes(1);
  expect(api.resolveButton).toHaveBeenCalledWith('w', 'd', '64', 'send', expect.any(AbortSignal));
  expect(listConnections).not.toHaveBeenCalled();
  ui.unmount();
  const old = { status: 'ready', info: { ...enabled, database_automation_scope_features: [] } } as ReturnType<
    typeof getServerInfoSnapshot
  >;

  jest.mocked(getServerInfoSnapshot).mockReturnValue(old);
  const legacy = render(<ButtonCell field={field} rowId='one' fieldId='send' />, { wrapper: ButtonDialogHost });

  expect(screen.getByText('Request review').tagName).toBe('SPAN');
  legacy.unmount();
  jest.mocked(getServerInfoSnapshot).mockReturnValue(server);
  jest
    .mocked(useDatabaseContextOptional)
    .mockReturnValue({ ...view, dataSource: { type: 'history' } } as ReturnType<typeof useDatabaseContextOptional>);
  const history = render(<ButtonCell field={field} rowId='one' fieldId='send' />, { wrapper: ButtonDialogHost });

  expect(screen.queryByRole('button')).toBeNull();
  history.unmount();
  // The server does not know the row of a template or of an unsaved calendar event.
  jest
    .mocked(useDatabaseContextOptional)
    .mockReturnValue({ ...view, templateEditingRowId: 'one' } as ReturnType<typeof useDatabaseContextOptional>);
  render(<ButtonCell field={field} rowId='one' fieldId='send' />, { wrapper: ButtonDialogHost });
  expect(screen.getByText('Request review').tagName).toBe('SPAN');
  expect(screen.queryByRole('button')).toBeNull();
  expect(api.resolveButton).toHaveBeenCalledTimes(1);
});

test('a negotiated confirmation is reviewed, bound to the click and retained across transport retry', async () => {
  api.resolveButton.mockResolvedValue({
    automation_id: 'bound',
    revision: 5,
    enabled: true,
    connectors: [],
    confirmation: 'Email the selected people?',
    presentation_digest: 'v1',
    has_open_target: true,
  });
  api.invokeButton.mockRejectedValueOnce(Error('interrupted')).mockResolvedValueOnce('ok');
  api.buttonResult.mockResolvedValue({
    status: 'succeeded',
    target: { type: 'url', url: 'https://example.org/result' },
  });
  render(
    <ButtonControl workspace='w' database='d' row='one' field='send' caps={{ ...extended, buttonInteractions: true }} />
  );
  await screen.findByText('Email the selected people?');
  expect(api.invokeButton).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Run now'));
  fireEvent.click(await screen.findByText('Retry'));
  const link = await screen.findByRole('link', { name: 'Open link' });

  expect(link.getAttribute('href')).toBe('https://example.org/result');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  const first = api.invokeButton.mock.calls[0];

  expect(first[4]).toMatchObject({ expected_revision: 5, presentation_digest: 'v1' });
  expect(api.invokeButton.mock.calls[1]).toEqual(first);
  expect(api.buttonResult).toHaveBeenCalledWith('w', 'd', 'one', 'send', first[4].request_id, expect.any(AbortSignal));
});

test('stale confirmation is reloaded and requires a separate click with a new submission ID', async () => {
  const b = { automation_id: 'bound', revision: 4, enabled: true, connectors: [] };

  api.resolveButton
    .mockResolvedValueOnce({ ...b, presentation_digest: 'first', confirmation: 'Original prompt' })
    .mockResolvedValueOnce({ ...b, presentation_digest: 'next', confirmation: 'Current prompt' });
  api.invokeButton
    .mockRejectedValueOnce({ code: 1008, message: 'Invalid request:automation_revision_conflict:4' })
    .mockResolvedValue('ok');
  render(
    <ButtonControl workspace='w' database='d' row='one' field='send' caps={{ ...extended, buttonInteractions: true }} />
  );
  await screen.findByText('Original prompt');
  fireEvent.click(screen.getByText('Run now'));
  fireEvent.click(await screen.findByText('Reload saved version'));
  await screen.findByText('Current prompt');
  expect(api.invokeButton).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Run now'));
  await screen.findByText('Run queued.');
  expect(api.invokeButton.mock.calls[1][4].presentation_digest).toBe('next');
  expect(api.invokeButton.mock.calls[0][4].request_id).not.toBe(api.invokeButton.mock.calls[1][4].request_id);
});

test('a completed created row uses the granted destination view and an unmounted poll cannot navigate', async () => {
  const view = '670b1863-c608-4d2d-835e-282bca078e31',
    db = '31a17711-fb18-48f6-a5cf-6517a63768c0';
  let opened!: () => void;
  const navigateToRow = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          opened = resolve;
        })
    ),
    loadViewMeta = jest.fn().mockResolvedValue({ view_id: view, extra: { database_id: db } });

  jest
    .mocked(useDatabaseContextOptional)
    .mockReturnValue({ workspaceId: 'w', navigateToRow, loadViewMeta } as unknown as ReturnType<
      typeof useDatabaseContextOptional
    >);
  const target = { type: 'row', database_id: db, view_id: view, row_id: row };

  api.buttonResult.mockResolvedValue({ status: 'succeeded', target });
  const onNavigated = jest.fn();
  const props = {
    workspace: 'w',
    database: 'd',
    row: 'one',
    field: 'send',
    requestId: 'key',
    hasOpenTarget: true,
    onNavigated,
  };
  const ui = render(<ButtonResult {...props} />);

  await waitFor(() => expect(navigateToRow).toHaveBeenCalledWith(row, view));
  expect(loadViewMeta).toHaveBeenCalledWith(view, undefined, { metadataOnly: true, authoritative: true });
  expect(onNavigated).not.toHaveBeenCalled();
  await act(async () => opened());
  expect(onNavigated).toHaveBeenCalledTimes(1);
  ui.unmount();
  let resolve!: (value: { status: string; target: unknown }) => void;

  api.buttonResult.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  const closed = render(<ButtonResult {...props} />);

  closed.unmount();
  await act(async () => resolve({ status: 'succeeded', target }));
  expect(navigateToRow).toHaveBeenCalledTimes(1);
  expect(onNavigated).toHaveBeenCalledTimes(1);
});

test.each(['denied view', 'mismatched database', 'legacy view without a database'])(
  'a successful created row stays unavailable for a %s',
  async (reason) => {
    const view = '670b1863-c608-4d2d-835e-282bca078e31';
    const db = '31a17711-fb18-48f6-a5cf-6517a63768c0';
    const loadViewMeta = jest.fn(),
      navigateToRow = jest.fn(),
      loadView = jest.fn();

    if (reason === 'denied view') loadViewMeta.mockRejectedValue(new Error('No access'));
    else
      loadViewMeta.mockResolvedValue({
        view_id: view,
        extra: reason === 'mismatched database' ? { database_id: 'other' } : {},
      });
    jest.mocked(useDatabaseContextOptional).mockReturnValue({
      workspaceId: 'w',
      loadViewMeta,
      loadView,
      navigateToRow,
    } as unknown as ReturnType<typeof useDatabaseContextOptional>);
    api.buttonResult.mockResolvedValue({
      status: 'succeeded',
      target: { type: 'row', view_id: view, database_id: db, row_id: row },
    });
    render(<ButtonResult workspace='w' database='d' row='one' field='send' requestId='request' hasOpenTarget />);
    await screen.findByText('The destination is unavailable.');
    expect(screen.getByText('Automation completed.')).toBeTruthy();
    expect(navigateToRow).not.toHaveBeenCalled();
    expect(screen.queryByText('Check again')).toBeNull();
    expect(api.buttonResult).toHaveBeenCalledTimes(1);
  }
);

test.each(['failed', 'skipped', 'cancelled', 'unknown'])(
  'terminal or unknown result %s cannot open a supplied target',
  async (status) => {
    api.buttonResult.mockResolvedValue({ status, target: { type: 'url', url: 'https://example.com' } });
    render(<ButtonResult workspace='w' database='d' row='one' field='send' requestId='key' hasOpenTarget />);
    await screen.findByText(
      status === 'unknown' ? 'The status of this run could not be read.' : 'The automation did not complete.'
    );
    expect(screen.queryByRole('link')).toBeNull();
    expect(api.buttonResult).toHaveBeenCalledTimes(1);
  }
);

test.each([
  ['succeeded', 'Automation completed.'],
  ['failed', 'The automation did not complete.'],
  ['skipped', 'The automation did not complete.'],
])('a click on a Button that opens nothing tells the person that the run %s', async (status, sentence) => {
  api.resolveButton.mockResolvedValue({ automation_id: 'bound', revision: 7, enabled: true, connectors: [] });
  api.invokeButton.mockResolvedValue('accepted');
  api.buttonResult.mockResolvedValue({ status });
  render(
    <ButtonControl workspace='w' database='d' row='one' field='send' caps={{ ...extended, buttonInteractions: true }} />
  );
  fireEvent.click(await screen.findByText('Run now'));
  await screen.findByText(sentence);
  expect(screen.getByRole('status').textContent).toBe(sentence);
  expect(api.buttonResult).toHaveBeenCalledTimes(1);
  expect(api.buttonResult).toHaveBeenCalledWith(
    'w',
    'd',
    'one',
    'send',
    api.invokeButton.mock.calls[0][4].request_id,
    expect.any(AbortSignal)
  );
});

test('a status that cannot be read is named and can be checked again', async () => {
  api.buttonResult.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ status: 'succeeded' });
  render(<ButtonResult workspace='w' database='d' row='one' field='send' requestId='key' hasOpenTarget={false} />);
  await screen.findByText('The status of this run could not be read.');
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await screen.findByText('Automation completed.');
  expect(screen.queryByRole('button')).toBeNull();
  expect(api.buttonResult.mock.calls[1]).toEqual(api.buttonResult.mock.calls[0]);
});

test('only Cloud itself can tell a click that its automation was deleted', async () => {
  const deleted = { code: -2, httpStatus: 200, sourceDomain: 'appflowy.server', message: 'Record not found' };
  const missingAddress = { code: 404, httpStatus: 404, sourceDomain: 'http', message: 'Request failed' };

  api.resolveButton
    .mockResolvedValueOnce({
      automation_id: 'bound',
      revision: 4,
      enabled: true,
      connectors: [],
      confirmation: 'Send the report?',
    })
    .mockRejectedValue(deleted);
  api.invokeButton.mockRejectedValueOnce(missingAddress).mockRejectedValue(deleted);
  render(
    <ButtonControl workspace='w' database='d' row='one' field='send' caps={{ ...extended, buttonInteractions: true }} />
  );
  await screen.findByText('Send the report?');
  fireEvent.click(screen.getByText('Run now'));
  fireEvent.click(await screen.findByText('Retry'));
  fireEvent.click(await screen.findByText('Reload saved version'));
  await screen.findByText('This button has no automation.');
  expect(api.invokeButton).toHaveBeenCalledTimes(2);
});

test.each(['default', 'override', 'unbound'])(
  'a Button preserves its created-row destination when editing a %s rule',
  async (scope) => {
    const selected = {
      ...rule,
      trigger: { type: 'button', field_id: 'send' },
      actions: [
        { type: 'create_row', database_id: 'dest', view_id: 'grid', properties: [] },
        { type: 'notify', notify_actor: true },
      ],
    };
    const options = {
      automation_id: scope === 'default' ? selected.id : 'another',
      open_target: { type: 'created_row', action_index: 0 },
    };

    jest.mocked(useDatabaseFields).mockReturnValue({
      get: () => ({ get: () => ({ get: () => ({ toJSON: () => options }) }) }),
    } as unknown as ReturnType<typeof useDatabaseFields>);
    api.list.mockResolvedValue({ items: [selected] });
    api.get.mockResolvedValue(selected);
    api.databases.mockResolvedValue({ databases: [], has_more: false });
    api.fields.mockResolvedValue([]);
    render(
      <RuleManager
        workspace='w'
        database='d'
        rowScope={scope === 'override' ? row : undefined}
        caps={{ ...extended, buttonInteractions: true }}
      />
    );
    fireEvent.click(await screen.findByText('Existing'));
    fireEvent.click(await screen.findByText('Move down'));
    expect(screen.getByText('Save').disabled).toBe(scope !== 'unbound');
    if (scope !== 'unbound') expect(screen.getByRole('alert').textContent).toContain('created by action 1');
    fireEvent.click(screen.getByText('Move up'));
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getAllByText('Remove action')[0]);
    expect(screen.getByText('Save').disabled).toBe(scope !== 'unbound');
  }
);

test('navigation accepts bounded HTTP(S) destinations and non-nil stable typed targets', () => {
  expect(validButtonUrl('https://example.org/a?b=2')).toBe(true);
  for (const value of [
    'https://example.org/a\u008fb',
    'https://example.org/a\u00a0b',
    'mailto:test@example.org',
    '/app/x',
    'https://user@example.org',
    'https://@example.org',
    'https://example.org/\nnext',
    'https://e.org/' + 'é'.repeat(1024),
    String.raw`https://example.org\path`,
  ])
    expect(validButtonUrl(value)).toBe(false);
  expect(readButtonOpenTarget({ type: 'created_row', action_index: 4 })).toBeDefined();
  expect(readButtonOpenTarget({ type: 'created_row', action_index: 5 })).toBeUndefined();
  expect(readButtonResultTarget({ type: 'created_row', action_index: 0 })).toBeUndefined();
  expect(readButtonResultTarget({ type: 'page', view_id: '00000000-0000-0000-0000-000000000000' })).toBeUndefined();
});

test('field authors can save, clear and preserve negotiated Button confirmation and destinations', async () => {
  const save = jest.fn();

  jest.mocked(useUpdateButtonTypeOption).mockReturnValue(save);
  jest
    .mocked(useDatabaseContextOptional)
    .mockReturnValue({ workspaceId: 'w', canWrite: true } as ReturnType<typeof useDatabaseContextOptional>);
  const setup = (features: string[], options: Record<string, unknown>) => {
    const snapshot = {
      status: 'ready',
      info: {
        enable_database_automations: true,
        database_automation_triggers: ['button'],
        database_automation_actions: ['notify'],
        database_automation_scope_features: features,
      },
    } as ReturnType<typeof getServerInfoSnapshot>;

    jest.mocked(getServerInfoSnapshot).mockReturnValue(snapshot);
    jest
      .mocked(useFieldSelector)
      .mockReturnValue({ field: { get: () => ({ get: () => ({ toJSON: () => options }) }) } } as unknown as ReturnType<
        typeof useFieldSelector
      >);
    save.mockImplementation((patch) => Object.assign(options, patch));
    return render(<ButtonDefaults fieldId='send' />);
  };

  const base = ['row_scoped_v1'],
    advanced = [...base, 'button_interactions_v1'];
  const future = { type: 'url', url: 'https://example.org', extra: 1 };
  const liveOptions = { label: 'Schedule', automation_id: 'old', confirmation: 'Original', open_target: future };
  const first = setup(base, liveOptions);

  await waitFor(() => expect(screen.getByText('Save').disabled).toBe(false));
  expect(screen.queryByLabelText('Confirmation message')).toBeNull();
  fireEvent.change(screen.getByLabelText('Button label'), { target: { value: 'Review' } });
  liveOptions.automation_id = 'collaborator';
  first.rerender(<ButtonDefaults fieldId='send' />);
  fireEvent.click(screen.getByText('Save'));
  expect(save).toHaveBeenLastCalledWith({ label: 'Review' });
  expect(liveOptions.automation_id).toBe('collaborator');
  first.unmount();
  const unknown = setup(advanced, { label: 'Schedule', confirmation: 'Original', open_target: future });

  await screen.findByText('The destination is unavailable.');
  await waitFor(() => expect(screen.getByText('Save').disabled).toBe(false));
  fireEvent.change(screen.getByLabelText('Confirmation message'), { target: { value: 'Changed' } });
  fireEvent.click(screen.getByText('Save'));
  expect(save).toHaveBeenLastCalledWith({ confirmation: 'Changed' });
  unknown.unmount();
  const workspace = '9084d361-3b4c-4256-ad58-06912829e56b';

  jest
    .mocked(useDatabaseContextOptional)
    .mockReturnValue({ workspaceId: workspace, canWrite: true } as ReturnType<typeof useDatabaseContextOptional>);
  setup(advanced, {});
  await waitFor(() => expect(screen.getByText('Save').disabled).toBe(false));
  const confirmation = screen.getByLabelText('Confirmation message');

  fireEvent.change(confirmation, { target: { value: '🌿'.repeat(257) } });
  expect(screen.getByText('Save').disabled).toBe(true);
  fireEvent.change(confirmation, { target: { value: '🌿'.repeat(256) } });
  fireEvent.change(screen.getByLabelText(strings.databaseAutomation.afterSuccess), { target: { value: 'url' } });
  const url = screen.getByLabelText(strings.databaseAutomation.openKind.url);

  fireEvent.change(url, { target: { value: 'file:///tmp/example' } });
  expect(screen.getByText('Save').disabled).toBe(true);
  fireEvent.change(url, { target: { value: 'https://example.org' } });
  fireEvent.click(screen.getByText('Save'));
  expect(save).toHaveBeenLastCalledWith({
    confirmation: '🌿'.repeat(256),
    open_target: { type: 'url', url: 'https://example.org' },
  });
  fireEvent.change(confirmation, { target: { value: '' } });
  fireEvent.change(screen.getByLabelText(strings.databaseAutomation.afterSuccess), { target: { value: '' } });
  fireEvent.click(screen.getByText('Save'));
  expect(save).toHaveBeenLastCalledWith({ confirmation: '', open_target: null });
  const tab = '67bed5eb-6c5a-426c-922d-13552dc1f809';

  fireEvent.change(screen.getByLabelText(strings.databaseAutomation.afterSuccess), { target: { value: 'page' } });
  fireEvent.change(screen.getByLabelText(strings.databaseAutomation.pageId), {
    target: { value: `${window.location.origin}/app/${workspace}/${row}?v=${tab}` },
  });
  fireEvent.click(screen.getByText('Save'));
  expect(save).toHaveBeenLastCalledWith({ open_target: { type: 'page', view_id: tab } });
});

test('a pending Button only reads six times until the member checks the same receipt again', async () => {
  jest.useFakeTimers();
  try {
    api.buttonResult.mockResolvedValue({ status: 'running', target: { type: 'url', url: 'https://example.org/' } });
    render(<ButtonResult workspace='w' database='d' row='one' field='send' requestId='receipt' hasOpenTarget />);
    await act(async () => undefined);
    for (const delay of [1000, 2000, 4000, 8000, 8000])
      await act(async () => {
        jest.advanceTimersByTime(delay);
      });
    expect(api.buttonResult).toHaveBeenCalledTimes(6);
    await act(async () => {
      jest.advanceTimersByTime(120_000);
    });
    expect(api.buttonResult).toHaveBeenCalledTimes(6);
    expect(screen.getByRole('status').textContent).toBe('Run queued.');
    api.buttonResult.mockResolvedValue({ status: 'succeeded', target: { type: 'url', url: 'https://example.org/' } });
    fireEvent.click(screen.getByText('Check again'));
    await act(async () => undefined);
    expect(screen.getByRole('link').getAttribute('href')).toBe('https://example.org/');
    expect(api.buttonResult).toHaveBeenLastCalledWith('w', 'd', 'one', 'send', 'receipt', expect.any(AbortSignal));
    expect(api.invokeButton).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

function interactiveButtonField() {
  const snapshot = {
    status: 'ready',
    info: {
      enable_database_automations: true,
      database_automation_triggers: ['button'],
      database_automation_actions: ['notify'],
      database_automation_scope_features: ['row_scoped_v1', 'button_interactions_v1'],
    },
  } as ReturnType<typeof getServerInfoSnapshot>;

  jest.mocked(getServerInfoSnapshot).mockReturnValue(snapshot);
  jest.mocked(useCurrentUserOptional).mockReturnValue({ uuid: 'clicker' } as ReturnType<typeof useCurrentUserOptional>);
  jest
    .mocked(useDatabaseContextOptional)
    .mockReturnValue({ workspaceId: 'w' } as ReturnType<typeof useDatabaseContextOptional>);
  const field = { get: (key: string) => (key === 'name' ? 'Approve' : undefined) } as unknown as YDatabaseField;

  return field;
}

test('only an intentional connector-free cell click runs the Button once; a later click has a fresh UUID', async () => {
  const field = interactiveButtonField();
  const binding = { automation_id: 'bound', revision: 7, enabled: true, connectors: [] };

  api.list.mockResolvedValue({ items: [] });
  api.resolveButton.mockResolvedValue(binding);
  api.invokeButton.mockRejectedValueOnce(new Error('lost response')).mockResolvedValue('accepted');
  render(<ButtonCell field={field} fieldId='send' rowId='one' />, { wrapper: ButtonDialogHost });
  expect(api.invokeButton).not.toHaveBeenCalled();
  const cell = screen.getByRole('button', { name: 'Approve' });

  act(() => {
    fireEvent.click(cell);
    fireEvent.click(cell);
  });
  const retry = await screen.findByRole('button', { name: 'Retry' });

  expect(api.invokeButton).toHaveBeenCalledTimes(1);
  const first = api.invokeButton.mock.calls[0][4];

  fireEvent.click(retry);
  await screen.findByText('Run queued.');
  expect(api.invokeButton).toHaveBeenCalledTimes(2);
  expect(api.invokeButton.mock.calls[1][4]).toEqual(first);
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await screen.findByText('Run queued.');
  expect(api.invokeButton).toHaveBeenCalledTimes(3);
  expect(api.invokeButton.mock.calls[2][4].request_id).not.toBe(first.request_id);
  expect(api.resolveButton).toHaveBeenCalledTimes(2);
});

test('a settings mount and a saved-rule reload never arm a one-click invocation', async () => {
  api.list.mockResolvedValue({ items: [] });
  api.resolveButton.mockResolvedValue({ automation_id: 'shared', revision: 1, enabled: true, connectors: [] });
  render(
    <ButtonControl workspace='w' database='d' row='one' field='send' caps={{ ...extended, buttonInteractions: true }} />
  );
  await screen.findByText('Run now');
  fireEvent.click(screen.getByText('Set up for this row'));
  await screen.findByLabelText('Name');
  expect(api.invokeButton).not.toHaveBeenCalled();
});

test('stale one-click metadata must be reviewed and clicked again even when the current Button has no prompt', async () => {
  api.list.mockResolvedValue({ items: [] });
  api.resolveButton.mockResolvedValue({ automation_id: 'r', enabled: true, revision: 9, connectors: [] });
  api.invokeButton
    .mockRejectedValueOnce({ code: 1008, diagnosticMessage: 'Invalid request:automation_revision_conflict:r:9' })
    .mockResolvedValue('accepted');
  render(
    <ButtonControl
      workspace='w'
      database='d'
      row='one'
      field='send'
      initialClickId='gesture'
      caps={{ ...extended, buttonInteractions: true }}
    />
  );
  fireEvent.click(await screen.findByText('Reload saved version'));
  const reviewed = await screen.findByText('Run now');

  expect(api.invokeButton).toHaveBeenCalledTimes(1);
  fireEvent.click(reviewed);
  await screen.findByText('Run queued.');
  expect(api.invokeButton.mock.calls[0][4].request_id).toBe('gesture');
  expect(api.invokeButton.mock.calls[1][4].request_id).not.toBe('gesture');
});

test.each(['declined capability', 'requires confirmation', 'requires connection', 'disabled'])(
  'a cell gesture waits for review when %s',
  async (variant) => {
    api.list.mockResolvedValue({ items: [] });
    api.resolveButton.mockResolvedValue({
      automation_id: 'r',
      enabled: variant !== 'disabled',
      revision: 1,
      connectors: variant === 'requires connection' ? [{ action_index: 0, kind: 'gmail' }] : [],
      ...(variant === 'requires confirmation' ? { confirmation: 'Review?' } : {}),
    });
    jest.mocked(listConnections).mockResolvedValue([]);
    render(
      <ButtonControl
        workspace='w'
        database='d'
        row='one'
        field='send'
        initialClickId='click'
        caps={{ ...extended, buttonInteractions: variant !== 'declined capability' }}
      />
    );
    await screen.findByText(variant === 'disabled' ? 'This automation is disabled.' : 'Run now');
    expect(api.invokeButton).not.toHaveBeenCalled();
  }
);

test.each(['close', 'member'])('changing %s during resolution discards the original cell click', async (change) => {
  const field = interactiveButtonField();
  const binding = { automation_id: 'bound', revision: 1, enabled: true, connectors: [] };
  let resolve!: (value: typeof binding) => void;

  api.list.mockResolvedValue({ items: [] });
  api.resolveButton.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  const view = (row: string) => <ButtonCell field={field} fieldId='send' rowId={row} />;
  const { rerender } = render(view('one'), { wrapper: ButtonDialogHost });

  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(api.resolveButton).toHaveBeenCalledTimes(1));
  if (change === 'member') {
    jest
      .mocked(useCurrentUserOptional)
      .mockReturnValue({ uuid: 'new member' } as ReturnType<typeof useCurrentUserOptional>);
    rerender(view('one'));
  } else {
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  }

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await act(async () => resolve(binding));
  expect(api.invokeButton).not.toHaveBeenCalled();
  expect(api.resolveButton).toHaveBeenCalledTimes(1);
});

test('a press goes on for its own row when the cell shows another row meanwhile', async () => {
  const field = interactiveButtonField();
  const binding = { automation_id: 'bound', revision: 1, enabled: true, connectors: [] };
  let resolve!: (value: typeof binding) => void;

  api.list.mockResolvedValue({ items: [] });
  api.resolveButton.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  api.invokeButton.mockResolvedValue('accepted');
  const view = (row: string) => <ButtonCell field={field} fieldId='send' rowId={row} />;
  const { rerender } = render(view('one'), { wrapper: ButtonDialogHost });

  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(api.resolveButton).toHaveBeenCalledTimes(1));
  rerender(view('two'));
  await act(async () => resolve(binding));
  await screen.findByText('Run queued.');
  expect(api.invokeButton.mock.calls.map((call) => call.slice(0, 4))).toEqual([['w', 'd', 'one', 'send']]);
});

test('typed operands, aliases and template parts offer values the Worker can actually read', () => {
  const fields = [
    { id: 'button', name: 'Run', type: FieldType.Button },
    { id: 'title', name: 'Task', type: FieldType.RichText },
    { id: 'cost', name: 'Cost', type: FieldType.Number },
    { id: 'due', name: 'Due', type: FieldType.DateTime },
    { id: 'related', name: 'Related rows', type: FieldType.Relation },
    { id: 'virtual', name: 'Calculated', type: FieldType.Formula },
  ];
  const previous = [
    { type: 'define_variable', name: 'pages', value: { kind: 'field', field_id: 'related' } },
    { type: 'define_variable', name: 'renamedPages', value: { kind: 'variable', name: 'pages' } },
    {
      type: 'define_variable',
      name: 'total',
      value: {
        kind: 'formula',
        value: { operator: 'add', left: { kind: 'number', value: 1 }, right: { kind: 'number', value: 2 } },
      },
    },
    { type: 'define_variable', name: 'scalar', value: { kind: 'expression', expression: '1 + 2' } },
  ] as RuleAction[];
  const change = jest.fn();
  const editor = (literals: string[], value: PropertyValue, row = true, definition = false) => (
    <SourceValue {...{ fields, previous, literals, value, change, definition }} expressionFields={row ? fields : []} />
  );
  const options = (label: string) =>
    Array.from(screen.getByLabelText(label).options)
      .map((o) => o.value)
      .filter(Boolean);
  const typed = (operator: 'add' | 'add_days'): PropertyValue => ({
    kind: 'formula',
    value: { operator, left: { kind: 'number', value: 1 }, right: { kind: 'number', value: 2 } },
  });
  const ui = render(editor(['number'], { kind: 'field', field_id: 'cost' }));

  expect(options('Value')).toEqual(['cost']);
  ui.rerender(editor(['number'], { kind: 'variable', name: 'total' }));
  expect(options('Value')).toEqual(['total', 'scalar']);
  ui.rerender(editor(['relation'], { kind: 'variable', name: 'pages' }));
  expect(options('Value')).toEqual(['pages', 'renamedPages']);
  ui.rerender(editor(['text'], { kind: 'text', value: '' }, false));
  expect(options('Value source')).not.toContain('field');
  ui.rerender(editor(['text'], { kind: 'field', field_id: 'related' }, true, true));
  expect(options('Value')).toEqual(['title', 'cost', 'due', 'related']);
  ui.rerender(editor(['number'], typed('add')));
  expect(options(strings.databaseAutomation.operator)).toEqual(['add', 'subtract', 'multiply', 'divide']);
  ui.rerender(editor(['date_time'], typed('add_days')));
  expect(options(strings.databaseAutomation.operator)).toEqual(['add_days']);
  ui.rerender(editor(['number', 'date_time'], typed('add'), true, true));
  fireEvent.change(screen.getByLabelText(strings.databaseAutomation.operator), { target: { value: 'add_days' } });
  expect(change).toHaveBeenLastCalledWith({
    kind: 'formula',
    value: { operator: 'add_days', left: { kind: 'event_time' }, right: { kind: 'number', value: 2 } },
  });
  ui.rerender(
    <TextFields
      label='Message'
      value={{ parts: [{ type: 'field', field_id: 'title' }] }}
      fields={fields}
      previous={previous}
      change={change}
    />
  );
  expect(options('Value')).toEqual(['title', 'cost', 'due', 'related']);
  ui.rerender(
    <TextFields
      label='Message'
      value={{ parts: [{ type: 'text', value: '' }] }}
      fields={[]}
      previous={previous}
      change={change}
    />
  );
  expect(options('Value source')).not.toContain('field');
});

test('rich text saves stable choices and a formula using the triggering row in an eligible action', async () => {
  const id = '825119c1-c9e1-4bcd-b54c-b31ba43ee9de';
  const writes = jest.fn();

  jest
    .mocked(getWorkspaceGroups)
    .mockResolvedValue({ groups: [{ group_id: id, name: 'Reviewers' }] } as Awaited<
      ReturnType<typeof getWorkspaceGroups>
    >);
  function Editor() {
    const [value, update] = useState<AutomationText>({ parts: [{ type: 'text', value: '' }] });

    return (
      <RichActionContext.Provider value={{ workspace: 'w', rich: true, related: true }}>
        <TextFields
          label='Message'
          value={value}
          fields={[{ id: 'related', name: 'Projects', type: FieldType.Relation }]}
          previous={[]}
          change={(v) => {
            writes(v);
            update(v);
          }}
        />
      </RichActionContext.Provider>
    );
  }

  render(<Editor />);
  fireEvent.change(screen.getByLabelText('Value source'), { target: { value: 'group' } });
  const option = await screen.findByRole('option', { name: 'Reviewers' });

  fireEvent.change(option.parentElement!, { target: { value: id } });
  expect(getWorkspaceGroups).toHaveBeenCalledWith('w');
  expect(writes).toHaveBeenLastCalledWith({ parts: [{ type: 'group', group_id: id }] });
  fireEvent.click(screen.getByRole('button', { name: strings.databaseAutomation.addPart }));
  fireEvent.change(screen.getAllByLabelText('Value source')[1], { target: { value: 'expression' } });
  expect(screen.getByRole('option', { name: 'Projects' }).value).toBe('related');
  fireEvent.change(screen.getByLabelText('Formula expression'), { target: { value: 'prop("related").length()' } });
  expect(writes).toHaveBeenLastCalledWith({
    parts: [
      { type: 'group', group_id: id },
      { type: 'expression', expression: 'prop("related").length()' },
    ],
  });
});
test.each([
  ['a guest', Role.Guest, false],
  ['a member', Role.Member, true],
])('offers groups for a text to %s: %s %s', (_, role, offered) => {
  jest.mocked(getWorkspaceGroups).mockReturnValue(new Promise(() => undefined));
  jest.mocked(useUserWorkspaceInfoOptional).mockReturnValue({
    workspaces: [
      { id: 'other', role: Role.Owner },
      { id: 'w', role },
    ],
  } as ReturnType<typeof useUserWorkspaceInfoOptional>);
  render(
    <RichActionContext.Provider value={{ workspace: 'w', rich: true, related: false }}>
      <TextFields
        label='Message'
        value={{
          parts: [
            { type: 'text', value: 'For' },
            { type: 'group', group_id: 'reviewers' },
          ],
        }}
        fields={[]}
        previous={[]}
        change={jest.fn()}
      />
    </RichActionContext.Provider>
  );
  const [text, group] = screen.getAllByLabelText('Value source');

  expect(within(text).queryByRole('option', { name: 'Group' }) !== null).toBe(offered);
  // What the text already has stays as it is, under its name.
  expect(group.value).toBe('group');
  within(group).getByRole('option', { name: 'Group' });
});
test('a mention search uses the current workspace and type, and ignores an older outstanding lookup', async () => {
  const build = (name: string, id: string) =>
    ({ sections: [{ items: [{ title: name, mention: { type: 'page', page_id: id } }] }] } as unknown as Awaited<
      ReturnType<typeof searchMentions>
    >);
  let deliver!: (value: Awaited<ReturnType<typeof searchMentions>>) => void;

  jest
    .mocked(searchMentions)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        })
    )
    .mockResolvedValueOnce(build('New page', 'new-id'));
  const change = jest.fn();
  const show = (workspace: string) => (
    <RichActionContext.Provider value={{ workspace, rich: true, related: false }}>
      <TextFields
        label='Message'
        value={{ parts: [{ type: 'page', view_id: '' }] }}
        fields={[]}
        previous={[]}
        change={change}
      />
    </RichActionContext.Provider>
  );
  const view = render(show('first'));

  await waitFor(() => expect(searchMentions).toHaveBeenCalledTimes(1));
  view.rerender(show('second'));
  expect(await screen.findByRole('option', { name: 'New page' })).toBeTruthy();
  expect(jest.mocked(searchMentions).mock.calls[0][2]?.signal?.aborted).toBe(true);
  await act(async () => deliver(build('Old page', 'old-id')));
  expect(screen.queryByRole('option', { name: 'Old page' })).toBeNull();
  expect(searchMentions).toHaveBeenLastCalledWith(
    'second',
    { query: '', include: ['page', 'database'], limit: 20 },
    expect.anything()
  );
});

describe('names of mentions', () => {
  type Answer = Awaited<ReturnType<typeof searchMentions>>;
  const answer = (...items: { title: string; mention: object }[]) => ({ sections: [{ items }] } as unknown as Answer);
  const views = [
    { view_id: 'roadmap', name: 'Roadmap', layout: ViewLayout.Document },
    { view_id: 'plans', name: 'Plans', layout: ViewLayout.Document },
    { view_id: 'tasks', name: 'Tasks', layout: ViewLayout.Grid, extra: { is_database_container: true } },
    { view_id: 'board', name: 'By status', layout: ViewLayout.Board, parent_view_id: 'tasks' },
  ] as View[];

  const show = (saved: TextPart[]) => {
    const changed = jest.fn();

    function Editor() {
      const [value, update] = useState<AutomationText>({ parts: saved });

      return (
        <RichActionContext.Provider value={{ workspace: 'w', rich: true, related: false }}>
          <TextFields
            label='Message'
            value={value}
            fields={[]}
            previous={[]}
            change={(next) => {
              changed(next);
              update(next);
            }}
          />
        </RichActionContext.Provider>
      );
    }

    render(<Editor />);
    return changed;
  };

  const chosen = () =>
    screen.getAllByRole('combobox', { name: 'Value' }).map((list) => list.selectedOptions[0].textContent);

  beforeEach(() => {
    const loadViewMeta = async (id: string) => {
      const view = views.find((view) => view.view_id === id);

      if (!view) throw new Error('not found');
      return view;
    };

    jest
      .mocked(useDatabaseContextOptional)
      .mockReturnValue({ loadViewMeta } as unknown as ReturnType<typeof useDatabaseContextOptional>);
  });

  test('a mention that no search lists has its name in the list and in the preview', async () => {
    jest.mocked(searchMentions).mockResolvedValue(answer());
    const changed = show([
      { type: 'person', user_id: '8c313732-df09-445c-b6d1-21fff973252b' },
      { type: 'page', view_id: 'roadmap' },
      { type: 'page', view_id: 'board' },
      { type: 'page', view_id: 'deleted' },
      { type: 'person', user_id: 'left' },
    ]);

    expect(chosen()).toEqual(['Avery', 'Loading…', 'Loading…', 'Loading…', 'Saved choice']);
    expect(renderHook(() => useMentionableUsers()).result.current.fetchUsers).toHaveBeenCalled();
    await waitFor(() => expect(chosen()).toEqual(['Avery', 'Roadmap', 'Tasks', 'Saved choice', 'Saved choice']));
    expect(screen.getByLabelText('Template preview').textContent).toBe('@Avery@Roadmap@Tasks@Page@People');
    expect(changed).not.toHaveBeenCalled();
  });

  test('a chosen page keeps its name while another one is searched', async () => {
    jest.useFakeTimers();
    try {
      jest
        .mocked(searchMentions)
        .mockImplementation(async (_, { query }) =>
          query ? answer() : answer({ title: 'Plans', mention: { type: 'page', page_id: 'plans' } })
        );
      const changed = show([{ type: 'page', view_id: '' }]);

      await act(async () => undefined);
      expect(chosen()).toEqual(['—']);
      await act(async () =>
        fireEvent.change(screen.getByRole('combobox', { name: 'Value' }), { target: { value: 'plans' } })
      );
      fireEvent.change(screen.getByLabelText('Find a mention'), { target: { value: 'road' } });
      await act(async () => {
        jest.advanceTimersByTime(200);
      });
      expect(searchMentions).toHaveBeenLastCalledWith(
        'w',
        expect.objectContaining({ query: 'road' }),
        expect.anything()
      );
      expect(chosen()).toEqual(['Plans']);
      expect(changed.mock.calls).toEqual([[{ parts: [{ type: 'page', view_id: 'plans' }] }]]);
    } finally {
      jest.useRealTimers();
    }
  });
});

test('a page can be mentioned by a tab of a database, not by the hidden view of a dashboard widget', async () => {
  const view = (view_id: string, extra: object, children: View[] = []) =>
    ({ view_id, name: 'Tasks', layout: ViewLayout.Grid, extra, children } as unknown as View);
  const outline = [
    view('page', { is_database_container: true }, [view('widget', { dashboard_owner: 'summary' }), view('grid', {})]),
  ];
  const mention = (database_view_id: string) => ({
    title: 'Tasks',
    mention: { type: 'database', database_id: 'd', database_view_id },
  });

  jest.mocked(searchMentions).mockResolvedValue({
    sections: [{ items: [mention('widget'), mention('grid')] }],
  } as unknown as Awaited<ReturnType<typeof searchMentions>>);
  render(
    <AppOutlineReaderContext.Provider value={() => outline}>
      <RichActionContext.Provider value={{ workspace: 'w', rich: true, related: false }}>
        <TextFields
          label='Message'
          value={{ parts: [{ type: 'page', view_id: '' }] }}
          fields={[]}
          previous={[]}
          change={jest.fn()}
        />
      </RichActionContext.Provider>
    </AppOutlineReaderContext.Provider>
  );
  await screen.findByRole('option', { name: 'Tasks' });
  expect(Array.from(screen.getByLabelText('Value').options, (option) => option.value)).toEqual(['', 'grid']);
});

test('capabilities protect older clients and validate rich text dates, IDs, schedules and action-specific fields', () => {
  const rich = ruleCapabilities({
    enable_database_automations: true,
    database_automation_triggers: ['row_created'],
    database_automation_actions: ['notify', 'define_variable'],
    database_automation_value_features: ['rich_action_text_v1', 'formula_related_inputs_v1'],
  } as ServerInfo);

  function withParts(parts: TextPart[]) {
    return {
      ...rule,
      actions: [{ type: 'notify', user_ids: ['825119c1-c9e1-4bcd-b54c-b31ba43ee9de'], message_template: { parts } }],
    };
  }

  const id = '825119c1-c9e1-4bcd-b54c-b31ba43ee9de';
  const saved = withParts([
    { type: 'date', value: '2028-02-29' },
    { type: 'date' },
    { type: 'page', view_id: id },
    { type: 'group', group_id: id },
    { type: 'person', user_id: id },
  ]);

  expect(canEditRule(saved, caps)).toBe(false);
  expect(canEditRule(saved, rich)).toBe(true);
  expect(validRule(saved)).toBe(true);
  for (const part of [
    { type: 'date', value: '2027-02-29' },
    { type: 'group', group_id: 'label' },
    { type: 'expression', expression: '' },
  ] as TextPart[])
    expect(validRule(withParts([part]))).toBe(false);
  const template = { parts: [{ type: 'date' } as TextPart] };

  expect(
    validRule({ ...rule, actions: [{ type: 'slack', connection_id: id, channel_id: 'test', message: template }] })
  ).toBe(false);
  expect(
    validRule({
      ...rule,
      actions: [{ type: 'connected_email', connection_id: id, to: [template], message: 'ok', subject: 'subject' }],
    })
  ).toBe(false);
  const scheduled = (expression: string) => ({
    ...withParts([{ type: 'expression', expression }]),
    trigger: { type: 'scheduled' },
  });

  expect(scheduleRequiresSourceRow(scheduled('now()'))).toBe(false);
  expect(scheduleRequiresSourceRow(scheduled('prop("related").length()'))).toBe(true);
});

test('field refresh at the second page preserves the next destination offset', async () => {
  api.databases.mockImplementation(async (_workspace, offset) => ({
    databases: Array.from({ length: 50 }, (_, i) => ({ database_id: String(offset + i), views: [] })),
    has_more: offset < 100,
  }));
  api.fields.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
  const { result, rerender } = renderHook(({ db }: { db?: string }) => useDestinationSchema('w', db), {
    initialProps: { db: undefined as string | undefined },
  });

  await waitFor(() => expect(result.current.dbs.length).toBe(50));
  act(() => result.current.loadMore());
  await waitFor(() => expect(result.current.dbs.length).toBe(100));
  rerender({ db: '7' });
  await waitFor(() => expect(result.current.fieldsErr).toBe(true));
  await act(async () => result.current.retryFields());
  await act(async () => result.current.loadMore());
  await waitFor(() =>
    expect(result.current.dbs.map((d) => Number(d.database_id))).toEqual(Array.from({ length: 150 }, (_, i) => i))
  );
});

describe('lists of other databases', () => {
  const page = (offset: number, has_more: boolean, ...more: string[]) => ({
    databases: [...Array.from({ length: 50 - more.length }, (_, i) => `other-${offset + i}`), ...more].map((id) => ({
      database_id: id,
      views: [{ view_id: id + '-view', name: id }],
    })),
    has_more,
  });
  const everyRow = (database_id: string): RuleAction => ({
    type: 'edit_row',
    database_id,
    row: { type: 'matching', conditions: [] },
    properties: [{ field_id: 'state', value: { kind: 'single_select', value: 'done' } }],
  });
  const state = (...options: string[]) => [
    {
      id: 'state',
      name: 'State',
      field_type_id: FieldType.SingleSelect,
      type_option: { content: { options: options.map((name) => ({ id: name.toLowerCase(), name })) } },
    },
  ];
  const open = async (actions: RuleAction[], enabled = true) => {
    const saved = { ...rule, actions, enabled };

    api.list.mockResolvedValue({ items: [saved] });
    api.get.mockResolvedValue(saved);
    fullManager();
    fireEvent.click(await screen.findByText('Existing'));
    await screen.findByLabelText('Name');
  };

  const offsets = () => api.databases.mock.calls.map(([, offset]) => offset);

  test('a saved target on a later page is found without a click, and its rows can be confirmed', async () => {
    api.databases.mockImplementation(async (_, offset) => page(offset, true, ...(offset === 50 ? ['Clients'] : [])));
    api.fields.mockResolvedValue(state('Done'));
    await open([everyRow('Clients')], false);
    fireEvent.click(screen.getByLabelText('Enabled'));
    expect(await screen.findByLabelText(/edit every row.*Action 1 · Clients · State/)).toBeTruthy();
    expect(shown('Target database')).toEqual(['Clients']);
    expect(offsets()).toEqual([0, 50]);
    expect(screen.getByRole('button', { name: 'Load more' })).toBeTruthy();
  });

  test('a deleted target reads every page once and then shows as saved', async () => {
    let answer!: (value: ReturnType<typeof page>) => void;

    api.databases
      .mockResolvedValueOnce(page(0, true))
      .mockResolvedValueOnce(page(50, true))
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    api.fields.mockRejectedValue(new Error('deleted'));
    await open([everyRow('Clients')]);
    await waitFor(() => expect(offsets()).toEqual([0, 50, 100]));
    expect(shown('Target database')).toEqual(['Loading…']);
    await act(async () => answer(page(100, false)));
    expect(shown('Target database')).toEqual(['Saved choice']);
    expect(api.databases).toHaveBeenCalledTimes(3);
    expect(shown('Property')).toEqual(['Saved choice']);
    expect(screen.getByRole('alert').textContent).toContain('Could not load this list.');
  });

  test('a page that failed is requested again, and nothing is requested after the form was closed', async () => {
    let answer!: (value: ReturnType<typeof page>) => void;

    api.databases
      .mockResolvedValueOnce(page(0, true))
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    api.fields.mockResolvedValue(state('Done'));
    await open([everyRow('Clients')]);
    fireEvent.click(within(await screen.findByRole('alert')).getByRole('button', { name: 'Retry' }));
    expect(offsets()).toEqual([0, 50, 50]);
    expect(shown('Target database')).toEqual(['Loading…']);
    fireEvent.click(screen.getByText('Cancel'));
    expect(api.databases.mock.calls[2][2]?.aborted).toBe(true);
    await act(async () => answer(page(50, true)));
    expect(offsets()).toEqual([0, 50, 50]);
  });

  test('the steps of a form share each request', async () => {
    const mentions = (id: string): RuleAction => ({
      type: 'notify',
      notify_actor: true,
      message_template: {
        parts: [
          { type: 'person', user_id: id },
          { type: 'page', view_id: id },
          { type: 'group', group_id: id },
          { type: 'person', user_id: row },
          { type: 'page', view_id: row },
          { type: 'group', group_id: row },
        ],
      },
    });
    const slack: RuleAction = { type: 'slack', connection_id: 'team', channel_id: 'C1', message: 'Ready' };

    api.databases.mockResolvedValue(page(0, false, 'Clients'));
    api.fields.mockResolvedValue(state('Done'));
    jest
      .mocked(searchMentions)
      .mockResolvedValue({ sections: [] } as unknown as Awaited<ReturnType<typeof searchMentions>>);
    jest
      .mocked(getWorkspaceGroups)
      .mockResolvedValue({ groups: [] } as unknown as Awaited<ReturnType<typeof getWorkspaceGroups>>);
    jest.mocked(listConnections).mockResolvedValue([]);
    jest.mocked(queryIntegration).mockResolvedValue({ channels: [{ id: 'C1', name: 'general' }] });
    render(<RuleManager workspace='w' database='d' viewerUid='52' caps={{ ...extended, richActionText: true }} />);
    const saved = { ...rule, actions: Array.from({ length: 5 }, () => everyRow('Clients')) };

    api.list.mockResolvedValue({ items: [saved] });
    api.get.mockResolvedValueOnce(saved).mockResolvedValueOnce({
      ...rule,
      actions: [mentions('825119c1-c9e1-4bcd-b54c-b31ba43ee9de'), mentions(row), slack, { ...slack }],
    });
    fireEvent.click(await screen.findByText('Existing'));
    await waitFor(() => expect(screen.getAllByRole('option', { name: 'Done', hidden: true })).toHaveLength(5));
    expect(api.databases).toHaveBeenCalledTimes(1);
    expect(api.fields).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Cancel'));
    fireEvent.click(await screen.findByText('Existing'));
    await waitFor(() => expect(screen.getAllByRole('option', { name: 'general', hidden: true })).toHaveLength(2));
    expect(jest.mocked(searchMentions).mock.calls.map(([, request]) => request.include)).toEqual([
      ['person'],
      ['page', 'database'],
    ]);
    expect(getWorkspaceGroups).toHaveBeenCalledTimes(1);
    expect(listConnections).toHaveBeenCalledTimes(1);
    expect(queryIntegration).toHaveBeenCalledTimes(1);
  });

  test('properties are read again when the window gets the focus back, and stay visible until then', async () => {
    let answer!: (value: ReturnType<typeof state>) => void;

    api.databases.mockResolvedValue(page(0, false, 'Clients'));
    api.fields
      .mockResolvedValueOnce(state('Done'))
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
      .mockRejectedValueOnce(new Error('offline'));
    await open([everyRow('Clients'), everyRow('Clients')]);
    await waitFor(() => expect(shown('Option', within(screen.getByLabelText('Action 1')))).toEqual(['Done']));
    fireEvent.focus(window);
    expect(api.fields).toHaveBeenCalledTimes(2);
    expect(shown('Option', within(screen.getByLabelText('Action 1')))).toEqual(['Done']);
    await act(async () => answer(state('Done', 'Archived')));
    expect(screen.getAllByRole('option', { name: 'Archived', hidden: true })).toHaveLength(2);
    await act(async () => fireEvent.focus(window));
    expect(api.fields).toHaveBeenCalledTimes(3);
    expect(screen.getAllByRole('option', { name: 'Archived', hidden: true })).toHaveLength(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a database and a property without a name can be confirmed as untitled', async () => {
    api.databases.mockResolvedValue({ databases: [{ database_id: 'Clients', views: [] }], has_more: false });
    api.fields.mockResolvedValue([{ ...state('Done')[0], name: '' }]);
    await open([everyRow('Clients')], false);
    fireEvent.click(screen.getByLabelText('Enabled'));
    expect(await screen.findByLabelText(/edit every row.*Action 1 · Untitled · Untitled/)).toBeTruthy();
    expect(shown('Target database')).toEqual(['Untitled']);
    expect(shown('Property')).toEqual(['Untitled']);
  });

  test('says that a target may only be viewed until the person may edit it, and nothing when that is unknown', async () => {
    const access = (can_write: boolean) => ({ can_write } as Awaited<ReturnType<typeof getObjectPermission>>);
    const warning = 'You can only view this database. Choose one that you can edit.';

    api.databases.mockResolvedValue(page(0, false, 'Clients', 'Orders'));
    api.fields.mockResolvedValue(state('Done'));
    jest.mocked(getObjectPermission).mockImplementation(async (_, database) => {
      if (database === 'Orders') throw new Error('offline');
      return access(jest.mocked(getObjectPermission).mock.calls.length > 2);
    });
    await open([everyRow('Clients'), everyRow('Clients')]);
    await waitFor(() => expect(screen.getAllByText(warning)).toHaveLength(2));
    expect(getObjectPermission).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getAllByLabelText('Target database')[1], { target: { value: 'Orders' } });
    await waitFor(() => expect(getObjectPermission).toHaveBeenLastCalledWith('w', 'Orders', Types.Database));
    expect(screen.getAllByText(warning)).toHaveLength(1);
    await act(async () => fireEvent.focus(window));
    expect(screen.queryByText(warning)).toBeNull();
  });
});

test('grouped events use the server limits and canonical watched properties', () => {
  const update = (...field_ids: string[]) => ({ type: 'row_updated', field_ids });
  const group = (triggers: ReturnType<typeof update>[]) =>
    validRule({ ...rule, trigger: { type: 'row_events', triggers } });
  const unique = Array.from({ length: 9 }, (_, i) => update(String(i)));

  expect(group(unique.slice(0, 8))).toBe(true);
  expect(group(unique)).toBe(false);
  expect(group([update('a', 'b'), update('b', 'a')])).toBe(false);
  expect(group([update('a'), update('a', 'b')])).toBe(true);
  const watched = Array.from({ length: 33 }, (_, i) => String(i));

  expect(validRule({ ...rule, trigger: update(...watched.slice(0, 32)) })).toBe(true);
  expect(validRule({ ...rule, trigger: update(...watched) })).toBe(false);
  expect(group([update(...watched)])).toBe(false);
});

test('group controls prevent duplicate events, view-scoped deletion and a ninth trigger', async () => {
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Project changes' } });
  fireEvent.change(screen.getByLabelText('When'), { target: { value: 'row_events' } });
  const view = screen.getByLabelText('View');
  const child = screen.getAllByLabelText('When')[1];
  const add = screen.getByText('Add trigger');

  fireEvent.change(view, { target: { value: 'board' } });
  expect(child.querySelector('option[value="row_deleted"]')).toBeNull();
  fireEvent.change(view, { target: { value: '' } });
  fireEvent.change(child, { target: { value: 'row_deleted' } });
  expect(within(view).getByText('Work board').hasAttribute('disabled')).toBe(true);
  fireEvent.change(child, { target: { value: 'row_created' } });
  expect(within(view).getByText('Work board').hasAttribute('disabled')).toBe(false);
  fireEvent.click(add);
  expect(screen.getByRole('alert').textContent).toContain('duplicate trigger');
  expect(screen.getByText('Save').hasAttribute('disabled')).toBe(true);
  fireEvent.change(screen.getAllByLabelText('When')[2], { target: { value: 'row_updated' } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Save').hasAttribute('disabled')).toBe(false);
  for (let i = 2; i < 8; i++) fireEvent.click(add);
  expect(add.hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getAllByText('Remove trigger')[0]);
  expect(add.hasAttribute('disabled')).toBe(false);
});

test('delete events in a group exclude live-row conditions and actions', () => {
  const trigger = { type: 'row_events', triggers: [{ type: 'row_created' }, { type: 'row_deleted' }] };

  expect(validRule({ ...rule, trigger })).toBe(true);
  expect(validRule({ ...rule, trigger: { ...trigger, view_id: 'board' } })).toBe(false);
  expect(validRule({ ...rule, trigger, conditions: [{}] })).toBe(false);
  expect(
    validRule({
      ...rule,
      trigger,
      actions: [{ type: 'set_property', field_id: 'f', value: { kind: 'number', value: 1 } }],
    })
  ).toBe(false);
  expect(validRule({ ...rule, trigger, actions: [{ type: 'notify', person_field_ids: ['f'] }] })).toBe(false);
});

test('nested arithmetic variables must be defined before the consuming step', () => {
  const number = { kind: 'number', value: 1 };
  const definition = { type: 'define_variable', name: 'number', value: number };
  const operand: PropertyValue = {
    kind: 'formula',
    value: { operator: 'add', left: number, right: { kind: 'variable', name: 'number' } },
  };
  const consuming: RuleAction = {
    type: 'set_property',
    field_id: 'f',
    value: { kind: 'formula', value: { operator: 'add', left: operand, right: number } },
  };

  expect(validRule({ ...rule, actions: [definition, consuming] })).toBe(true);
  expect(validRule({ ...rule, actions: [consuming, definition] })).toBe(false);
  expect(validRule({ ...rule, actions: [consuming] })).toBe(false);
});

test.each(['reorder', 'remove'])('a pending webhook targets only its original step after %s', async (operation) => {
  const endpoint = { id: 'new', name: 'New', disabled: false, key_version: 1 };

  api.webhooks.mockResolvedValue({ items: [endpoint] });
  let finish!: () => void;

  api.createWebhook.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ endpoint, signing_secret: 'secret' });
      })
  );
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Draft' } });
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'webhook' } });
  fireEvent.click(screen.getByText('Register endpoint'));
  fireEvent.change(screen.getAllByLabelText('Name')[1], { target: { value: 'Register' } });
  fireEvent.change(screen.getByLabelText('HTTPS URL'), { target: { value: 'https://example.org' } });
  fireEvent.click(screen.getByText('Confirm'));
  fireEvent.click(screen.getByText('Add action'));
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'current draft' } });
  fireEvent.click(operation === 'reorder' ? screen.getByText('Move down') : screen.getAllByText('Remove action')[0]);
  await act(async () => finish());
  expect(screen.getAllByLabelText('Action').map((el) => (el as HTMLSelectElement).value)).toEqual(
    operation === 'reorder' ? ['notify', 'webhook'] : ['notify']
  );
  if (operation === 'reorder') {
    await waitFor(() => expect(screen.getByLabelText('Webhook endpoint').value).toBe('new'));
    expect(screen.getByDisplayValue('current draft')).toBeTruthy();
  }
});

test.each([-3, 409])(
  'a retired endpoint creation receipt (%s) refreshes the catalog and ends the retry',
  async (code) => {
    const endpoint = { id: 'registered', name: 'Sales', key_version: 2, disabled: false };

    api.webhooks.mockResolvedValue({ items: [] });
    api.createWebhook
      .mockRejectedValueOnce(new Error('lost create response'))
      .mockRejectedValueOnce({ code, message: 'webhook creation request already used' })
      .mockResolvedValue({ endpoint, signing_secret: 'new-key' });
    fullManager();
    fireEvent.click(await screen.findByText('New automation'));
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'webhook' } });
    function register() {
      fireEvent.click(screen.getByText('Register endpoint'));
      fireEvent.change(screen.getAllByLabelText('Name')[1], { target: { value: 'Sales' } });
      fireEvent.change(screen.getByLabelText('HTTPS URL'), { target: { value: 'https://example.org' } });
      fireEvent.click(screen.getByText('Confirm'));
    }

    register();
    await screen.findByRole('alert');
    api.webhooks.mockResolvedValue({ items: [endpoint] });
    fireEvent.click(screen.getByText('Confirm'));
    await screen.findByText(strings.databaseAutomation.checkEndpointAfterError);
    await screen.findByRole('option', { name: 'Sales' });
    expect(api.createWebhook.mock.calls[1]).toEqual(api.createWebhook.mock.calls[0]);
    expect(screen.queryByText('Confirm')).toBeNull();
    register();
    await screen.findByDisplayValue('new-key');
    expect(api.createWebhook.mock.calls[2][4]).not.toBe(api.createWebhook.mock.calls[0][4]);
  }
);

test('endpoint creation recovers the same request and rotation uses the confirmed version', async () => {
  const endpoint = { id: 'new', name: 'New', disabled: false, key_version: 7 };

  api.webhooks.mockResolvedValue({ items: [endpoint] });
  api.createWebhook
    .mockRejectedValueOnce({ code: 1008, message: 'Invalid URL' })
    .mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValue({ endpoint, signing_secret: 'secret' });
  api.rotateWebhook.mockRejectedValueOnce(new Error('version conflict')).mockResolvedValue({
    endpoint: { ...endpoint, key_version: 9 },
    signing_secret: 'rotated-key',
  });
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'webhook' } });
  fireEvent.click(screen.getByText('Register endpoint'));
  fireEvent.change(screen.getAllByLabelText('Name')[1], { target: { value: 'Register' } });
  fireEvent.change(screen.getByLabelText('HTTPS URL'), { target: { value: 'https://example.org' } });
  fireEvent.click(screen.getByText('Confirm'));
  await screen.findByRole('alert');
  const url = screen.getByLabelText('HTTPS URL');

  expect(url.matches(':disabled')).toBe(false);
  fireEvent.change(url, { target: { value: 'https://example.org/fixed' } });
  fireEvent.click(screen.getByText('Confirm'));
  await screen.findByRole('alert');
  expect(url.matches(':disabled')).toBe(true);
  expect(screen.getAllByLabelText('Name')[1].matches(':disabled')).toBe(true);
  fireEvent.click(screen.getByText('Confirm'));
  await screen.findByDisplayValue('secret');
  expect(api.createWebhook.mock.calls[1][4]).not.toBe(api.createWebhook.mock.calls[0][4]);
  expect(api.createWebhook.mock.calls[2]).toEqual(api.createWebhook.mock.calls[1]);
  expect(api.createWebhook.mock.calls[1][4]).toEqual(expect.any(String));
  await waitFor(() => expect(screen.getByText('Rotate signing secret').matches(':disabled')).toBe(false));
  fireEvent.click(screen.getByText('Rotate signing secret'));
  api.webhooks.mockResolvedValue({ items: [{ ...endpoint, key_version: 8 }] });
  fireEvent.click(screen.getByText('Confirm'));
  await screen.findByRole('alert');
  expect(api.rotateWebhook).toHaveBeenLastCalledWith('w', 'new', 7);
  await waitFor(() => expect(screen.queryByDisplayValue('secret')).toBeNull());
  await waitFor(() => expect(screen.getByText('Rotate signing secret').matches(':disabled')).toBe(false));
  fireEvent.click(screen.getByText('Rotate signing secret'));
  fireEvent.click(screen.getByText('Confirm'));
  await screen.findByDisplayValue('rotated-key');
  expect(api.rotateWebhook).toHaveBeenLastCalledWith('w', 'new', 8);
  fireEvent.click(screen.getByText('Delete endpoint'));
  expect(screen.getByText(strings.databaseAutomation.confirmRemoveEndpoint).textContent).toContain(
    'Automations that use it'
  );
  expect(api.removeWebhook).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Confirm'));
  await waitFor(() => expect(api.removeWebhook).toHaveBeenCalledWith('w', 'new'));
  expect(screen.queryByDisplayValue('rotated-key')).toBeNull();
  expect(screen.queryByText(/Signing secret .*New/)).toBeNull();
});

test('a refused deletion says that the endpoint is gone or belongs to another member', async () => {
  const existing = { ...rule, actions: [{ type: 'webhook', endpoint_id: 'theirs', message: 'Ready' }] };

  api.list.mockResolvedValue({ items: [existing] });
  api.get.mockResolvedValue(existing);
  api.webhooks.mockResolvedValue({ items: [] });
  api.removeWebhook.mockRejectedValue({ code: -2, message: 'Record not found:Automation webhook endpoint' });
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  fireEvent.click(await screen.findByText('Delete endpoint'));
  fireEvent.click(screen.getByText('Confirm'));
  expect((await screen.findByRole('alert')).textContent).toBe(strings.databaseAutomation.endpointNotYours);
  expect(screen.queryByText('Confirm')).toBeNull();
  // The saved endpoint stays until the person chooses another one.
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, { name: 'Renamed' }));
});

test('an endpoint name in bytes and a reserved header are explained before the server refuses them', async () => {
  api.webhooks.mockResolvedValue({ items: [] });
  render(<RuleManager workspace='w' database='d' caps={{ ...extended, webhookHeaders: true }} />);
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'webhook' } });
  fireEvent.click(screen.getByText('Register endpoint'));
  fireEvent.change(screen.getByLabelText('HTTPS URL'), { target: { value: 'https://example.org' } });
  const name = screen.getAllByLabelText('Name')[1];
  const confirm = screen.getByText('Confirm');
  const problem = (input: HTMLElement) =>
    document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent;

  fireEvent.change(name, { target: { value: '名'.repeat(54) } });
  expect(problem(name)).toBe(strings.databaseAutomation.nameTooLong);
  expect(confirm.disabled).toBe(true);
  fireEvent.change(name, { target: { value: '名'.repeat(53) } });
  expect(problem(name)).toBeUndefined();
  expect(confirm.disabled).toBe(false);

  fireEvent.click(screen.getByText('Add header'));
  const header = screen.getByLabelText('Header name');

  for (const reserved of ['Content-Type', 'User-Agent', 'cookie', 'TE', 'X-Forwarded-For', 'Webhook-Id']) {
    fireEvent.change(header, { target: { value: reserved } });
    expect(problem(header)).toBe(strings.databaseAutomation.headerReserved);
    expect(confirm.disabled).toBe(true);
  }

  for (const allowed of ['Authorization', 'X-Team', 'Content', 'X-Cookie']) {
    fireEvent.change(header, { target: { value: allowed } });
    expect(problem(header)).toBeUndefined();
    expect(confirm.disabled).toBe(false);
  }
});

test('a capability outage suspends the open draft and restores the edited form', async () => {
  jest.mocked(useCurrentUserOptional).mockReturnValue({ uuid: 'author' } as ReturnType<typeof useCurrentUserOptional>);
  jest
    .mocked(useUserWorkspaceInfoOptional)
    .mockReturnValue({ workspaces: [{ id: 'w', role: Role.Member }] } as ReturnType<
      typeof useUserWorkspaceInfoOptional
    >);
  const snapshot = {
    status: 'available',
    info: {
      enable_database_automations: true,
      database_automation_actions: ['notify'],
      database_automation_triggers: ['row_created'],
    },
  } as ReturnType<typeof getServerInfoSnapshot>;
  const store = jest.mocked(getServerInfoSnapshot);

  store.mockReturnValue(snapshot);
  const { rerender } = render(<AutomationButton />);

  fireEvent.click(screen.getByRole('button', { name: 'Automations' }));
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Keep this draft' } });
  store.mockReturnValue({ status: 'unavailable' });
  rerender(<AutomationButton />);
  expect(screen.getByDisplayValue('Keep this draft')).toBeTruthy();
  expect(screen.getByText('Save').matches(':disabled')).toBe(true);
  store.mockReturnValue(snapshot);
  rerender(<AutomationButton />);
  expect(screen.getByDisplayValue('Keep this draft')).toBeTruthy();
  expect(screen.getByText('Save').matches(':disabled')).toBe(false);
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create.mock.calls[0][3].name).toBe('Keep this draft'));
});

test.each([
  ['are offered to a member', Role.Member, true, true],
  ['are not offered to a guest', Role.Guest, true, false],
  ['are not offered while the server has them turned off', Role.Member, false, false],
])('the automations in the toolbar of a database %s', (_, role, enabled, offered) => {
  jest.mocked(useCurrentUserOptional).mockReturnValue({ uuid: 'author' } as ReturnType<typeof useCurrentUserOptional>);
  jest
    .mocked(useUserWorkspaceInfoOptional)
    .mockReturnValue({ workspaces: [{ id: 'w', role }] } as ReturnType<typeof useUserWorkspaceInfoOptional>);
  jest.mocked(getServerInfoSnapshot).mockReturnValue({
    status: 'available',
    info: {
      enable_database_automations: enabled,
      database_automation_actions: ['notify'],
      database_automation_triggers: ['row_created'],
    },
  } as ReturnType<typeof getServerInfoSnapshot>);
  render(<AutomationButton />);
  expect(!!screen.queryByRole('button', { name: strings.databaseAutomation.title })).toBe(offered);
});

function openDialog(options?: RenderOptions) {
  jest
    .mocked(useCurrentUserOptional)
    .mockReturnValue({ uuid: 'author', attributionUid: '52' } as ReturnType<typeof useCurrentUserOptional>);
  jest
    .mocked(useUserWorkspaceInfoOptional)
    .mockReturnValue({ workspaces: [{ id: 'w', role: Role.Member }] } as ReturnType<
      typeof useUserWorkspaceInfoOptional
    >);
  jest.mocked(getServerInfoSnapshot).mockReturnValue({
    status: 'available',
    info: {
      enable_database_automations: true,
      database_automation_actions: ['notify', 'set_property', 'define_variable'],
      database_automation_triggers: ['row_created', 'scheduled'],
    },
  } as ReturnType<typeof getServerInfoSnapshot>);
  const ui = render(<AutomationButton />, options);

  fireEvent.click(screen.getByRole('button', { name: 'Automations' }));
  return ui;
}

const question = () => within(screen.getByRole('alertdialog', { name: 'Unsaved changes' }));
const dismissals: [string, () => unknown][] = [
  ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
  ['the X', () => fireEvent.click(screen.getByRole('button', { name: 'Close' }))],
  ['a press beside the dialog', () => fireEvent.pointerDown(document.querySelector('[data-slot=dialog-overlay]')!)],
];

test.each(dismissals)('%s asks before it drops a changed automation', async (_, dismiss) => {
  api.list.mockResolvedValue({ items: [rule] });
  api.get.mockResolvedValue(rule);
  openDialog();
  fireEvent.click(await screen.findByText('Existing'));
  await screen.findByLabelText('Name');
  dismiss();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('alertdialog')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Automations' }));
  fireEvent.click(await screen.findByText('Existing'));
  const name = await screen.findByLabelText('Name');

  name.focus();
  fireEvent.change(name, { target: { value: 'Changed' } });
  for (const keep of [() => fireEvent.click(question().getByText('Cancel')), dismissals[0][1]]) {
    dismiss();
    expect(question()).toBeTruthy();
    keep();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(screen.getByDisplayValue('Changed')).toBe(name);
  }

  dismiss();
  fireEvent.click(question().getByText('Discard'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(api.patch).not.toHaveBeenCalled();
});

test('Escape in a dialog of automations does not close the page window around the database', async () => {
  const closePage = jest.fn();

  openDialog({ wrapper: ({ children }) => <PageWindow {...{ children }} open onClose={closePage} /> });
  fireEvent.click(await screen.findByText('New automation'));
  const name = screen.getByLabelText('Name');

  name.focus();
  fireEvent.change(name, { target: { value: 'New' } });
  dismissals[0][1]();
  expect(question()).toBeTruthy();
  // In the question, Escape is "Cancel".
  dismissals[0][1]();
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.getByDisplayValue('New')).toBe(name);
  expect(closePage).not.toHaveBeenCalled();
});

test('a draft stays while the page is read-only, and only then the button leaves', async () => {
  const ui = openDialog();

  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New' } });
  mockContext = { readOnly: true, canWrite: false };
  ui.rerender(<AutomationButton />);
  expect(screen.getByDisplayValue('New')).toBeTruthy();
  dismissals[1][1]();
  fireEvent.click(question().getByText('Discard'));
  expect(screen.queryByRole('button', { name: 'Automations' })).toBeNull();
});

test('only a draft that would be lost needs an answer', async () => {
  const escape = dismissals[0][1];
  const reopen = () => fireEvent.click(screen.getByRole('button', { name: 'Automations' }));
  let finish!: (saved: DatabaseRule) => void;

  api.list.mockResolvedValue({ items: [rule] });
  api.get.mockResolvedValue({
    ...rule,
    actions: [{ type: 'set_property', field_id: 'subtasks', value: { kind: 'relation', value: [] } }],
  });
  api.patch.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  openDialog();
  fireEvent.click(await screen.findByText('New automation'));
  escape();
  expect(screen.queryByRole('dialog')).toBeNull();

  reopen();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New' } });
  escape();
  fireEvent.click(question().getByText('Discard'));
  expect(screen.queryByRole('dialog')).toBeNull();

  // What was typed and not added yet is not part of the automation.
  reopen();
  fireEvent.click(await screen.findByText('Existing'));
  fireEvent.change(await screen.findByLabelText('Row ID'), { target: { value: 'unfinished' } });
  escape();
  fireEvent.click(question().getByText('Cancel'));
  fireEvent.change(screen.getByLabelText('Row ID'), { target: { value: '' } });

  // "Cancel" of the form drops it at once, and then there is no draft any more.
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Changed' } });
  fireEvent.click(screen.getByText('Cancel'));
  await screen.findByText('Existing');
  escape();
  expect(screen.queryByRole('dialog')).toBeNull();

  // Nothing closes the dialog while it saves.
  reopen();
  fireEvent.click(await screen.findByText('Existing'));
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Changed' } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
  escape();
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.getByDisplayValue('Changed')).toBeTruthy();
  await act(async () => finish(rule));
  await screen.findByText('Existing');
  escape();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('the automation in the settings of a Button needs an answer, too', async () => {
  const close = jest.fn();
  const scope = { workspace: 'w', database: 'd', user: 'clicker', fieldId: 'send' };

  interactiveButtonField();
  render(<ButtonRuleDialog request={{ ...scope, ruleId: 'new', create: true, previousId: '' }} close={close} />);
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Ask for a review' } });
  dismissals[0][1]();
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(question().getByText('Discard'));
  expect(close).toHaveBeenCalledTimes(1);
});

test('a changed schedule needs an answer, too', async () => {
  api.list.mockResolvedValue({ items: [{ ...rule, trigger: { type: 'scheduled' } }] });
  api.get.mockResolvedValue({ ...rule, trigger: { type: 'scheduled' } });
  api.getSchedule.mockRejectedValue({ code: -2 });
  openDialog();
  fireEvent.click(await screen.findByText('Schedule'));
  await waitFor(() => expect(screen.getByLabelText('Start date').matches(':disabled')).toBe(false));
  dismissals[0][1]();
  expect(screen.queryByRole('dialog')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Automations' }));
  fireEvent.click(await screen.findByText('Schedule'));
  await waitFor(() => expect(screen.getByLabelText('Start date').matches(':disabled')).toBe(false));
  fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2030-01-02' } });
  dismissals[0][1]();
  fireEvent.click(question().getByText('Cancel'));
  expect(screen.getByDisplayValue('2030-01-02')).toBeTruthy();
  // The button of the form drops the draft at once, and says so.
  expect(screen.queryByText('Back')).toBeNull();
  fireEvent.click(screen.getByText('Cancel'));
  await screen.findByText('Existing');
  dismissals[0][1]();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('the settings of a Button say when its automation is gone, and otherwise offer to read it again', async () => {
  const request = {
    workspace: 'w',
    database: 'd',
    user: 'clicker',
    fieldId: 'send',
    ruleId: 'rule',
    previousId: 'rule',
  };

  interactiveButtonField();
  api.get.mockRejectedValueOnce(new Error('offline')).mockRejectedValue({ code: -2 });
  render(<ButtonRuleDialog request={{ ...request, create: false }} close={jest.fn()} />);
  const alert = await screen.findByRole('alert');

  expect(alert.textContent).toContain(strings.databaseAutomation.loadError);
  fireEvent.click(within(alert).getByText('Retry'));
  expect(await screen.findByText(strings.databaseAutomation.ruleGone)).toBeTruthy();
  expect(screen.queryByText('Retry')).toBeNull();
});

test('a draft that only the browser holds has no automations', () => {
  jest.mocked(useCurrentUserOptional).mockReturnValue({ uuid: 'author' } as ReturnType<typeof useCurrentUserOptional>);
  jest
    .mocked(useUserWorkspaceInfoOptional)
    .mockReturnValue({ workspaces: [{ id: 'w', role: Role.Member }] } as ReturnType<
      typeof useUserWorkspaceInfoOptional
    >);
  jest.mocked(getServerInfoSnapshot).mockReturnValue({
    status: 'available',
    info: {
      enable_database_automations: true,
      database_automation_actions: ['notify'],
      database_automation_triggers: ['row_created'],
    },
  } as ReturnType<typeof getServerInfoSnapshot>);
  const saved = render(<AutomationButton />);

  expect(screen.getByRole('button', { name: 'Automations' })).toBeTruthy();
  saved.unmount();
  mockContext = { templateEditingRowId: 'draft' };
  try {
    render(<AutomationButton />);
    expect(screen.queryByRole('button', { name: 'Automations' })).toBeNull();
  } finally {
    mockContext = {};
  }
});

test.each(['slack', 'connected_email'])(
  'finishing %s authorization after moving a step preserves its edits',
  async (type) => {
    const provider = type === 'slack' ? 'slack' : 'gmail';
    const account = {
      id: 'active-id',
      provider,
      account_identifier: 'Current account',
      status: 'active',
      connected_at: 'now',
    };

    jest.mocked(listConnections).mockResolvedValue([account]);
    let finish!: () => void;

    jest.mocked(authorizeIntegration).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ connectionId: 'authorization-id', oauthQuery: 'query' });
        })
    );
    jest.mocked(confirmConnection).mockResolvedValue({ success: true, connection: account });
    fullManager();
    fireEvent.click(await screen.findByText('New automation'));
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: type } });
    fireEvent.click(screen.getByText(type === 'slack' ? 'Connect Slack' : 'Connect Gmail'));
    fireEvent.click(screen.getByText('Add action'));
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Still here' } });
    fireEvent.click(screen.getByText('Move down'));
    await act(async () => finish());
    expect(screen.getAllByLabelText('Action').map((el) => (el as HTMLSelectElement).value)).toEqual(['notify', type]);
    expect(screen.getByDisplayValue('Still here')).toBeTruthy();
    expect(
      screen.getByLabelText(type === 'slack' ? strings.databaseAutomation.connection : strings.databaseAutomation.gmail)
        .value
    ).toEqual(account.id);
  }
);

test.each([
  ['slack', 'blocked', new IntegrationOAuthError('popupBlocked'), strings.settings.connections.popupBlocked],
  ['slack', 'timed out', new IntegrationOAuthError('timedOut'), strings.settings.connections.timedOut],
  [
    'connected_email',
    'declined',
    new IntegrationOAuthError('authorizationDenied'),
    strings.settings.connections.authorizationDenied,
  ],
  [
    'slack',
    'without an app',
    { code: 1008, message: 'Invalid request:provider slack is not configured' },
    'Slack is not set up on this server. Ask your administrator.',
  ],
  [
    'connected_email',
    'without an app',
    { code: 1008, message: 'Invalid request:provider gmail is not configured' },
    'Gmail is not set up on this server. Ask your administrator.',
  ],
  ['connected_email', 'failed', new Error('unexpected'), strings.settings.connections.connectionFailed],
  ['slack', 'closed by the person', new IntegrationOAuthError('cancelled'), undefined],
])('a %s sign-in that is %s tells the person what happened', async (type, _, failure, text) => {
  jest.mocked(listConnections).mockResolvedValue([]);
  jest.mocked(authorizeIntegration).mockRejectedValue(failure);
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: type } });
  const connect = screen.getByText(type === 'slack' ? 'Connect Slack' : 'Connect Gmail');

  await act(async () => {
    fireEvent.click(connect);
  });
  expect(authorizeIntegration).toHaveBeenCalledTimes(1);
  expect(connect.disabled).toBe(false);
  expect(screen.queryByRole('alert')?.textContent).toBe(text);
});

test('legacy endpoint failures refresh the catalog before another registration or rotation', async () => {
  const endpoint = { id: 'legacy', name: 'Registered', disabled: false, key_version: 4 };

  api.webhooks.mockResolvedValue({ items: [endpoint] });
  api.createWebhook.mockRejectedValue(Error('timeout'));
  api.rotateWebhook.mockRejectedValue(Error('timeout'));
  render(<RuleManager workspace='w' database='d' caps={{ ...extended, webhookReceipts: false }} />);
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'webhook' } });
  fireEvent.click(screen.getByText('Register endpoint'));
  fireEvent.change(screen.getAllByLabelText('Name')[1], { target: { value: 'Register' } });
  fireEvent.change(screen.getByLabelText('HTTPS URL'), { target: { value: 'https://example.org' } });
  fireEvent.click(screen.getByText('Confirm'));
  await screen.findByText(strings.databaseAutomation.checkEndpointAfterError);
  expect(api.createWebhook.mock.calls[0][4]).toBeUndefined();
  expect(screen.queryByText('Confirm')).toBeNull();
  await screen.findByRole('option', { name: 'Registered' });
  fireEvent.change(screen.getByLabelText('Webhook endpoint'), { target: { value: 'legacy' } });
  fireEvent.click(screen.getByText('Rotate signing secret'));
  fireEvent.click(screen.getByText('Confirm'));
  await screen.findByText(strings.databaseAutomation.checkEndpointAfterError);
  expect(api.rotateWebhook.mock.calls).toEqual([['w', 'legacy', undefined]]);
  expect(screen.queryByText('Confirm')).toBeNull();
});

test.each(['scheduled', 'row_deleted', 'row_events'])(
  'changing to %s keeps stale Person recipients visible until explicitly removed',
  async (type) => {
    api.create.mockResolvedValue(rule);
    fullManager();
    fireEvent.click(await screen.findByText('New automation'));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Review' } });
    for (const [label, name] of [
      ['Workspace members', 'Morgan'],
      ['People from row properties', 'Assignee'],
    ]) {
      const picker = screen.getByLabelText(label);

      within(picker).getByText(name).selected = true;
      fireEvent.change(picker);
    }

    fireEvent.change(screen.getByLabelText('When'), { target: { value: type } });
    if (type === 'row_events')
      fireEvent.change(screen.getAllByLabelText('When')[1], { target: { value: 'row_deleted' } });
    expect(screen.getByText('Save').disabled).toBe(true);
    expect(screen.queryByLabelText('People from row properties')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Assignee');
    fireEvent.click(screen.getByText('Remove property'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect(api.create.mock.calls[0][3].actions[0]).toMatchObject({
      user_ids: ['825119c1-c9e1-4bcd-b54c-b31ba43ee9de'],
      person_field_ids: [],
    });
  }
);

test.each([
  ['while it is read', undefined, false],
  ['after a failed request', new Error('Response lost'), false],
  ['without a saved schedule', { code: -2 }, true],
])('a schedule misses its row only when the server says so (%s)', async (_, failure, missing) => {
  const saved = {
    ...rule,
    trigger: { type: 'scheduled' },
    actions: [{ type: 'notify', person_field_ids: ['assignee'] }],
  };

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  if (failure) api.getSchedule.mockRejectedValue(failure);
  else api.getSchedule.mockReturnValue(new Promise(() => undefined));
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  fireEvent.change(await screen.findByLabelText('Notification message'), { target: { value: 'Ready' } });
  expect(screen.queryAllByText(/has no row to read Assignee from/)).toHaveLength(missing ? 1 : 0);
  expect(screen.getByText('Save').disabled).toBe(missing);
});

test('scheduled notifications with a bound row keep Person recipients and enforce distinct limits', () => {
  const users = Array.from({ length: 50 }, (_, i) => String(i));
  const fields = users.slice(0, 5);
  const valid = (user_ids: string[], person_field_ids: string[], message: string, bound = true) =>
    validRule(
      { ...rule, trigger: { type: 'scheduled' }, actions: [{ type: 'notify', user_ids, person_field_ids, message }] },
      [],
      bound
    );

  expect(valid([...users, '0'], [...fields, '0'], ' ' + '🚀'.repeat(500) + ' ')).toBe(true);
  expect(valid([...users, '50'], fields, '')).toBe(false);
  expect(valid(users, [...fields, '5'], '')).toBe(false);
  expect(valid(users, fields, '🚀'.repeat(501))).toBe(false);
  expect(valid(users, fields, 'Review', false)).toBe(false);
});

test('creating a row skips containers and dashboards and saves explicit empty values without toggling', async () => {
  api.create.mockResolvedValue(rule);
  api.databases.mockResolvedValue({
    has_more: false,
    databases: [
      {
        database_id: 'archive',
        views: [
          { view_id: 'dashboard', name: 'Summary', layout: ViewLayout.Dashboard },
          { view_id: 'grid', name: 'Tasks', layout: ViewLayout.Grid },
          { view_id: 'root', name: 'Archive', is_container: true },
        ],
      },
    ],
  });
  api.fields.mockResolvedValue([
    { id: 'done', name: 'Done', field_type_id: FieldType.Checkbox },
    { id: 'title', name: 'Title', field_type_id: FieldType.RichText },
  ]);
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Archive' } });
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'create_row' } });
  const target = screen.getByLabelText('Target database');

  await within(target).findByText('Archive');
  fireEvent.change(target, { target: { value: 'archive' } });
  const view = screen.getByLabelText('View');

  expect(view.value).toBe('grid');
  expect(within(view).queryByText('Archive')).toBeNull();
  expect(within(view).queryByText('Summary')).toBeNull();
  fireEvent.click(screen.getByText('Add a property'));
  await within(screen.getByLabelText('Property')).findByText('Done');
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'done' } });
  expect(screen.getByLabelText('Checked').checked).toBe(false);
  fireEvent.click(screen.getByText('Add a property'));
  const second = screen.getAllByLabelText('Property')[1];

  expect(within(second).queryByText('Done')).toBeNull();
  fireEvent.change(second, { target: { value: 'title' } });
  const source = screen.getByLabelText('Value source');

  fireEvent.change(source, { target: { value: '' } });
  expect(source.value).toBe('text');
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  expect(api.create.mock.calls[0][3].actions[0]).toEqual({
    type: 'create_row',
    database_id: 'archive',
    view_id: 'grid',
    properties: [
      { field_id: 'done', value: { kind: 'checkbox', value: false } },
      { field_id: 'title', value: { kind: 'text', value: '' } },
    ],
  });
});

test('a new row goes to no hidden view of a dashboard widget, unless a saved automation names it', async () => {
  const view = (view_id: string, name: string) => ({ view_id, name, layout: ViewLayout.Board });
  const widget = { ...view('widget', 'Tasks'), extra: { dashboard_owner: 'summary' }, children: [] } as unknown as View;
  const saved = { ...rule, actions: [{ type: 'create_row', database_id: 'd', view_id: 'widget', properties: [] }] };
  const names = () => Array.from(screen.getByLabelText('View').options, (option) => option.textContent);

  api.get.mockResolvedValue(saved);
  api.databases.mockResolvedValue({
    has_more: false,
    databases: ['d', 'other'].map((database_id) => ({
      database_id,
      views: [view('widget', 'Tasks'), view('grid', 'Tasks'), view('board', 'Board')],
    })),
  });
  api.fields.mockResolvedValue([]);
  render(
    <AppOutlineReaderContext.Provider value={() => [widget]}>
      <RuleManager workspace='w' database='d' caps={extended} />
    </AppOutlineReaderContext.Provider>
  );
  fireEvent.click(await screen.findByText('Existing'));
  await waitFor(() => expect(names()).toEqual(['—', 'Tasks', 'Tasks', 'Board']));
  expect(screen.getByLabelText('View').value).toBe('widget');
  await act(async () => fireEvent.change(screen.getByLabelText('Target database'), { target: { value: 'other' } }));
  expect(screen.getByLabelText('View').value).toBe('grid');
  expect(names()).toEqual(['—', 'Tasks', 'Board']);
});

test.each(['create_row', 'edit_row'])('%s accepts at most 64 distinct destination fields', (type) => {
  const assignment = (field_id: string) => ({ field_id, value: { kind: 'text', value: '' } });
  const valid = (properties: ReturnType<typeof assignment>[]) =>
    validRule({
      ...rule,
      actions: [
        {
          type,
          database_id: 'd',
          ...(type === 'create_row' ? { view_id: 'grid' } : { row: { type: 'id' as const, row_id: row } }),
          properties,
        },
      ],
    });
  const properties = Array.from({ length: 64 }, (_, index) => assignment(String(index)));

  expect(valid(properties)).toBe(true);
  expect(valid([...properties, assignment('extra')])).toBe(false);
  expect(valid([assignment('same'), assignment('same')])).toBe(false);
});

test('property values require supported kinds and date-times with an explicit time zone', () => {
  expect(validValue({ kind: '', value: '' })).toBe(false);
  expect(validValue({ kind: 'future', value: '' })).toBe(false);
  for (const value of ['2026-05-01', '2026-05-01T09:00:00', '2026-02-30T09:00:00Z'])
    expect(validValue({ kind: 'date_time', value })).toBe(false);
  for (const value of ['2026-05-01T09:00:00Z', '2026-05-01T09:00:00.000+01:00'])
    expect(validValue({ kind: 'date_time', value })).toBe(true);
});

test('editing a Person property preserves members outside the current roster until explicitly removed', () => {
  const change = jest.fn();
  const missing = 'dc7c50db-1fcc-4c22-af9e-6126e41b81ac';
  const field = (ids: string[]) => (
    <SourceValue
      value={{ kind: 'person', value: ids }}
      change={change}
      fields={[]}
      previous={[]}
      literals={['person']}
    />
  );
  const ui = render(field([missing]));
  const picker = screen.getByLabelText('Workspace members');

  within(picker).getByText('Avery').selected = true;
  fireEvent.change(picker);
  expect(change).toHaveBeenLastCalledWith({ kind: 'person', value: [missing, '8c313732-df09-445c-b6d1-21fff973252b'] });
  ui.rerender(field([missing, '8c313732-df09-445c-b6d1-21fff973252b']));
  fireEvent.click(within(screen.getByText(missing)).getByRole('button'));
  expect(change).toHaveBeenLastCalledWith({ kind: 'person', value: ['8c313732-df09-445c-b6d1-21fff973252b'] });
});

test.each<[string, PropertyValue, 'Add' | 'Sum']>([
  ['options', { kind: 'multi_select', value: [] }, 'Add'],
  ['options of a variable', { kind: 'multi_select_delta', operation: 'remove', value: [] }, 'Add'],
  ['people', { kind: 'person', value: [] }, 'Add'],
  [
    'numbers',
    { kind: 'formula', value: { operator: 'add', left: { kind: 'number' }, right: { kind: 'number' } } },
    'Sum',
  ],
])('adding %s has a word of its own', (_, value, word) => {
  const sum = jest.replaceProperty(strings.databaseAutomation.kinds, 'add', 'Sum');
  const definition = value.kind === 'multi_select_delta';

  api.databases.mockReturnValue(new Promise(() => undefined));
  try {
    render(
      <SourceValue
        value={value}
        fields={[]}
        previous={[]}
        literals={[value.kind === 'formula' ? 'number' : value.kind]}
        definition={definition}
        optionContext={definition ? { workspace: 'w', source: 'd', fields: [] } : undefined}
        change={jest.fn()}
      />
    );
    const words = Array.from(screen.getByLabelText('Operation').options, (option) => option.text);

    expect(words.filter((name) => name === 'Add' || name === 'Sum')).toEqual([word]);
  } finally {
    sum.restore();
  }
});

test('clearing a step reference never retargets a template to the first action', () => {
  const change = jest.fn();

  render(
    <TextFields
      label='Message'
      fields={[]}
      previous={[{ type: 'create_row' }, { type: 'create_row' }]}
      value={{ parts: [{ type: 'step_row_id', action_index: 1 }] }}
      change={change}
    />
  );
  const picker = screen.getByLabelText('Value');

  fireEvent.change(picker, { target: { value: '' } });
  expect(change).not.toHaveBeenCalled();
  expect(picker.value).toBe('1');
  fireEvent.change(picker, { target: { value: '0' } });
  expect(change).toHaveBeenLastCalledWith({ parts: [{ type: 'step_row_id', action_index: 0 }] });
});

test.each([
  [
    { type: 'slack', message: '' },
    listConnections,
    [{ id: 'a', provider: 'slack', status: 'active', account_identifier: 'Found' }],
  ],
  [{ type: 'webhook', message: '' }, api.webhooks, { items: [{ id: 'a', name: 'Found', disabled: false }] }],
  [
    { type: 'create_row' },
    api.databases,
    { databases: [{ database_id: 'a', views: [{ view_id: 'v', name: 'Found' }] }], has_more: false },
  ],
  [
    { type: 'notify', notify_actor: true, message_template: { parts: [{ type: 'group', group_id: '' }] } },
    getWorkspaceGroups,
    { groups: [{ group_id: 'a', name: 'Found' }] },
  ],
])('a list for %j that could not be read says so and can be read again', async (action, read, answer) => {
  const saved = { ...rule, actions: [action] };

  (read as jest.Mock).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(answer);
  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  render(<RuleManager workspace='w' database='d' caps={{ ...extended, richActionText: true }} />);
  fireEvent.click(await screen.findByText('Existing'));
  const alert = await screen.findByRole('alert');

  expect(alert.textContent).toContain(strings.databaseAutomation.listError);
  fireEvent.click(within(alert).getByText('Retry'));
  expect(await screen.findByRole('option', { name: 'Found' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('channels that could not be read are forgotten with another Slack account', async () => {
  const saved = { ...rule, actions: [{ type: 'slack', connection_id: 'one', message: 'Ready' }] };
  const account = (id: string) => ({ id, provider: 'slack', status: 'active', account_identifier: id });

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  jest
    .mocked(listConnections)
    .mockResolvedValue([account('one'), account('two')] as Awaited<ReturnType<typeof listConnections>>);
  jest
    .mocked(queryIntegration)
    .mockImplementation(async (_, connection) =>
      connection === 'one' ? Promise.reject(new Error('offline')) : { channels: [{ id: 'c', name: 'general' }] }
    );
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  expect((await screen.findByRole('alert')).textContent).toContain(strings.databaseAutomation.listError);
  fireEvent.change(await screen.findByLabelText('Slack connection'), { target: { value: 'two' } });
  await screen.findByRole('option', { name: 'general' });
  expect(screen.queryByRole('alert')).toBeNull();
});

test('signing in again with the same Slack account reads its channels again and keeps the chosen one', async () => {
  const saved = {
    ...rule,
    actions: [{ type: 'slack', connection_id: 'one', channel_id: 'c', message: 'Ready' }],
  };
  const account = { id: 'one', provider: 'slack', status: 'active', connected_at: 'now' };

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  jest.mocked(listConnections).mockResolvedValue([account]);
  jest
    .mocked(queryIntegration)
    .mockRejectedValueOnce(new Error('token_revoked'))
    .mockResolvedValue({ channels: [{ id: 'c', name: 'general' }] });
  jest.mocked(authorizeIntegration).mockResolvedValue({ connectionId: 'attempt', oauthQuery: 'query' });
  jest.mocked(confirmConnection).mockResolvedValue({ success: true, connection: account });
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  expect((await screen.findByRole('alert')).textContent).toContain(strings.databaseAutomation.listError);
  await act(async () => fireEvent.click(screen.getByText('Connect Slack')));
  await waitFor(() => expect(shown('Slack channel')).toEqual(['general']));
  expect(screen.queryByRole('alert')).toBeNull();
});

test('properties that could not be read are forgotten with another database', async () => {
  const saved = { ...rule, actions: [{ type: 'create_row', database_id: 'one', view_id: 'v', properties: [] }] };

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  api.databases.mockResolvedValue({
    databases: ['one', 'two'].map((id) => ({ database_id: id, views: [{ view_id: 'v', name: id }] })),
    has_more: false,
  });
  api.fields.mockImplementation(async (_, database) =>
    database === 'one' ? Promise.reject(new Error('offline')) : [{ id: 'title', name: 'Title', field_type_id: 0 }]
  );
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  expect((await screen.findByRole('alert')).textContent).toContain(strings.databaseAutomation.listError);
  await screen.findByRole('option', { name: 'two' });
  fireEvent.change(screen.getByLabelText('Target database'), { target: { value: 'two' } });
  fireEvent.click(await screen.findByText('Add a property'));
  await screen.findByRole('option', { name: 'Title' });
  expect(screen.queryByRole('alert')).toBeNull();
});

test.each([
  ['Action 2', 'Remove action'],
  ['Action 3', 'Move up'],
])('a step that lost its row after %s: %s names no other step, and the footer leads to it', async (step, button) => {
  const saved: DatabaseRule = {
    ...rule,
    actions: [
      { type: 'create_row', database_id: 'tasks', view_id: 'inbox', properties: [] },
      { type: 'create_row', database_id: 'tasks', view_id: 'inbox', properties: [] },
      {
        type: 'edit_row',
        database_id: 'tasks',
        row: { type: 'step', action_index: 1 },
        properties: [
          { field_id: 'note', value: { kind: 'template', parts: [{ type: 'step_row_id', action_index: 1 }] } },
        ],
      },
    ],
  };

  api.get.mockResolvedValue(saved);
  api.databases.mockResolvedValue({
    databases: [{ database_id: 'tasks', views: [{ view_id: 'inbox', name: 'Task inbox' }] }],
    has_more: false,
  });
  api.fields.mockResolvedValue([{ id: 'note', name: 'Note', field_type_id: 0 }]);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  expect(await screen.findAllByRole('option', { name: 'Note', hidden: true })).toBeTruthy();
  expect(shown('Row from action')).toEqual(['Action 2']);
  fireEvent.click(within(screen.getByLabelText(step)).getByText(button));
  const later = within(screen.getByLabelText('Action 2'));

  expect(shown('Row from action', later)).toEqual(['—']);
  expect(shown('Value', later)).toEqual(['—']);
  fireEvent.click(screen.getByText('Complete action 2 before saving.'));
  await waitFor(() => expect(document.activeElement).toBe(later.getByLabelText('Row from action')));
});

test('a repeated destination cursor stops pagination and retries from the first page', async () => {
  api.webhooks
    .mockResolvedValueOnce({ items: [], next_cursor: 'first' })
    .mockResolvedValueOnce({ items: [], next_cursor: 'second' })
    .mockResolvedValueOnce({ items: [], next_cursor: 'first' })
    .mockResolvedValueOnce({ items: [{ id: 'recovered', name: 'Recovered', disabled: false }] });
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'webhook' } });
  const retry = await screen.findByRole('button', { name: 'Retry' });

  expect(api.webhooks).toHaveBeenCalledTimes(3);
  fireEvent.click(retry);
  expect(await screen.findByText('Recovered')).toBeTruthy();
  expect(api.webhooks.mock.calls.map((call) => call[1])).toEqual([undefined, 'first', 'second', undefined]);
});

test('opening a rule blocks competing runs, calendars and history until the edit request settles', async () => {
  const manual = { ...rule, trigger: { type: 'manual' } };
  const calendar = { ...rule, id: 'weekly', name: 'Weekly', trigger: { type: 'scheduled' } };
  let complete!: (value: DatabaseRule) => void;

  api.list.mockResolvedValue({ items: [manual, calendar] });
  api.get.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      })
  );
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  for (const button of [
    screen.getByText('Run now'),
    screen.getByText('Schedule'),
    ...screen.getAllByRole('button', { name: /^Options for / }),
  ]) {
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
  }

  expect(api.get).toHaveBeenCalledTimes(1);
  expect(api.runs).not.toHaveBeenCalled();
  await act(async () => complete(manual));
  fireEvent.click(await screen.findByText('Cancel'));
  expect(screen.getByText('Run now').disabled).toBe(false);
  expect(screen.getByText('Schedule').disabled).toBe(false);
  expect(screen.getAllByRole('button', { name: /^Options for / }).every((button) => !button.disabled)).toBe(true);
});

test.each(['row_deleted', 'row_events'])(
  'changing to %s leaves the incompatible action visible until the user replaces it',
  async (type) => {
    const choices = { ...extended, actions: ['notify', 'set_property'] };

    api.create.mockResolvedValue(rule);
    render(<RuleManager workspace='w' database='d' caps={choices} />);
    fireEvent.click(await screen.findByText('New automation'));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Record changes' } });
    const action = screen.getByLabelText('Action');

    fireEvent.change(action, { target: { value: 'set_property' } });
    fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'stamp' } });
    fireEvent.change(screen.getByLabelText('When'), { target: { value: type } });
    if (type === 'row_events')
      fireEvent.change(screen.getAllByLabelText('When')[1], { target: { value: 'row_deleted' } });
    expect(action.value).toBe('set_property');
    expect(action.selectedOptions[0].disabled).toBe(true);
    expect(screen.getByText('Save').disabled).toBe(true);
    fireEvent.change(action, { target: { value: 'notify' } });
    expect(within(action).queryByText('Set a property')).toBeNull();
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect(api.create.mock.calls[0][3].actions).toEqual([{ type: 'notify', notify_actor: true }]);
  }
);

test.each(['register', 'rotate'])(
  'a delayed %s receipt belongs to its issuing endpoint across selection changes',
  async (operation) => {
    const issued = { id: 'sales', name: 'Sales', disabled: false, key_version: 2 };
    const other = { id: 'support', name: 'Support', disabled: false, key_version: 7 };
    const receipt = { endpoint: issued, signing_secret: 'sales-only-key' };
    let complete!: (value: typeof receipt) => void;

    const pending = new Promise<typeof receipt>((resolve) => {
      complete = resolve;
    });

    api.webhooks.mockResolvedValue({ items: [other, { ...issued, key_version: 1 }] });
    api.createWebhook.mockReturnValue(pending);
    api.rotateWebhook.mockReturnValue(pending);
    fullManager();
    fireEvent.click(await screen.findByText('New automation'));
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'webhook' } });
    const choose = (value: string) => fireEvent.change(screen.getByLabelText('Webhook endpoint'), { target: { value } });

    await screen.findByRole('option', { name: 'Sales' });
    if (operation === 'rotate') {
      choose('sales');
      fireEvent.click(screen.getByText('Rotate signing secret'));
    } else {
      fireEvent.click(screen.getByText('Register endpoint'));
      fireEvent.change(screen.getAllByLabelText('Name')[1], { target: { value: 'Sales' } });
      fireEvent.change(screen.getByLabelText('HTTPS URL'), { target: { value: 'https://example.org/sales' } });
    }

    const pendingLine = 'Finish or discard the pending changes in action 1.';

    fireEvent.click(screen.getByText(pendingLine));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText('Confirm').closest('fieldset')));
    fireEvent.click(screen.getByText('Confirm'));
    choose('support');
    api.webhooks.mockResolvedValue({ items: [other, issued] });
    await act(async () => complete(receipt));
    await waitFor(() => expect(api.webhooks).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByLabelText('Webhook endpoint').value).toBe('support'));
    expect(screen.queryByDisplayValue('sales-only-key')).toBeNull();
    // The key cannot be read again, so nothing but Hide secret may remove it.
    fireEvent.click(screen.getByText(/^Signing secret/));
    expect(screen.getByText('Register endpoint').disabled).toBe(true);
    expect(screen.getByText('Rotate signing secret').disabled).toBe(true);
    choose('sales');
    expect(screen.getByLabelText('Signing secret (shown once)').value).toBe('sales-only-key');
    fireEvent.click(screen.getByText('Copy'));
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith(strings.message.copy.success));
    expect(copyTextToClipboard).toHaveBeenCalledWith('sales-only-key');
    jest.mocked(copyTextToClipboard).mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(screen.getByText('Copy'));
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith(strings.message.copy.fail));
    choose('support');
    expect(screen.queryByDisplayValue('sales-only-key')).toBeNull();
    choose('sales');
    fireEvent.click(screen.getByText('Hide secret'));
    expect(screen.queryByDisplayValue('sales-only-key')).toBeNull();
  }
);

test('rule names can use 200 Unicode characters, including when only renaming an existing rule', async () => {
  const name = '  ' + '🚀'.repeat(200) + '  ';

  expect(validRule({ ...rule, name })).toBe(true);
  expect(validRule({ ...rule, name: name.trim() + 'x' })).toBe(false);
  expect(validRule({ ...rule, name: 'abc\u202edef' })).toBe(false);
  api.patch.mockResolvedValue(rule);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  const field = await screen.findByLabelText('Name');

  expect(field.hasAttribute('maxlength')).toBe(false);
  fireEvent.change(field, { target: { value: name.trim() + 'x' } });
  expect(screen.getByText('Save').disabled).toBe(true);
  fireEvent.change(field, { target: { value: name } });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, { name }));
});

test.each(['relation', 'person'])(
  '%s assignments accept up to 128 distinct non-nil UUIDs or an explicit clear',
  (kind) => {
    const valid = (value: string[]) => validValue({ kind, value });
    const ids = Array.from({ length: 128 }, (_, index) => row.slice(0, -3) + String(index).padStart(3, '0'));

    expect(valid([])).toBe(true);
    expect(valid(ids)).toBe(true);
    expect(valid([...ids, row])).toBe(false);
    expect(valid([row, row.toUpperCase()])).toBe(false);
    expect(valid(['bad'])).toBe(false);
    expect(valid(['00000000-0000-0000-0000-000000000000'])).toBe(false);
  }
);

async function chooseRuleOption(name: string, ruleName = 'Existing') {
  const options = await screen.findByRole('button', { name: `Options for ${ruleName}` });

  fireEvent.keyDown(options, { key: 'Enter' });
  const command = await screen.findByRole('menuitem', { name });

  await act(async () => {
    fireEvent.click(command);
  });
}

test.each([
  ['closes another automation', 'Other', undefined, 'Cancel'],
  ['closes a new automation', 'New automation', undefined, 'Cancel'],
  ['leaves the run history', undefined, 'Run history', 'Back'],
  ['keeps an automation after all', undefined, 'Delete', 'Cancel'],
])('a message about an automation is gone once somebody %s', async (_way, form, command, back) => {
  const other = { ...rule, id: 'other', name: 'Other' };

  api.list.mockResolvedValue({ items: [rule, other] });
  api.patch.mockRejectedValue({ code: -2, message: 'gone' });
  api.runs.mockResolvedValue({ items: [] });
  api.get.mockResolvedValue(other);
  fullManager();
  fireEvent.click(await screen.findByRole('switch', { name: 'Enabled · Existing' }));
  await screen.findByText(strings.databaseAutomation.ruleGone, { exact: false });
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Other' }).disabled).toBe(false));
  if (form) fireEvent.click(screen.getByRole('button', { name: form }));
  if (command) await chooseRuleOption(command, 'Other');
  fireEvent.click(await screen.findByRole('button', { name: back }));
  await screen.findByRole('button', { name: 'Other' });
  expect(screen.queryByText(strings.databaseAutomation.ruleGone, { exact: false })).toBeNull();
});

test('a switch whose answer was lost shows its saved state when the message about it goes', async () => {
  const other = { ...rule, id: 'other', name: 'Other' };
  const existing = () => screen.findByRole('switch', { name: 'Enabled · Existing' });

  api.list.mockResolvedValueOnce({ items: [rule, other] });
  api.list.mockResolvedValue({ items: [{ ...rule, enabled: false, revision: 6 }, other] });
  api.patch.mockRejectedValue(new Error('Response lost'));
  api.get.mockResolvedValue(other);
  fullManager();
  fireEvent.click(await existing());
  await screen.findByRole('button', { name: 'Reload saved version' });
  expect((await existing()).getAttribute('aria-checked')).toBe('true');
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Other' }).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Other' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await waitFor(async () => expect((await existing()).getAttribute('aria-checked')).toBe('false'));
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a new rule can use its suggested name while adding a second event preserves the first', async () => {
  api.create.mockResolvedValue(rule);
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('When'), { target: { value: 'status_set_to' } });
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'state' } });
  fireEvent.change(screen.getByLabelText('Option'), { target: { value: 'done' } });
  fireEvent.click(screen.getByText('Add trigger'));
  fireEvent.change(screen.getByLabelText('Match'), { target: { value: 'all' } });
  const suggested = screen.getByLabelText('Name').getAttribute('placeholder');

  expect(suggested).toBe('Row events → Send a notification');
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
  expect(api.create.mock.calls[0][3]).toMatchObject({
    name: suggested,
    trigger: {
      type: 'row_events',
      match: 'all',
      triggers: [{ type: 'status_set_to', field_id: 'state', option_id: 'done' }, { type: 'row_created' }],
    },
  });
});

test('a collapsed action retains its unsaved fields and guides the user to its missing recipient', async () => {
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Notification message'), { target: { value: 'Plan review' } });
  fireEvent.click(screen.getByLabelText('Notify the person who made the change'));
  fireEvent.click(screen.getByText('Add action'));
  const first = screen.getByRole('button', { name: /^Action 1/ });

  expect(first.getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByText('Save').disabled).toBe(true);
  fireEvent.click(screen.getByText('Choose a recipient in action 1.'));
  expect(first.getAttribute('aria-expanded')).toBe('true');
  const step = within(screen.getByRole('group', { name: 'Action 1' }));

  expect(step.getByLabelText('Notification message').value).toBe('Plan review');
  fireEvent.click(step.getByLabelText('Notify the person who made the change'));
  expect(screen.getByText('Save').disabled).toBe(false);
  expect(api.create).not.toHaveBeenCalled();
});

test('editing a whole-database step or its activation invalidates prior confirmation', async () => {
  const draft: DatabaseRule = {
    ...rule,
    enabled: false,
    actions: [
      {
        type: 'edit_row',
        database_id: 'tasks',
        row: { type: 'matching', conditions: [] },
        properties: [{ field_id: 'title', value: { kind: 'text', value: 'Reviewed' } }],
      },
    ],
  };

  api.list.mockResolvedValue({ items: [draft] });
  api.get.mockResolvedValue(draft);
  api.databases.mockResolvedValue({
    databases: [{ database_id: 'tasks', views: [{ view_id: 'inbox', name: 'Task inbox' }] }],
    has_more: false,
  });
  api.fields.mockResolvedValue([{ id: 'title', name: 'Review note', field_type_id: 0 }]);
  fullManager();
  fireEvent.click(await screen.findByText('Existing'));
  await screen.findByDisplayValue('Review note');
  expect(screen.getByText('Every row · Task inbox · Review note')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Enabled'));
  const check = () => screen.getByLabelText(/edit every row.*Action 1 · Task inbox · Review note/);
  const save = screen.getByText('Save');

  expect(save.disabled).toBe(true);
  fireEvent.click(check());
  expect(save.disabled).toBe(false);
  fireEvent.change(screen.getByDisplayValue('Reviewed'), { target: { value: 'New text' } });
  expect(check().checked).toBe(false);
  expect(save.disabled).toBe(true);
  fireEvent.click(check());
  fireEvent.click(screen.getByLabelText('Enabled'));
  expect(check().checked).toBe(false);
  fireEvent.submit(save.closest('form')!);
  expect(api.patch).not.toHaveBeenCalled();
});

test.each([undefined, row])(
  'a conflict reload cannot rebind the fixed Button editor to another field (%s)',
  async (scope) => {
    const base = { ...rule, trigger: { type: 'button', field_id: 'send' } };

    api.get.mockResolvedValue({ ...base, trigger: { type: 'button', field_id: 'another' }, revision: 6 });
    api.patch.mockRejectedValue({
      code: 1008,
      diagnosticMessage: 'Invalid request:automation_revision_conflict:rule:6',
    });
    render(
      <RuleForm
        workspace='w'
        database='d'
        caps={extended}
        id={rule.id}
        fields={[{ id: 'send', name: 'Send', type: FieldType.Button }]}
        base={base}
        buttonScope={{ row: scope, field: 'send' }}
        back={jest.fn()}
        saved={jest.fn()}
        copyFilters={() => []}
      />
    );
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'My original Button' } });
    fireEvent.click(screen.getByText('Save'));
    fireEvent.click(await screen.findByText('Reload saved version'));
    expect((await screen.findByText('Unavailable automation')).getAttribute('role')).toBe('alert');
    expect(screen.getByLabelText('Name').value).toBe('My original Button');
    expect(screen.getByText('Delete').disabled).toBe(true);
    expect(screen.getByText('Save').disabled).toBe(true);
    fireEvent.submit(screen.getByText('Save').closest('form')!);
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.remove).not.toHaveBeenCalled();
  }
);

test.each([
  ['half-entered', 'unfinished'],
  ['entered but not added', '6f9619ff-8b86-4d01-b42d-00cf4fc964ff'],
])('a relation that is %s can be located after collapsing and reordering its action', async (_, id) => {
  fullManager();
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'set_property' } });
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'subtasks' } });
  fireEvent.change(screen.getByLabelText('Row ID'), { target: { value: id } });
  fireEvent.click(screen.getByText('Add action'));
  fireEvent.click(screen.getByText('Move up'));
  const issue = screen.getByText('Finish or discard the pending changes in action 2.');

  expect(screen.getByText('Save').disabled).toBe(true);
  fireEvent.click(issue);
  const second = screen.getByRole('group', { name: 'Action 2' });

  const entry = within(second).getByRole('textbox', { name: 'Row ID' });

  expect(entry.value).toBe(id);
  expect(entry.getAttribute('aria-invalid')).toBe(String(id === 'unfinished'));
  await waitFor(() => expect(document.activeElement).toBe(entry));
  fireEvent.click(within(second).getByText('Remove action'));
  expect(screen.getByText('Save').disabled).toBe(false);
  expect(api.create).not.toHaveBeenCalled();
});

test('a pending Button follows its row and account across grid remounts and resumes the original result', async () => {
  const field = interactiveButtonField();
  let complete!: (id: string) => void;

  api.list.mockResolvedValue({ items: [] });
  api.resolveButton
    .mockResolvedValueOnce({ automation_id: 'bound', revision: 7, enabled: true, connectors: [], has_open_target: true })
    .mockResolvedValue({ automation_id: 'bound', revision: 7, enabled: true, connectors: [] });
  api.invokeButton
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          complete = done;
        })
    )
    .mockResolvedValue('ok');

  function click(rowId: string, uuid: string) {
    jest.mocked(useCurrentUserOptional).mockReturnValue({ uuid } as ReturnType<typeof useCurrentUserOptional>);
    const view = render(<ButtonCell field={field} fieldId='send' rowId={rowId} />, { wrapper: ButtonDialogHost });

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    return view;
  }

  const original = click('original', 'member');

  await screen.findByText('Submitting run…');
  const id = api.invokeButton.mock.calls[0][4].request_id;

  original.unmount();
  for (const [rowId, uuid] of [
    ['other', 'member'],
    ['original', 'another member'],
  ]) {
    const other = click(rowId, uuid);

    await screen.findByText('Run queued.');
    other.unmount();
  }

  api.buttonResult.mockResolvedValue({
    status: 'succeeded',
    target: { type: 'url', url: 'https://example.org/report' },
  });
  click('original', 'member');
  await screen.findByText('Submitting run…');
  expect(api.invokeButton).toHaveBeenCalledTimes(3);
  expect(api.resolveButton).toHaveBeenCalledTimes(3);
  await act(async () => complete(id));
  const link = await screen.findByRole('link', { name: 'Open link' });

  expect(link.getAttribute('href')).toBe('https://example.org/report');
  expect(api.buttonResult).toHaveBeenCalledWith(
    'w',
    expect.any(String),
    'original',
    'send',
    id,
    expect.any(AbortSignal)
  );
});

test.each(['first', 'second'])('too many runs are named when they refuse the %s request of a press', async (request) => {
  const press = () => {
    const view = render(<ButtonCell field={interactiveButtonField()} fieldId='send' rowId='limited' />, {
      wrapper: ButtonDialogHost,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    return view;
  };

  api.resolveButton.mockResolvedValue({ automation_id: 'bound', revision: 7, enabled: true, connectors: [] });
  if (request === 'second') api.invokeButton.mockRejectedValueOnce(new Error('response lost'));
  api.invokeButton.mockRejectedValueOnce({ code: 1079, message: 'too many' }).mockResolvedValue('ok');
  const refused = press();

  if (request === 'second') fireEvent.click(await screen.findByText('Retry'));
  await screen.findByText('Too many runs. Try again later.');
  refused.unmount();
  api.buttonResult.mockResolvedValue({ status: 'succeeded' });
  press();
  // A run that may exist is asked for again. Otherwise the next press is a new one.
  if (request === 'second') fireEvent.click(await screen.findByText('Retry'));
  await screen.findByText('Automation completed.');
  const ids = api.invokeButton.mock.calls.map((call) => call[4].request_id);

  expect(ids).toHaveLength(request === 'second' ? 3 : 2);
  expect(new Set(ids).size).toBe(request === 'second' ? 1 : 2);
});

test('unmounting the rule list during the Duplicate lookup prevents a later write', async () => {
  let resolve!: (value: DatabaseRule) => void;

  api.get.mockImplementationOnce(
    () =>
      new Promise<DatabaseRule>((done) => {
        resolve = done;
      })
  );
  const ui = fullManager();

  await chooseRuleOption('Duplicate');
  expect(api.get).toHaveBeenCalledTimes(1);
  ui.unmount();
  await act(async () => resolve(rule));
  expect(api.create).not.toHaveBeenCalled();
});

test('deleting after an unsaved rename confirms the persisted target and blocks accidental submits', async () => {
  manager();
  fireEvent.click(await screen.findByText('Existing'));
  const name = await screen.findByLabelText('Name');

  fireEvent.change(name, { target: { value: 'Another rule' } });
  fireEvent.click(screen.getByText('Delete'));
  expect(screen.getByText('Delete “Existing”?')).toBeTruthy();
  expect(name.matches(':disabled')).toBe(true);
  fireEvent.submit(name.closest('form')!);
  expect(api.patch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Cancel'));
  expect(screen.getByDisplayValue('Another rule')).toBeTruthy();
  expect(api.remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Delete'));
  fireEvent.click(screen.getByText('Delete'));
  await waitFor(() => expect(api.remove).toHaveBeenCalledWith('w', 'd', rule.id, rule.revision));
});

test('row rule list confirmation preserves both scope and revision across cancel and delete', async () => {
  render(<RuleManager workspace='w' database='d' caps={caps} rowScope={row} />);
  await chooseRuleOption('Delete');
  expect(screen.getByText('Delete “Existing”?')).toBeTruthy();
  fireEvent.click(screen.getByText('Cancel'));
  expect(api.remove).not.toHaveBeenCalled();
  await chooseRuleOption('Delete');
  fireEvent.click(screen.getByText('Delete'));
  await waitFor(() => expect(api.remove).toHaveBeenCalledWith('w', 'd', rule.id, rule.revision, row));
});

test('the immediate rule switch waits for persistence, and reloading after a conflict restores server state', async () => {
  api.list.mockResolvedValueOnce({ items: [rule] }).mockResolvedValue({
    items: [{ ...rule, revision: 6, enabled: false, status: 'disabled' }],
  });
  api.patch.mockRejectedValueOnce({
    code: 1008,
    diagnosticMessage: 'Invalid request:automation_revision_conflict:rule:6',
  });
  manager();
  const toggle = await screen.findByRole('switch', { name: 'Enabled · Existing' });

  fireEvent.click(toggle);
  expect(toggle.matches(':disabled')).toBe(true);
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, { enabled: false });
  expect((await screen.findByRole('alert')).textContent).toContain(strings.databaseAutomation.conflict);
  fireEvent.click(screen.getByText('Reload saved version'));
  await waitFor(() => expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false'));
});

test('a switch leaves the list in place, locked until it is read again, and keeps the focus', async () => {
  const other = { ...rule, id: 'other', name: 'Other' };
  const answers: ((rules: DatabaseRule[]) => void)[] = [];

  api.list.mockImplementation(() => new Promise((resolve) => answers.push((items) => resolve({ items }))));
  manager();
  await act(async () => answers[0]([other, rule]));
  const toggle = screen.getByRole<HTMLButtonElement>('switch', { name: 'Enabled · Existing' });
  const controls = screen.getAllByRole<HTMLButtonElement>('button', { name: /Existing|Other/ });
  const create = screen.getByText('New automation');

  toggle.focus();
  fireEvent.click(toggle);
  await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
  // Browsers take the focus away from a disabled control, jsdom does not.
  create.focus();
  create.blur();
  expect(document.activeElement).toBe(document.body);
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect([toggle, ...controls].every((control) => control.isConnected && control.disabled)).toBe(true);
  await act(async () => answers[1]([other, { ...rule, enabled: false, revision: 6 }]));
  expect([toggle, ...controls].some((control) => control.disabled)).toBe(false);
  expect(document.activeElement).toBe(toggle);

  fireEvent.click(toggle);
  await waitFor(() => expect(api.list).toHaveBeenCalledTimes(3));
  expect(api.patch).toHaveBeenLastCalledWith('w', 'd', 'rule', 6, { enabled: true });
  create.focus();
  await act(async () => answers[2]([other, { ...rule, revision: 7 }]));
  expect(toggle.disabled).toBe(false);
  expect(document.activeElement).toBe(create);
});

test('while the list is read again a deleted automation is gone, and no list of another row stays', async () => {
  const never = new Promise<{ items: DatabaseRule[] }>(() => undefined);
  const other = { ...rule, id: 'other', name: 'Other' };

  api.list.mockResolvedValueOnce({ items: [rule, other] }).mockReturnValue(never);
  const ui = manager();

  await chooseRuleOption('Delete');
  fireEvent.click(screen.getByText('Delete'));
  await screen.findByText('Other');
  expect(screen.queryByText('Existing')).toBeNull();
  ui.rerender(<RuleManager workspace='w' database='d' caps={caps} rowScope={row} />);
  expect(screen.queryByText('Other')).toBeNull();
  expect(screen.getByText('Loading…')).toBeTruthy();
});

test.each([
  ['of a database', {}, 'This database has no automations yet.'],
  ['of a row', { rowScope: row }, 'No automations for this row yet.'],
  ['to run for a row', { row: { id: row, owner: '77' } }, 'You have no manual automations that are turned on.'],
])('an empty list %s says what is missing', async (_, scope, text) => {
  api.list.mockResolvedValue({ items: 'row' in scope ? [{ ...rule, trigger: { type: 'manual' } }] : [] });
  render(<RuleManager workspace='w' database='d' caps={caps} {...scope} />);
  expect(await screen.findByText(text)).toBeTruthy();
});

test.each([
  ['Move up', 2, 'Action 1'],
  ['Move down', 1, 'Action 2'],
  ['Remove action', 2, 'Action 1'],
])('%s, once its button is gone, leaves the focus at the open action', async (name, step, header) => {
  const actions = ['First', 'Second'].map((message) => ({ type: 'notify', notify_actor: true, message }));

  api.get.mockResolvedValue({ ...rule, actions });
  manager();
  fireEvent.click(await screen.findByText('Existing'));
  await screen.findByLabelText('Name');
  const action = screen.getByRole('group', { name: 'Action ' + step });

  if (step === 2) fireEvent.click(within(action).getByRole('button', { name: /^Action 2/ }));
  const button = within(action).getByText(name);

  button.focus();
  fireEvent.click(button);
  expect(button.isConnected).toBe(false);
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('button', { name: new RegExp('^' + header), expanded: true }))
  );
});

test('an action that can be moved further keeps the focus on its button', async () => {
  const actions = ['First', 'Second', 'Third'].map((message) => ({ type: 'notify', notify_actor: true, message }));

  api.get.mockResolvedValue({ ...rule, actions });
  manager();
  fireEvent.click(await screen.findByText('Existing'));
  await screen.findByLabelText('Name');
  const down = within(screen.getByRole('group', { name: 'Action 1' })).getByText('Move down');

  down.focus();
  fireEvent.click(down);
  await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  expect(document.activeElement).toBe(down);
  expect(within(screen.getByRole('group', { name: 'Action 2' })).getByText('Move down')).toBe(down);
});

test('the list switch requests consent for enabling an edit that affects every row', async () => {
  const inactive: DatabaseRule = {
    ...rule,
    enabled: false,
    actions: [
      {
        type: 'edit_row',
        database_id: 'tasks',
        row: { type: 'matching', conditions: [] },
        properties: [{ field_id: 'title', value: { kind: 'text', value: 'Reviewed' } }],
      },
    ],
  };

  api.list.mockResolvedValue({ items: [inactive] });
  api.get.mockResolvedValueOnce(inactive).mockResolvedValue({ ...inactive, revision: 6 });
  api.patch.mockRejectedValueOnce({
    code: 1008,
    diagnosticMessage: 'Invalid request:automation_revision_conflict:rule:6',
  });
  api.databases.mockResolvedValue({
    databases: [{ database_id: 'tasks', views: [{ view_id: 'inbox', name: 'Task inbox' }] }],
    has_more: false,
  });
  api.fields.mockResolvedValue([{ id: 'title', name: 'Review note', field_type_id: 0 }]);
  fullManager();
  fireEvent.click(await screen.findByRole('switch'));
  const confirm = await screen.findByLabelText(/edit every row.*Action 1 · Task inbox · Review note/);

  expect(screen.getByText('Save').disabled).toBe(true);
  expect(api.patch).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, { enabled: true }));

  // The version of another member needs a confirmation of its own.
  fireEvent.click(await screen.findByText('Reload saved version'));
  await waitFor(() => expect(screen.getByLabelText('Enabled').checked).toBe(false));
  fireEvent.click(screen.getByLabelText('Enabled'));
  const again = await screen.findByLabelText(/edit every row.*Action 1 · Task inbox · Review note/);

  expect(again.checked).toBe(false);
  expect(screen.getByText('Save').disabled).toBe(true);
  fireEvent.click(again);
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('w', 'd', 'rule', 6, { enabled: true }));
});

test.each([true, false])('switching an automation of somebody else (on=%s) asks in the form first', async (enabled) => {
  const theirs = {
    ...rule,
    enabled,
    trigger: { type: 'scheduled' },
    actions: [{ type: 'notify', user_ids: [row] }],
  };

  api.list.mockResolvedValue({ items: [theirs] });
  api.get.mockResolvedValue(theirs);
  api.getSchedule.mockRejectedValue({ code: -2 });
  render(<RuleManager workspace='w' database='d' viewerUid='77' caps={extended} />);
  fireEvent.click(await screen.findByRole('switch'));
  await screen.findByText(ownerNote + ' ' + strings.databaseAutomation.ownerChangeSchedule);
  expect(screen.getByLabelText<HTMLInputElement>('Enabled').checked).toBe(!enabled);
  expect(api.patch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, { enabled: !enabled }));
});

test('the note about the owner follows the trigger of the draft', async () => {
  const theirs = { ...rule, trigger: { type: 'button', field_id: 'send' } };

  api.list.mockResolvedValue({ items: [theirs] });
  api.get.mockResolvedValue(theirs);
  render(<RuleManager workspace='w' database='d' viewerUid='77' caps={extended} />);
  fireEvent.click(await screen.findByText('Existing'));
  await screen.findByLabelText('Name');
  expect(screen.queryByText(ownerNote)).toBeNull();
  fireEvent.change(screen.getByLabelText('When'), { target: { value: 'scheduled' } });
  expect(screen.getByText(ownerNote)).toBeTruthy();
});

test.each([
  ['the owner', '52', {}],
  ['the owner whose id was rounded', '9007199254740993', { owner_uid: 9007199254740992 }],
  ['an unknown viewer', undefined, {}],
  ['an unknown owner', '77', { owner_uid: undefined }],
  ['an automation of a Button', '77', { trigger: { type: 'button', field_id: 'send' } }],
])('the switch works at once and the form says nothing about the owner for %s', async (_, viewerUid, changes) => {
  const saved = { ...rule, ...changes };

  api.list.mockResolvedValue({ items: [saved] });
  api.get.mockResolvedValue(saved);
  render(<RuleManager workspace='w' database='d' viewerUid={viewerUid} caps={extended} />);
  fireEvent.click(await screen.findByRole('switch'));
  await waitFor(() => expect(screen.getByText('Existing').closest('button')!.disabled).toBe(false));
  expect(api.patch).toHaveBeenCalledWith('w', 'd', 'rule', 5, { enabled: false });
  fireEvent.click(screen.getByText('Existing'));
  await screen.findByLabelText('Name');
  expect(screen.queryByText(ownerNote)).toBeNull();
});

test('history loads permitted titles once per page, retaining status when later lookups fail', async () => {
  const visible = '53468847-d2e3-42f7-8581-8e66fa66fedb';
  const hidden = '825119c1-c9e1-4bcd-b54c-b31ba43ee9de';
  const run = {
    id: 'one',
    row_id: visible,
    status: 'skipped',
    attempts: 1,
    reason: 'no_recipients',
    notified_count: 0,
    event_observed_at: '2026-01-15T08:00:00Z',
  };
  const hit = (id: string, title: string, allowed: boolean, database = 'd') => ({
    can_access_context: allowed,
    title,
    mention: { type: 'databaseRow', database_id: database, row_id: id },
  });

  api.runs
    .mockResolvedValueOnce({
      items: [run, { ...run, id: 'two' }, { ...run, id: 'three', row_id: hidden }],
      next_cursor: 4,
    })
    .mockResolvedValueOnce({ items: [{ ...run, id: 'four', status: 'failed', row_id: hidden }] });
  jest
    .mocked(searchMentions)
    .mockResolvedValueOnce({
      sections: [
        {
          items: [
            hit(visible, 'Beta checklist', true),
            hit(hidden, 'Restricted', false),
            hit(visible, 'Other database', true, 'elsewhere'),
          ],
        },
      ],
    } as unknown as Awaited<ReturnType<typeof searchMentions>>)
    .mockRejectedValueOnce(new Error('offline'));
  manager();
  await chooseRuleOption('Run history');
  await waitFor(() => expect(screen.getAllByText('Row Beta checklist')).toHaveLength(2));
  expect(searchMentions).toHaveBeenCalledWith(
    'w',
    expect.objectContaining({
      filter: { database_ids: ['d'], database_row_ids: [visible, hidden] },
      limit: 2,
    }),
    expect.anything()
  );
  expect(screen.getAllByText(/No eligible recipients/)).toHaveLength(3);
  expect(screen.queryByText(/Restricted|Other database/)).toBeNull();
  fireEvent.click(screen.getByText('Load more'));
  await screen.findByText(/Failed/);
  await waitFor(() => expect(searchMentions).toHaveBeenCalledTimes(2));
  expect(screen.getAllByText('Row Beta checklist')).toHaveLength(2);
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a rejected list toggle cannot abort a pending edit through Reload', async () => {
  api.patch.mockRejectedValueOnce({
    code: 1008,
    diagnosticMessage: 'Invalid request:automation_revision_conflict:rule:6',
  });
  let finish!: (value: DatabaseRule) => void;

  api.get.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  manager();
  fireEvent.click(await screen.findByRole('switch'));
  const reload = await screen.findByText('Reload saved version');

  fireEvent.click(screen.getByText('Existing'));
  expect(reload.matches(':disabled')).toBe(true);
  fireEvent.click(reload);
  finish(rule);
  await screen.findByDisplayValue('Existing');
  expect(api.list).toHaveBeenCalledTimes(1);
});

test.each([
  [1012, " You don't have permission to do this."],
  [1079, ' Too many requests were made. Please wait before trying again.'],
  [1008, ''],
])('the list and the form say why the server refused a change (%i)', async (code, reason) => {
  const refused = { code, message: 'internal detail' };

  api.patch.mockRejectedValue(refused);
  api.remove.mockRejectedValue(refused);
  api.create.mockRejectedValue(refused);
  manager();
  await chooseRuleOption('Duplicate');
  await screen.findByText(strings.databaseAutomation.copyError + reason);
  fireEvent.click(await screen.findByRole('switch'));
  await screen.findByText('Could not save this change.' + reason);
  await chooseRuleOption('Delete');
  fireEvent.click(screen.getByText('Delete'));
  await screen.findByText('Could not save this change.' + reason);
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true');

  fireEvent.click(screen.getByText('Existing'));
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'My draft' } });
  fireEvent.click(screen.getByText('Save'));
  expect(screen.getByText('Save').getAttribute('aria-busy')).toBe('true');
  await screen.findByText('Could not save your change. Your edits are still here.' + reason);
  fireEvent.click(screen.getByText('Delete'));
  fireEvent.click(screen.getByText('Delete'));
  await screen.findByText('Could not save this change.' + reason);
});

test.each(['switch', 'delete', 'open', 'duplicate'])('a deleted automation leaves the list (%s)', async (step) => {
  const call = step === 'switch' ? api.patch : step === 'delete' ? api.remove : api.get;

  call.mockRejectedValueOnce({ code: -2, message: 'Record not found' });
  api.list.mockResolvedValueOnce({ items: [rule] }).mockResolvedValue({ items: [] });
  manager();
  if (step === 'delete') {
    await chooseRuleOption('Delete');
    fireEvent.click(screen.getByText('Delete'));
  } else if (step === 'duplicate') await chooseRuleOption('Duplicate');
  else fireEvent.click(await (step === 'switch' ? screen.findByRole('switch') : screen.findByText('Existing')));

  await screen.findByText('This database has no automations yet.');
  expect(screen.getByRole('alert').textContent).toContain('This automation no longer exists.');
  expect(screen.queryByText('Reload saved version')).toBeNull();
  expect(api.list).toHaveBeenCalledTimes(2);
});

test.each(['Save', 'Delete', 'Reload'])('the form of a deleted automation says so and stops (%s)', async (step) => {
  const gone = { code: -2, message: 'Record not found' };

  api.remove.mockRejectedValue(gone);
  api.patch.mockRejectedValue(
    step === 'Reload' ? { code: 1008, message: 'Invalid request:automation_revision_conflict:rule:6' } : gone
  );
  api.get.mockResolvedValueOnce(rule).mockRejectedValue(gone);
  manager();
  fireEvent.click(await screen.findByText('Existing'));
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'My draft' } });
  if (step === 'Delete') {
    fireEvent.click(screen.getByText('Delete'));
    fireEvent.click(screen.getByText('Delete'));
  } else fireEvent.click(screen.getByText('Save'));

  if (step === 'Reload') fireEvent.click(await screen.findByText('Reload saved version'));
  await screen.findByText('This automation no longer exists.');
  expect(screen.queryByText('Reload saved version')).toBeNull();
  expect(screen.getByText('Save').disabled).toBe(true);
  expect(screen.getByText('Delete').disabled).toBe(true);
  expect(screen.getByLabelText('Name').value).toBe('My draft');
});

test.each([undefined, row])('enabling a Button requires the field’s created-row action (%s)', async (scope) => {
  const selected = { ...rule, enabled: false, trigger: { type: 'button', field_id: 'send' } };
  const options = {
    automation_id: scope ? 'default' : selected.id,
    open_target: { type: 'created_row', action_index: 0 },
  };

  jest.mocked(useDatabaseFields).mockReturnValue({
    get: () => ({ get: () => ({ get: () => ({ toJSON: () => options }) }) }),
  } as unknown as ReturnType<typeof useDatabaseFields>);
  api.list.mockResolvedValue({ items: [selected] });
  api.get.mockResolvedValue(selected);
  render(<RuleManager workspace='w' database='d' rowScope={scope} caps={{ ...extended, buttonInteractions: true }} />);
  fireEvent.click(await screen.findByRole('switch'));
  expect((await screen.findByRole('alert')).textContent).toContain('created by action 1');
  expect(screen.getByText('Save').disabled).toBe(true);
  expect(api.patch).not.toHaveBeenCalled();
});

test('history resolves all 25 distinct readable rows within the Cloud search limit', async () => {
  const runs = Array.from({ length: 25 }, (_, i) => ({
    id: String(i),
    row_id: '53468847-d2e3-42f7-8581-8e66fa66fe' + i.toString(16).padStart(2, '0'),
    status: 'succeeded',
    attempts: 1,
    notified_count: 0,
    event_observed_at: '2026-01-15T08:00:00Z',
  }));

  api.runs.mockResolvedValueOnce({ items: runs });
  for (const batch of [runs.slice(0, 20), runs.slice(20)]) {
    const items = batch.map(({ id, row_id }) => ({
      can_access_context: true,
      title: 'Task ' + id,
      mention: { type: 'databaseRow', database_id: 'd', row_id },
    }));

    jest
      .mocked(searchMentions)
      .mockResolvedValueOnce({ sections: [{ items }] } as unknown as Awaited<ReturnType<typeof searchMentions>>);
  }

  manager();
  await chooseRuleOption('Run history');
  await waitFor(() => expect(screen.getAllByText(/^Row Task /)).toHaveLength(25));
  expect(jest.mocked(searchMentions).mock.calls.map(([, request]) => request.limit)).toEqual([20, 5]);
});

test.each([
  ['1.0', '5', 1.05],
  ['0.0', '5', 0.05],
  ['100.00', '1', 100.001],
  ['-0', '.5', -0.5],
  ['2,', '5', 2.5],
])('a number value keeps %s while the rest of the number is typed', (begun, rest, stored) => {
  let current: PropertyValue = { kind: 'number' };

  function Field() {
    const [value, setValue] = useState(current);

    current = value;
    return <SourceValue value={value} fields={[]} previous={[]} literals={['number']} change={setValue} />;
  }

  render(<Field />);
  const field = screen.getByRole('textbox');

  fireEvent.change(field, { target: { value: begun } });
  expect(field.value).toBe(begun);
  fireEvent.change(field, { target: { value: field.value + rest } });
  expect(current).toEqual({ kind: 'number', value: stored });
  fireEvent.change(field, { target: { value: '' } });
  expect(current).toEqual({ kind: 'number', value: undefined });
});

test.each([
  ['2,500', NumberFormat.Num, 2500, '2500'],
  ['50%', NumberFormat.Percent, 0.5, '0.5'],
  ['50%', NumberFormat.Num, undefined, '50%'],
])('a number value reads %s like a cell of format %s and then shows what is stored', (text, format, stored, left) => {
  let current: PropertyValue = { kind: 'number', value: 7 };

  function Field() {
    const [value, setValue] = useState(current);

    current = value;
    return (
      <SourceValue value={value} fields={[]} previous={[]} literals={['number']} format={format} change={setValue} />
    );
  }

  render(<Field />);
  const field = screen.getByRole('textbox');

  expect(field.value).toBe('7');
  fireEvent.change(field, { target: { value: text } });
  expect(field.value).toBe(text);
  expect(current).toEqual({ kind: 'number', value: stored });
  fireEvent.blur(field);
  expect(field.value).toBe(left);
  expect(field.getAttribute('aria-invalid')).toBe(String(stored === undefined));
  expect(screen.queryAllByText('Enter a number. Decimals are allowed.')).toHaveLength(stored === undefined ? 1 : 0);
});

describe('values of properties', () => {
  const grid = { view_id: 'grid', name: 'Grid', layout: ViewLayout.Grid };
  const relation = (field_id: string) => ({
    field_id,
    value: { kind: 'relation', operation: 'replace' as const, value: [] },
  });
  const edit = async (actions: RuleAction[], fields: TargetField[] = []) => {
    api.databases.mockResolvedValue({ databases: [{ database_id: 'other', views: [grid] }], has_more: false });
    api.fields.mockResolvedValue(fields);
    api.patch.mockResolvedValue({ ...rule, revision: 6 });
    render(
      <RuleForm
        workspace='w'
        database='d'
        caps={extended}
        id={rule.id}
        fields={[
          { id: 'share', name: 'Share', type: FieldType.Number },
          { id: 'title', name: 'Title', type: FieldType.RichText },
          { id: 'tasks', name: 'Tasks', type: FieldType.Relation },
        ]}
        base={{ ...rule, actions }}
        back={jest.fn()}
        saved={jest.fn()}
        copyFilters={() => []}
      />
    );
    await act(async () => undefined);
  };

  const save = async () => {
    await act(async () => fireEvent.click(screen.getByText('Save')));
    return api.patch.mock.calls[0][4].actions;
  };

  test('50% is one half for a property in percent, here and in another database', async () => {
    const type_option = { format: NumberFormat.Percent };
    const field = {
      get: (key: string) =>
        key === YjsDatabaseKey.type ? FieldType.Number : { get: () => ({ toJSON: () => type_option }) },
    } as unknown as YDatabaseField;
    const share = (value: number) => ({ field_id: 'share', value: { kind: 'number', value } });

    jest.mocked(useFieldSelector).mockReturnValue({ field, clock: 0 });
    await edit(
      [
        { type: 'set_property', ...share(1) },
        { type: 'create_row', database_id: 'other', view_id: 'grid', properties: [share(1)] },
      ],
      [{ id: 'share', name: 'Share', field_type_id: FieldType.Number, type_option }]
    );
    for (const value of screen.getAllByLabelText('Value')) fireEvent.change(value, { target: { value: '50%' } });
    expect(await save()).toEqual([
      { type: 'set_property', ...share(0.5) },
      { type: 'create_row', database_id: 'other', view_id: 'grid', properties: [share(0.5)] },
    ]);
  });

  test('a text and a template keep their line breaks when they are corrected', async () => {
    const parts: TextPart[] = [
      { type: 'text', value: 'Third\nfourth' },
      { type: 'field', field_id: 'title' },
    ];

    await edit([
      { type: 'set_property', field_id: 'title', value: { kind: 'text', value: 'First\nsecond' } },
      { type: 'set_property', field_id: 'title', value: { kind: 'template', parts } },
    ]);
    const fields = screen.getAllByRole('textbox', { name: 'Value', hidden: true });

    expect(fields.map((field) => field.value)).toEqual(['First\nsecond', 'Third\nfourth']);
    for (const field of fields) fireEvent.change(field, { target: { value: field.value + '!' } });
    expect((await save())?.map((action) => action.value)).toEqual([
      { kind: 'text', value: 'First\nsecond!' },
      { kind: 'template', parts: [{ type: 'text', value: 'Third\nfourth!' }, parts[1]] },
    ]);
  });

  test('linked rows are chosen and shown by their titles, here and in another database', async () => {
    const other = '5f0c3b1e-7f38-4d3c-9a55-0d3f1b1c2a77';
    const type_option = { database_id: 'projects' };
    const field = {
      get: (key: string) =>
        key === YjsDatabaseKey.type
          ? FieldType.Relation
          : { get: () => ({ get: () => undefined, toJSON: () => type_option }) },
    } as unknown as YDatabaseField;
    const linked = (...value: string[]) => ({
      field_id: 'tasks',
      value: { kind: 'relation', operation: 'replace' as const, value },
    });

    jest
      .mocked(useDatabaseFields)
      .mockReturnValue(new Map([['tasks', field]]) as unknown as ReturnType<typeof useDatabaseFields>);
    jest.mocked(searchMentions).mockImplementation(async (_, { filter }) => {
      const items = Object.entries({ [row]: 'Launch', [other]: 'Review' })
        .filter(([id]) => filter?.database_row_ids?.includes(id) ?? true)
        .map(([row_id, title]) => ({
          title,
          mention: { type: 'database_row', database_id: filter?.database_ids?.[0], row_id },
        }));

      return { sections: [{ items }] } as unknown as Awaited<ReturnType<typeof searchMentions>>;
    });
    await edit(
      [
        { type: 'set_property', ...linked(row) },
        { type: 'create_row', database_id: 'other', view_id: 'grid', properties: [linked(row)] },
      ],
      [{ id: 'tasks', name: 'Tasks', field_type_id: FieldType.Relation, type_option }]
    );
    const pick = async (index: number, title: string) => {
      fireEvent.focus(screen.getAllByLabelText('Row (optional)')[index]);
      fireEvent.click(await screen.findByText(title));
    };

    const titles = () => screen.getAllByLabelText('Row').map((input) => input.value);

    await waitFor(() => expect(titles()).toEqual(['Launch', 'Launch']));
    await pick(0, 'Review');
    await pick(1, 'Review');
    expect(titles()).toEqual(['Launch', 'Review', 'Launch', 'Review']);
    // A row that is linked already is not added again.
    await pick(0, 'Launch');
    expect(titles()).toHaveLength(4);
    // A title without a choice stays in its field, and the automation is not saved without the row.
    const [empty] = screen.getAllByLabelText('Row (optional)');

    for (const [title, unfinished] of [
      ['Plan', true],
      ['', false],
    ] as const) {
      fireEvent.focus(empty);
      fireEvent.change(empty, { target: { value: title } });
      fireEvent.blur(empty);
      expect(empty.value).toBe(title);
      expect(!!screen.queryByText(strings.databaseAutomation.selectRow)).toBe(unfinished);
      expect(screen.getByText('Save').matches(':disabled')).toBe(unfinished);
    }

    expect(await save()).toEqual([
      { type: 'set_property', ...linked(row, other) },
      { type: 'create_row', database_id: 'other', view_id: 'grid', properties: [linked(row, other)] },
    ]);
  });

  test('a half-typed row stays with its relation when the property above it is removed', async () => {
    const field = (id: string, name: string) => ({ id, name, field_type_id: FieldType.Relation });

    await edit(
      [
        {
          type: 'create_row',
          database_id: 'other',
          view_id: 'grid',
          properties: [relation('tasks'), relation('invoices')],
        },
      ],
      [field('tasks', 'Tasks'), field('invoices', 'Invoices')]
    );
    const [first, second] = screen.getAllByLabelText('Row ID');

    fireEvent.change(first, { target: { value: 'half a task' } });
    fireEvent.change(second, { target: { value: 'half an invoice' } });
    fireEvent.click(screen.getAllByText('Remove property')[0]);
    expect(shown('Property')).toEqual(['Invoices']);
    expect(screen.getByLabelText('Row ID').value).toBe('half an invoice');
    const property = screen.getByLabelText('Property');

    // The list stays, and with it the keyboard focus.
    fireEvent.change(property, { target: { value: 'tasks' } });
    expect(screen.getByLabelText('Property')).toBe(property);
  });
});

// The second one is a filter of a native client that was regrouped in this app, which made its numbers text.
test.each([
  { filter_type: 2n, ty: 3n, condition: 0n },
  { filter_type: '2', ty: '3', condition: '0' },
])('filters that a native client wrote are copied into a rule as plain numbers (%#)', async (stored) => {
  const leaf = { id: 'f', field_id: 'state', content: '1' };
  const plain = [{ id: 'group', filter_type: 0, children: [{ ...leaf, filter_type: 2, ty: 3, condition: 0 }] }];

  mockFilters = [{ id: 'group', filter_type: 0n, children: [{ ...leaf, ...stored }] }];
  // Jest cannot report a difference that holds a bigint.
  expect(JSON.stringify(copyViewFilters({ toJSON: () => mockFilters }))).toBe(JSON.stringify(plain));
  expect(copyViewFilters(undefined)).toEqual([]);

  api.patch.mockResolvedValue({ ...rule, revision: 6 });
  manager();
  fireEvent.click(await screen.findByText('Existing'));
  fireEvent.click(await screen.findByText('Use this view’s filters'));
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  expect(JSON.stringify(api.patch.mock.calls[0][4])).toBe(JSON.stringify({ conditions: plain }));
});

test.each([strings.databaseAutomation.create, 'Existing'])(
  'conditions are saved as they were copied from the view, added and edited (%s)',
  async (name) => {
    const text = strings.databaseAutomation;
    const urgent = { id: 'urgent', field_id: 'labels', ty: 4, filter_type: 2, condition: 2, content: 'urgent' };
    const content = JSON.stringify({ options: [{ id: 'urgent', name: 'Urgent', color: 'Pink' }] });
    const options = new Map([[String(FieldType.MultiSelect), new Map([['content', content]])]]);
    const schema = new Map([
      ['state', new Map<string, unknown>([['ty', FieldType.SingleSelect]])],
      [
        'labels',
        new Map<string, unknown>([
          ['ty', FieldType.MultiSelect],
          ['type_option', options],
        ]),
      ],
    ]);

    mockFilters = [{ id: 'group', filter_type: 0, children: [{ ...urgent, content: 'urgent,deleted' }] }];
    jest.mocked(useDatabaseFields).mockReturnValue(schema as unknown as ReturnType<typeof useDatabaseFields>);
    jest.mocked(getServerInfoSnapshot).mockReturnValue({ status: 'loading' });
    jest.mocked(nanoid).mockReturnValue('added');
    api.create.mockResolvedValue(rule);
    api.patch.mockResolvedValue(rule);
    manager();
    fireEvent.click(await screen.findByText(name));
    fireEvent.click(await screen.findByText(text.conditions));
    fireEvent.click(screen.getByText(text.useFilters));
    fireEvent.change(screen.getByLabelText(text.group), { target: { value: '1' } });
    // The group of the view has a list of its own. The last one belongs to the automation.
    fireEvent.change(screen.getAllByLabelText(text.conditionField)[1], { target: { value: 'state' } });
    fireEvent.click(screen.getAllByText(text.addCondition)[1]);
    fireEvent.click(screen.getAllByText('Choose Done')[1]);
    fireEvent.click(screen.getByText(text.save));
    const save = name === 'Existing' ? api.patch : api.create;

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect((save.mock.calls[0][name === 'Existing' ? 4 : 3] as DatabaseRule).conditions).toEqual([
      { id: 'group', filter_type: 1, children: [urgent] },
      { id: 'added', field_id: 'state', ty: 3, filter_type: 2, condition: 0, content: 'done' },
    ]);
  }
);

test('names keep their characters in the texts of the editor and in a copy', async () => {
  const name = 'R&D <plan>';

  api.list.mockResolvedValue({ items: [{ ...rule, name }] });
  api.get.mockResolvedValue({ ...rule, name });
  api.create.mockImplementation(async (_w, _d, id, data) => ({ ...rule, ...data, id, revision: 1 }));
  fullManager();
  await chooseRuleOption('Delete', name);
  expect(screen.getByText(`Delete “${name}”?`)).toBeTruthy();
  fireEvent.click(screen.getByText('Cancel'));
  await chooseRuleOption('Duplicate', name);
  await waitFor(() => expect(api.create).toHaveBeenCalled());
  expect(api.create.mock.calls[0][3].name).toBe(`Copy of ${name}`);
});
