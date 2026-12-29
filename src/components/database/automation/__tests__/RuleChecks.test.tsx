/** What the form of an automation checks before it saves, with a real document of the database. */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { type JSXElementConstructor, type ReactElement } from 'react';

import { ERROR_CODE } from '@/application/constants';
import { DatabaseContext, type DatabaseContextState, FieldType } from '@/application/database-yjs';
import { databaseDoc, databaseIn } from '@/application/database-yjs/__tests__/database-documents';
import type { ServerInfo } from '@/application/services/js-services/http/auth-api';
import {
  type AutomationText,
  type DatabaseRule,
  type EmailRecipient,
  type PropertyValue,
  type RuleAction,
  ruleApi,
  type RuleTrigger,
  type ScheduleState,
  type TargetField,
  type TextPart,
} from '@/application/services/js-services/http/automation-api';
import { YjsDatabaseKey } from '@/application/types';
import { AFConfigContext } from '@/components/main/app.hooks';
import { Dialog, DialogTitle } from '@/components/ui/dialog';

import { AutomationDialogContent } from '../AutomationDialogContent';
import { RuleForm } from '../AutomationEditor';
import { actionTypes, copyViewFilters, firstRuleIssue, ruleCapabilities, takesOne, triggerTypes } from '../model';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, args?: { n?: number }) => [key, args?.n].filter(Boolean).join(' '),
    i18n: { language: 'en' },
  }),
}));
jest.mock('@/application/services/js-services/http/automation-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/automation-api'),
  ruleApi: {
    get: jest.fn(),
    patch: jest.fn(),
    getSchedule: jest.fn(),
    databases: jest.fn(),
    fields: jest.fn(),
    webhooks: jest.fn(),
  },
}));
jest.mock('@/application/services/js-services/http/integration-api', () => ({
  listConnections: jest.fn(async () => [{ id: 'account', provider: 'gmail', status: 'active' }]),
}));
jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => {
  const people = {
    users: [
      { person_id: 'a1313732-df09-445c-b6d1-21fff973252b', name: 'Avery' },
      { person_id: 'b2119c1c-c9e1-4bcd-b54c-b31ba43ee9de', name: 'Morgan' },
    ],
    fetchUsers: async () => undefined,
  };

  return { useMentionableUsers: () => people };
});

const api = ruleApi as jest.Mocked<typeof ruleApi>;
const caps = ruleCapabilities({
  enable_database_automations: true,
  database_automation_triggers: triggerTypes,
  database_automation_actions: actionTypes,
  database_automation_trigger_features: ['property_edited_v1'],
  database_automation_scope_features: ['row_scoped_v1', 'button_interactions_v1'],
  database_automation_webhook_features: ['selected_properties_v1'],
  database_automation_value_features: ['formula_expression_v1'],
} as ServerInfo);
const options = {
  content: JSON.stringify({
    options: [
      { id: 'open', name: 'Open' },
      { id: 'done', name: 'Done' },
    ],
  }),
};
const properties: Record<string, { type: FieldType; option?: Record<string, unknown> }> = {
  title: { type: FieldType.RichText },
  points: { type: FieldType.Number },
  due: { type: FieldType.DateTime },
  status: { type: FieldType.SingleSelect, option: options },
  labels: { type: FieldType.MultiSelect, option: options },
  assignee: { type: FieldType.Person },
  reviewer: { type: FieldType.Person, option: { content: JSON.stringify({ is_single_select: true }) } },
  parent: { type: FieldType.Relation, option: { database_id: 'parents', source_limit: 1 } },
  subtasks: { type: FieldType.Relation, option: { database_id: 'tasks' } },
  blockers: { type: FieldType.Relation, option: { database_id: 'tasks' } },
  customer: { type: FieldType.Relation, option: { database_id: 'clients' } },
  legacy: { type: FieldType.Relation, option: { source_limit: 1 } },
  created: { type: FieldType.CreatedTime },
  edited: { type: FieldType.LastEditedTime },
  author: { type: FieldType.CreatedBy },
  editor: { type: FieldType.LastEditedBy },
  spent: { type: FieldType.Time },
  link: { type: FieldType.URL },
  summary: { type: FieldType.Summary },
  done: { type: FieldType.Checkbox },
  steps: { type: FieldType.Checklist },
  files: { type: FieldType.Media },
  total: { type: FieldType.Rollup },
  score: { type: FieldType.Formula },
  send: {
    type: FieldType.Button,
    option: { automation_id: 'rule', open_target: { type: 'created_row', action_index: 0 } },
  },
};
const doc = databaseDoc({
  fields: Object.fromEntries(
    Object.entries(properties).map(([id, { type, option = {} }]) => [
      id,
      { id, name: id, ty: type, type_option: { [type]: option } },
    ])
  ),
});
const schema = databaseIn(doc).get(YjsDatabaseKey.fields);
const fields = Object.entries(properties).map(([id, { type }]) => ({ id, name: id, type }));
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

const settle = () => act(async () => undefined);

/** What is wrong with a definition: a section, or the index of an action. */
const issue = (changes: Partial<DatabaseRule>) => firstRuleIssue({ ...rule, ...changes }, fields, false, 'd', schema);

async function form(base: Partial<DatabaseRule> = {}, wrapper?: JSXElementConstructor<{ children: ReactElement }>) {
  const ui = render(
    <AFConfigContext.Provider value={{ isAuthenticated: true, openLoginModal: jest.fn() } as never}>
      <DatabaseContext.Provider
        value={
          {
            readOnly: false,
            databaseDoc: doc,
            databasePageId: 'view',
            activeViewId: 'view',
            workspaceId: 'w',
          } as DatabaseContextState
        }
      >
        <RuleForm
          workspace='w'
          database='d'
          id='rule'
          base={{ ...rule, ...base }}
          fields={fields}
          caps={caps}
          copyFilters={() => []}
          back={jest.fn()}
          saved={jest.fn()}
        />
      </DatabaseContext.Provider>
    </AFConfigContext.Provider>,
    { wrapper }
  );

  await settle();
  return ui;
}

const text = (key: string) => `databaseAutomation.${key}`;
const label = (key: string) => screen.getByLabelText<HTMLSelectElement & HTMLInputElement>(text(key));
const button = (key: string) => screen.getByRole<HTMLButtonElement>('button', { name: text(key) });
const open = (section: string) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${text(section)}`) }));
const choose = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const choices = (key: string) => Array.from(label(key).options, (option) => option.value).filter(Boolean);
/** What a list offers besides the saved choice that does not fit any more. */
const offers = (list: HTMLSelectElement) =>
  Array.from(list.options)
    .filter((option) => option.value && option.textContent !== text('savedChoice'))
    .map((option) => option.value);
const chosen = (key: string) => Array.from(label(key).selectedOptions, (option) => option.value);
const toggle = (key: string, value: string) => fireEvent.click(label(key).querySelector(`option[value=${value}]`)!);

/** The label of a place, or the sentence if that has the focus itself. */
const named = (place: Element | null) => place?.getAttribute('aria-label') ?? place?.textContent;
/** The sentence that a screen reader adds to the place. */
const explained = (place: Element | null) =>
  document.getElementById(place?.getAttribute('aria-describedby') ?? '')?.textContent;

/** Follows the line below the form that names the problem, and returns what has the focus then. */
async function follow(line: string) {
  expect(button('save').disabled).toBe(true);
  fireEvent.click(button(line));
  await act(() => new Promise((done) => requestAnimationFrame(() => done(undefined))));
  return document.activeElement;
}

beforeEach(() => {
  jest.clearAllMocks();
  api.databases.mockResolvedValue({
    databases: ['d', 'clients', 'projects'].map((id) => ({
      database_id: id,
      views: [{ view_id: id + '-view', name: id }],
    })),
    has_more: false,
  });
  api.fields.mockResolvedValue([]);
  api.webhooks.mockResolvedValue({ items: [{ id: 'endpoint', name: 'Deploys', disabled: false }] });
});

const webhook = (...property_ids: string[]): RuleAction => ({
  type: 'webhook_properties',
  endpoint_id: 'endpoint',
  message: 'Changed',
  property_ids,
});

test('the lists offer only the properties that the server accepts', async () => {
  await form({ trigger: { type: 'row_updated' }, actions: [webhook()] });
  open('trigger');
  open('conditions');
  const without = (...ids: string[]) => Object.keys(properties).filter((id) => !ids.includes(id));
  const computed = ['total', 'score', 'send'];

  expect(choices('watchFields')).toEqual(without('created', 'edited', 'author', 'editor', ...computed));
  // Views have no filters for the last two.
  expect(choices('conditionField')).toEqual(without(...computed, 'summary', 'files'));
  expect(choices('webhookProperties')).toEqual(without(...computed));
});

const edited = (field_id: string, content: string): RuleTrigger => ({
  type: 'row_events',
  triggers: [{ type: 'property_edited', field_id, ty: FieldType.SingleSelect, condition: 0, content }],
});
const variable = (value: PropertyValue): RuleAction => ({ type: 'define_variable', name: 'v', value });
const set = (field_id: string, value: PropertyValue): RuleAction => ({ type: 'set_property', field_id, value });
const template = (...parts: TextPart[]): RuleAction => ({
  type: 'notify',
  notify_actor: true,
  message_template: { parts },
});
const formula = (expression: string) => variable({ kind: 'expression', expression });

test.each<[string, string, (id: string) => Partial<DatabaseRule>]>([
  ['a watched property', 'status', (id) => ({ trigger: { type: 'row_updated', field_ids: ['title', id] } })],
  [
    'the property of a status',
    'status',
    (id) => ({ trigger: { type: 'status_set_to', field_id: id, option_id: 'done' } }),
  ],
  [
    'the option of a status',
    'done',
    (id) => ({ trigger: { type: 'status_set_to', field_id: 'status', option_id: id } }),
  ],
  ['an option of an edit', 'done', (id) => ({ trigger: edited('status', `open,${id}`) })],
  ['a property in a text', 'title', (field_id) => ({ actions: [template({ type: 'field', field_id })] })],
  [
    'a property in a formula of a text',
    'title',
    (id) => ({ actions: [template({ type: 'expression', expression: `prop("${id}")` })] }),
  ],
  ['a property in a variable', 'title', (field_id) => ({ actions: [variable({ kind: 'field', field_id })] })],
  ['a property in a formula', 'points', (id) => ({ actions: [formula(`prop("${id}") + 1`)] })],
  ['the property to set', 'title', (id) => ({ actions: [set(id, { kind: 'text', value: 'x' })] })],
  ['the option to set', 'done', (value) => ({ actions: [set('status', { kind: 'single_select', value })] })],
  [
    'one of the options to set',
    'done',
    (id) => ({ actions: [set('labels', { kind: 'multi_select', value: ['open', id] })] }),
  ],
  [
    'an option to add',
    'done',
    (id) => ({ actions: [set('labels', { kind: 'multi_select_delta', operation: 'add', value: [id] })] }),
  ],
  [
    'a property with recipients',
    'assignee',
    (id) => ({ actions: [{ type: 'notify', person_field_ids: ['author', id] }] }),
  ],
  ['a property for a webhook', 'title', (id) => ({ actions: [webhook('points', id)] })],
])('%s that was deleted is marked', (_, known, names) => {
  const place = names('gone').trigger ? 'trigger' : 0;

  expect(issue(names(known))).toBeUndefined();
  expect(issue(names('gone'))).toBe(place);
  // Without the document of the database, nobody can tell.
  expect(firstRuleIssue({ ...rule, ...names('gone') }, fields)).toBeUndefined();
});

test('a property that lost its value is marked, stays in its list and can be removed there', async () => {
  await form({ trigger: { type: 'row_updated', field_ids: ['title', 'score'] }, actions: [webhook('score')] });
  // Somebody who changes only the name is not asked for more.
  choose(label('name'), 'Renamed');
  expect(button('save').disabled).toBe(false);
  choose(label('timezone'), 'Europe/Paris');
  expect(await follow('checkTrigger')).toBe(label('watchFields'));
  expect(chosen('watchFields')).toEqual(['title', 'score']);
  toggle('watchFields', 'score');
  expect(choices('watchFields')).not.toContain('score');
  expect(await follow('checkAction 1')).toBe(label('webhookProperties'));
  expect(chosen('webhookProperties')).toEqual(['score']);
  toggle('webhookProperties', 'title');
  toggle('webhookProperties', 'score');
  expect(choices('webhookProperties')).not.toContain('score');
  expect(button('save').disabled).toBe(false);
});

test('an option that was deleted stops a paused automation at its property, but not a new name', async () => {
  const closing = set('status', { kind: 'single_select', value: 'gone' });

  await form({ enabled: false, disabled_reason: 'definition_invalid', actions: [closing] });
  choose(label('name'), 'Renamed');
  expect(button('save').disabled).toBe(false);
  fireEvent.click(label('enabled'));
  expect(await follow('checkAction 1')).toBe(label('option'));
  choose(label('option'), 'done');
  expect(button('save').disabled).toBe(false);
});

const clients = [
  { id: 'client', name: 'Client', field_type_id: FieldType.RichText },
  {
    id: 'stage',
    name: 'Stage',
    field_type_id: FieldType.SingleSelect,
    type_option: { content: { options: [{ id: 'won', name: 'Won' }] } },
  },
  { id: 'projects', name: 'Projects', field_type_id: FieldType.Relation, type_option: { database_id: 'projects' } },
  {
    id: 'main',
    name: 'Main project',
    field_type_id: FieldType.Relation,
    type_option: { database_id: 'projects', source_limit: 1 },
  },
  {
    id: 'owner',
    name: 'Owner',
    field_type_id: FieldType.Person,
    type_option: { content: JSON.stringify({ is_single_select: true }) },
  },
  { id: 'score', name: 'Score', field_type_id: FieldType.Formula },
] as TargetField[];
const create = (field_id: string, value: PropertyValue = { kind: 'text', value: 'x' }): RuleAction => ({
  type: 'create_row',
  database_id: 'clients',
  view_id: 'clients-view',
  properties: [{ field_id, value }],
});
const editWhere = (field_id: string, ty: FieldType, content: string): RuleAction => ({
  type: 'edit_row',
  database_id: 'clients',
  row: {
    type: 'matching',
    conditions: [
      { id: 'g', filter_type: 1, children: [{ id: 'c', filter_type: 2, field_id, ty, condition: 0, content }] },
    ],
  },
  properties: [{ field_id: 'client', value: { kind: 'text', value: 'x' } }],
});
const stage = (value: string): PropertyValue => ({ kind: 'single_select', value });
const [avery, morgan] = ['a1313732-df09-445c-b6d1-21fff973252b', 'b2119c1c-c9e1-4bcd-b54c-b31ba43ee9de'];
const people = (...value: string[]): PropertyValue => ({ kind: 'person', value });
const rows = (...value: string[]): PropertyValue => ({ kind: 'relation', value });

test.each<[string, RuleAction, RuleAction, string]>([
  ['property', create('client'), create('gone'), 'property'],
  ['value in a property', create('client'), create('score'), 'property'],
  ['option', create('stage', stage('won')), create('stage', stage('gone')), 'option'],
  ['type', create('client'), create('client', { kind: 'number', value: 1 }), 'source'],
  ['place for two people', create('owner', people(avery)), create('owner', people(avery, morgan)), 'takesOne'],
  ['place for two rows', create('main', rows(avery)), create('main', rows(avery, morgan)), 'takesOne'],
  [
    'link',
    create('projects', { kind: 'field', field_id: 'legacy' }),
    create('projects', { kind: 'field', field_id: 'subtasks' }),
    'value',
  ],
  [
    'property for a condition',
    editWhere('client', FieldType.RichText, 'x'),
    editWhere('gone', FieldType.RichText, 'x'),
    '',
  ],
  [
    'option for a condition',
    editWhere('stage', FieldType.SingleSelect, 'won'),
    editWhere('stage', FieldType.SingleSelect, 'won,gone'),
    '',
  ],
])(
  'another database without such a %s stops the save, once its properties are read',
  async (_, valid, outdated, place) => {
    let answer: (fields: TargetField[]) => void = () => undefined;

    api.fields.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { unmount } = await form({ actions: [rule.actions[0], outdated] });

    choose(label('timezone'), 'Europe/Paris');
    // Until then only the server can tell.
    expect(button('save').disabled).toBe(false);
    await act(async () => answer(clients));
    const focus = await follow('checkAction 2');

    if (place) expect(named(focus)).toBe(text(place));
    unmount();
    await form({ actions: [rule.actions[0], valid] });
    choose(label('timezone'), 'Europe/Paris');
    await act(async () => answer(clients));
    expect(button('save').disabled).toBe(false);
  }
);

const define = (name: string, value: PropertyValue): RuleAction => ({ type: 'define_variable', name, value });

test('linked rows are offered for the database that they belong to, and where nobody can tell', async () => {
  const actions = [
    define('own', { kind: 'field', field_id: 'subtasks' }),
    define('alias', { kind: 'variable', name: 'own' }),
    define('fixed', { kind: 'relation', value: ['e5e8c286-c7c7-4c44-8e15-12f6e4987004'] }),
    define('unknown', { kind: 'field', field_id: 'legacy' }),
  ];
  const editLinked = (database_id: string): RuleAction => ({
    type: 'edit_row',
    database_id,
    row: { type: 'variable', name: 'alias' },
    properties: [{ field_id: 'client', value: { kind: 'text', value: 'x' } }],
  });
  const variables = () => screen.getAllByLabelText<HTMLSelectElement>(text('variableName'))[4];
  const names = () => offers(variables());

  api.fields.mockResolvedValue(clients);
  const { unmount } = await form({ actions: [...actions, editLinked('tasks')] });

  choose(label('timezone'), 'Europe/Paris');
  expect(names()).toEqual(['own', 'alias', 'fixed', 'unknown']);
  expect(button('save').disabled).toBe(false);
  unmount();
  await form({ actions: [...actions, editLinked('clients')] });
  choose(label('timezone'), 'Europe/Paris');
  expect(names()).toEqual(['fixed', 'unknown']);
  expect(await follow('checkAction 5')).toBe(variables());
  choose(variables(), 'fixed');
  expect(button('save').disabled).toBe(false);
});

test.each<[PropertyValue, boolean]>([
  [{ kind: 'field', field_id: 'subtasks' }, true],
  [{ kind: 'field', field_id: 'legacy' }, true],
  [{ kind: 'field', field_id: 'customer' }, false],
  [{ kind: 'variable', name: 'tasks' }, true],
  [{ kind: 'variable', name: 'clients' }, false],
])('a relation of this database takes linked rows only from its own database (%j)', async (value, fits) => {
  await form({
    actions: [
      define('tasks', { kind: 'field', field_id: 'subtasks' }),
      define('clients', { kind: 'field', field_id: 'customer' }),
      set('blockers', value),
    ],
  });
  choose(label('timezone'), 'Europe/Paris');
  const offered = screen.getAllByLabelText<HTMLSelectElement>(text('value'))[2];

  expect(offers(offered)).toEqual(value.kind === 'field' ? ['subtasks', 'blockers', 'legacy'] : ['tasks']);
  expect(button('save').disabled).toBe(!fits);
  if (!fits) expect(await follow('checkAction 3')).toBe(offered);
});

const person = 'e5e8c286-c7c7-4c44-8e15-12f6e4987004';
const leaf = (field_id: string, condition: number, content: string, ty = properties[field_id].type) => ({
  id: `${field_id} ${condition}`,
  filter_type: 2,
  field_id,
  ty,
  condition,
  content,
});
const group = (...children: unknown[]) => ({ id: 'group', filter_type: 1, children });

test.each([
  ['title', 2, 'x'],
  ['link', 0, 'https://appflowy.com'],
  ['summary', 3, 'x'],
  ['points', 2, '5'],
  ['status', 0, 'open'],
  ['labels', 2, 'open,done'],
  ['assignee', 0, JSON.stringify([person])],
  ['author', 1, '["52"]'],
  ['editor', 0, '["52"]'],
  ['subtasks', 2, JSON.stringify([person])],
  ['due', 0, '{"timestamp":1764547200}'],
  ['due', 5, '{"start":1764547200,"end":1764633600}'],
  ['created', 1, '{"relative_date":"Today"}'],
])('a condition on "%s" (%s) needs its value', (field_id, condition, content) => {
  expect(issue({ conditions: [leaf(field_id, condition, '')] })).toBe('conditions');
  expect(issue({ conditions: [leaf(field_id, condition, content)] })).toBeUndefined();
  // Without the document of the database, nobody can tell.
  expect(firstRuleIssue({ ...rule, conditions: [leaf(field_id, condition, '')] }, fields)).toBeUndefined();
});

test('a condition that the server takes without a value, or with a deleted option, does not stop the save', () => {
  const conditions = [
    ...['title', 'link', 'summary', 'points', 'spent'].flatMap((id) => [leaf(id, 6, ''), leaf(id, 7, '')]),
    ...['status', 'labels'].flatMap((id) => [leaf(id, 4, ''), leaf(id, 5, '')]),
    ...['assignee', 'author', 'editor'].flatMap((id) => [leaf(id, 2, ''), leaf(id, 3, '')]),
    ...['subtasks', 'done', 'steps', 'files'].flatMap((id) => [leaf(id, 0, ''), leaf(id, 1, '')]),
    ...[6, 7, 14, 15, 16, 21, 28, 29].map((condition) => leaf('due', condition, '')),
    ...['created', 'edited'].flatMap((id) => [leaf(id, 16, ''), leaf(id, 28, '')]),
    // It reads this as "is 0".
    leaf('spent', 0, ''),
    // No row has an option that was deleted.
    leaf('status', 0, 'gone'),
    leaf('labels', 3, 'gone'),
  ];

  expect(issue({ conditions })).toBeUndefined();
  expect(issue({ conditions: [group(...conditions)] })).toBeUndefined();
});

test.each([
  // An older version could store any text in the filter of a view.
  ['points', 'many', '-2.5'],
  ['points', '50%', '0.5'],
  ['spent', '1.5', '90'],
  ['spent', '0.5', '-90'],
])('a condition on "%s" cannot compare with %s, but with %s', async (field_id, unreadable, number) => {
  expect(issue({ conditions: [leaf(field_id, 2, number)] })).toBeUndefined();
  // It has no value then.
  expect(issue({ conditions: [leaf(field_id, 6, unreadable)] })).toBeUndefined();
  await form({ conditions: [leaf(field_id, 2, unreadable)] });
  choose(label('timezone'), 'Europe/Paris');
  const condition = await follow('checkTrigger');

  expect(named(condition)).toBe(field_id);
  expect(explained(condition)).toBe(text(field_id === 'spent' ? 'wholeNumber' : 'unfinishedCondition'));
});

test.each([
  ['status', 0, 'gone', true],
  ['labels', 3, 'open,gone', true],
  ['labels', 3, 'open, done', false],
  ['labels', 2, '', false],
  // It has no value then.
  ['status', 4, 'gone', false],
  ['title', 2, 'gone', false],
])('a condition on "%s" (%s) says that it has a deleted option (%s: %s)', async (id, condition, content, says) => {
  await form({ conditions: [leaf(id, condition, content)] });
  open('conditions');
  expect(!!screen.queryByText(text('savedChoice'))).toBe(says);
});

test('an empty group and a condition that the server cannot check stop the save, in a group, too', () => {
  const finished = leaf('title', 2, 'x');

  expect(issue({ conditions: [finished, group(finished, group(finished))] })).toBeUndefined();
  for (const node of [
    group(),
    leaf('score', 2, 'x'),
    leaf('total', 2, 'x'),
    leaf('gone', 2, 'x', FieldType.RichText),
    // These have no end date.
    leaf('created', 8, JSON.stringify({ timestamp: 1700000000 })),
    leaf('edited', 22, ''),
    // Status was a text when the condition was made.
    leaf('status', 2, 'x', FieldType.RichText),
  ]) {
    expect(issue({ conditions: [finished, node] })).toBe('conditions');
    expect(issue({ conditions: [group(finished, group(finished, node))] })).toBe('conditions');
  }
});

test('the line below the form leads to the condition that is not finished', async () => {
  await form({ conditions: [leaf('title', 2, 'x')] });
  open('conditions');
  choose(label('conditionField'), 'points');
  fireEvent.click(button('addCondition'));
  open('conditions');
  const added = await follow('checkTrigger');

  expect(added?.textContent).toContain('points');
  expect(added?.getAttribute('aria-label')).toBe('points');
  expect(explained(added)).toBe(text('unfinishedCondition'));
  expect(screen.getAllByText(text('unfinishedCondition'))).toHaveLength(1);
  expect(added?.classList).toContain('border-border-error-thick');
  expect(added?.closest('section')?.classList).toContain('border-border-error-thick');
  fireEvent.click(within(added as HTMLElement).getByText(text('removeCondition')));
  expect(screen.queryByText(text('checkTrigger'))).toBeNull();

  // A group shows its frame in red only when it is empty.
  choose(label('conditionField'), 'points');
  fireEvent.click(button('addGroup'));
  const [, frame, inner] = Array.from(document.querySelectorAll('fieldset[class*=border]'));

  expect(frame.contains(inner)).toBe(true);
  expect(await follow('checkTrigger')).toBe(inner);
  expect(frame.classList).not.toContain('border-border-error-thick');
  fireEvent.click(within(inner as HTMLElement).getByText(text('removeCondition')));
  expect(await follow('checkTrigger')).toBe(frame);
});

test('an automation of the API that finds rows in ways that this editor does not offer can be changed', async () => {
  const conditions = [
    ...['due', 'created', 'edited', 'author', 'editor', 'spent', 'files', 'summary'].map((id) => leaf(id, 6, '')),
    { ...leaf('title', 2, 'x'), filter_type: undefined },
  ];

  api.fields.mockResolvedValue(fields.map(({ type, ...field }) => ({ ...field, field_type_id: type })));
  await form({
    actions: [
      {
        type: 'edit_row',
        database_id: 'd',
        row: { type: 'matching', conditions: [...conditions, group(...conditions)] },
        properties: [{ field_id: 'title', value: { kind: 'text', value: 'x' } }],
      },
    ],
  });
  choose(label('timezone'), 'Europe/Paris');
  expect(button('save').disabled).toBe(false);
});

test('a filter of a view is copied with the number that the view reads', () => {
  const copied = (...filters: unknown[]) => copyViewFilters({ toJSON: () => filters });

  for (const [content, number] of [
    ['2,500', '2500'],
    ['5 ', '5'],
    ['$1.50', '1.5'],
    ['', ''],
    ['many', 'many'],
  ]) {
    const [stored, plain] = [leaf('points', 0, content), leaf('points', 0, number)];

    expect(copied(stored, group(stored, { ...stored, ty: '1' }))).toEqual([plain, group(plain, plain)]);
  }

  // Only a number has thousands.
  expect(copied(leaf('title', 0, '2,500'))).toEqual([leaf('title', 0, '2,500')]);
});

test('a filter of a view is copied without the options that were deleted', () => {
  const copied = (...filters: unknown[]) => copyViewFilters({ toJSON: () => filters }, schema);
  const [stored, plain] = [leaf('labels', 2, 'open,gone'), leaf('labels', 2, 'open')];

  expect(copied(stored, group(stored, stored))).toEqual([plain, group(plain, plain)]);
  // The form marks what is left, so nobody saves a rule that never runs.
  expect(copied(leaf('status', 0, 'gone'))).toEqual([leaf('status', 0, '')]);
  expect(issue({ conditions: copied(leaf('status', 0, 'gone')) })).toBe('conditions');
  // The property has another type now, or is not known here.
  for (const other of [
    leaf('title', 0, 'gone', FieldType.SingleSelect),
    leaf('missing', 0, 'gone', FieldType.SingleSelect),
  ])
    expect(copied(other)).toEqual([other]);
});

const mail = (
  type: string,
  recipients: Partial<Record<'to' | 'cc' | 'bcc', EmailRecipient[]>>,
  reply_to?: EmailRecipient
) => ({ type, connection_id: 'account', ...recipients, reply_to, subject: 'News', message: 'Hello' } as RuleAction);
const address = (value: AutomationText): EmailRecipient => ({ type: 'address', value });

test.each<[string, (value: AutomationText) => EmailRecipient]>([
  ['connected_email', (value) => value],
  ['addressed_email', (value) => value],
  ['member_addressed_email', address],
])('%s needs addresses that a mail can have', (type, recipient) => {
  const sent = (value: AutomationText) =>
    issue({ actions: [mail(type, { to: [recipient('ann@example.com'), recipient(value)] })] });
  const parts = (value: string) => ({
    parts: [
      { type: 'text', value: value.slice(0, 1) },
      { type: 'text', value: value.slice(1) },
    ] as TextPart[],
  });

  // Compared with the server's own check, which also takes the unusual ones.
  for (const value of [
    'bob@example.com',
    ' Bob@Example.com ',
    "o'brien+news@mail.example.co.uk",
    '"john smith"@example.com',
    'jürgen@例え.jp',
    'bob@my_host.com',
    'bob@1.2.3.4',
  ]) {
    expect([value, sent(value), sent(parts(value))]).toEqual([value, undefined, undefined]);
  }

  for (const value of [
    'bob',
    'bob@example',
    '@example.com',
    'bob@example..com',
    'bob smith@example.com',
    'bob@example.com, eve@example.com',
    'Bob <bob@example.com>',
    'mailto:bob@example.com',
    'bob@[1.2.3.4]',
  ]) {
    expect([value, sent(value), sent(parts(value))]).toEqual([value, 0, 0]);
  }

  // The row decides what this is.
  expect(sent({ parts: [...parts('bob').parts, { type: 'field', field_id: 'title' }] })).toBeUndefined();
});

test('nobody can be in two of To, Cc and Bcc, but once more in the same one is fine', () => {
  const member: EmailRecipient = { type: 'workspace_user', user_id: person };
  const field: EmailRecipient = { type: 'person_field', field_id: 'assignee' };
  const sent = (type: string, ...lists: EmailRecipient[][]) =>
    issue({ actions: [mail(type, { to: lists[0], cc: lists[1], bcc: lists[2] }, lists[3]?.[0])] });

  expect(sent('addressed_email', ['bob@example.com'], [], [' BOB@example.com'])).toBe(0);
  expect(sent('addressed_email', ['bob@example.com', 'bob@example.com'], ['eve@example.com'])).toBeUndefined();
  expect(sent('addressed_email', ['bob@example.com'], [], [], ['bob@example.com'])).toBeUndefined();
  expect(sent('addressed_email', ['bob@example.com'], [], [], ['bob'])).toBe(0);

  for (const someone of [member, field, { type: 'actor' } as EmailRecipient, address('bob@example.com')]) {
    const other = address('eve@example.com');

    expect(sent('member_addressed_email', [someone, someone], [other], [], [someone])).toBeUndefined();
    expect(sent('member_addressed_email', [other], [someone], [someone])).toBe(0);
  }

  const fromRow = address({ parts: [{ type: 'field', field_id: 'title' }] });

  expect(sent('member_addressed_email', [fromRow], [fromRow])).toBeUndefined();
});

test('the line below the form leads to the address that a mail cannot have', async () => {
  const wrong = text('reasons.invalid_email_recipient');

  await form({ actions: [mail('addressed_email', { to: ['ann@example.com'], cc: ['bob'] }, 'eve@example.com')] });
  choose(label('timezone'), 'Europe/Paris');
  expect(screen.getAllByText(wrong)).toHaveLength(1);
  expect(await follow('checkAction 1')).toBe(label('cc'));
  choose(label('cc'), 'ann@example.com');
  expect(screen.getAllByText(wrong)).toHaveLength(2);
  expect(await follow('checkAction 1')).toBe(label('to'));
  choose(label('cc'), 'bob@example.com');
  expect(screen.queryByText(wrong)).toBeNull();
  expect(button('save').disabled).toBe(false);
  choose(label('reply_to'), 'eve');
  expect(await follow('checkAction 1')).toBe(label('reply_to'));
});

test('the line below the form leads to the person who gets a mail twice', async () => {
  await form({
    actions: [
      mail('member_addressed_email', { to: [address('bob')], cc: [{ type: 'actor' }], bcc: [{ type: 'actor' }] }),
    ],
  });
  choose(label('timezone'), 'Europe/Paris');
  expect(await follow('checkAction 1')).toBe(label('to'));
  choose(label('to'), 'bob@example.com');
  const [, cc, bcc, reply] = screen.getAllByLabelText<HTMLSelectElement>(text('recipientSource'));

  expect(await follow('checkAction 1')).toBe(cc);
  expect(bcc.getAttribute('aria-invalid')).toBe('true');
  expect(reply.getAttribute('aria-invalid')).toBeNull();
  choose(cc, 'address');
  choose(label('cc'), 'eve@example.com');
  expect(button('save').disabled).toBe(false);
});

const field = (field_id: string): PropertyValue => ({ kind: 'field', field_id });
const calculated = (operator: string, left: PropertyValue, right: PropertyValue) =>
  variable({ kind: 'formula', value: { operator, left, right } as PropertyValue['value'] });
const number = (value: number): PropertyValue => ({ kind: 'number', value });
const fromRow: AutomationText = { parts: [{ type: 'field', field_id: 'title' }] };

test.each<[string, RuleAction]>([
  ['a text', template({ type: 'field', field_id: 'title' })],
  ['a formula in a text', template({ type: 'expression', expression: 'prop("title")' })],
  ['a variable', variable(field('title'))],
  ['a calculation', calculated('add', field('points'), number(1))],
  ['a formula', formula('prop("points") + 1')],
  ['the ID in a formula', formula('id()')],
  ['a Slack message', { type: 'slack', connection_id: 'account', channel_id: 'channel', message: fromRow }],
  ['an address', mail('addressed_email', { to: [fromRow as EmailRecipient] })],
  ['a value of a new row', create('client', field('title'))],
])('%s cannot come from a row that was deleted', (_, action) => {
  const gone: RuleTrigger = { type: 'row_deleted' };

  expect(issue({ actions: [action] })).toBeUndefined();
  expect(issue({ actions: [action], trigger: gone })).toBe(0);
  expect(issue({ actions: [action], trigger: { type: 'row_events', triggers: [{ type: 'row_created' }, gone] } })).toBe(
    0
  );
});

test('what does not need the deleted row can be saved, and the server judges a formula that Web cannot read', () => {
  for (const action of [
    template({ type: 'text', value: 'A row is gone' }),
    formula('now()'),
    formula('1 +'),
    calculated('add_days', { kind: 'event_time' }, number(7)),
    create('client'),
  ]) {
    expect(issue({ actions: [action], trigger: { type: 'row_deleted' } })).toBeUndefined();
  }
});

test.each<[string, RuleAction, string, string]>([
  [
    'a property in a text',
    template({ type: 'text', value: 'New: ' }, { type: 'field', field_id: 'title' }),
    'combobox',
    'source',
  ],
  ['a formula', formula('prop("points") + 1'), 'textbox', 'kinds.expression'],
])('the line below the form leads to %s that reads the deleted row', async (_, action, role, name) => {
  await form({ actions: [action] });
  open('trigger');
  choose(label('trigger'), 'row_deleted');
  expect(await follow('checkAction 1')).toBe(screen.getAllByRole(role, { name: text(name) }).pop());
});

test.each(['gone', 'score', 'total'])('the line below the form leads to a formula that cannot read %s', async (id) => {
  await form({ actions: [formula(`prop("${id}") + 1`)] });
  choose(label('timezone'), 'Europe/Paris');
  const source = screen.getByRole('textbox', { name: text('kinds.expression') });

  expect(await follow('checkAction 1')).toBe(source);
  choose(source, 'prop("points") + 1');
  expect(source.getAttribute('aria-invalid')).toBe('false');
  expect(button('save').disabled).toBe(false);
});

test('only whole days are added to a date', async () => {
  const later = (days: PropertyValue) => issue({ actions: [calculated('add_days', field('due'), days)] });

  expect([later(number(2)), later(number(-3)), later(field('points'))]).toEqual([undefined, undefined, undefined]);
  expect(later(number(1.5))).toBe(0);
  expect(issue({ actions: [calculated('multiply', number(0.5), number(1.5))] })).toBeUndefined();

  await form({ actions: [calculated('add_days', { kind: 'event_time' }, number(1))] });
  for (const days of ['1.5', 'half']) {
    choose(label('value'), days);
    const place = await follow('checkAction 1');

    expect(place).toBe(label('value'));
    expect(explained(place)).toBe(text('wholeNumber'));
    expect(document.querySelectorAll('[aria-invalid=true]')).toHaveLength(1);
  }

  choose(label('value'), '2');
  expect(document.querySelector('[aria-invalid=true]')).toBeNull();
  expect(screen.queryByText(text('wholeNumber'))).toBeNull();
  expect(button('save').disabled).toBe(false);
});

test('the numbers of any other calculation may have decimals', async () => {
  await form({ actions: [calculated('multiply', number(0.5), number(1.5))] });
  expect(screen.getAllByLabelText<HTMLInputElement>(text('value')).map((field) => field.value)).toEqual(['0.5', '1.5']);
  expect(document.querySelector('[aria-invalid=true]')).toBeNull();
});

const values: Record<string, PropertyValue[]> = {
  title: [
    { kind: 'text', value: 'x' },
    { kind: 'template', parts: [{ type: 'field', field_id: 'title' }] },
  ],
  points: [number(1), calculated('add', number(1), field('points')).value!],
  done: [{ kind: 'checkbox', value: true }],
  due: [
    { kind: 'event_time' },
    { kind: 'date_time', value: '2026-12-28T00:00:00Z' },
    calculated('add_days', field('due'), number(1)).value!,
  ],
  status: [{ kind: 'single_select', value: 'open' }],
  labels: [{ kind: 'multi_select', value: ['open'] }],
  assignee: [people(avery)],
  subtasks: [rows(avery)],
};

test('a property takes only values of its own type, and those from elsewhere, too', () => {
  const written = formula('prop("points")').value!;

  for (const id of Object.keys(values)) {
    for (const [source, own] of Object.entries(values)) {
      for (const value of [...own, field(source)]) {
        const fits = id === source;
        const direct = issue({ actions: [set(id, value)] });
        const later = issue({
          actions: [
            define('first', value),
            define('second', { kind: 'variable', name: 'first' }),
            set(id, { kind: 'variable', name: 'second' }),
          ],
        });

        expect([id, value, direct, later]).toEqual([id, value, ...(fits ? [undefined, undefined] : [0, 2])]);
      }
    }

    // Only the server knows what a formula gives, but never an option, a person or a row.
    const possible = ['title', 'points', 'done', 'due'].includes(id);

    expect([id, issue({ actions: [set(id, written)] })]).toEqual([id, possible ? undefined : 0]);
  }
});

test('a calculation takes only a date and numbers', () => {
  const [one, due] = [number(1), field('due')];

  for (const wrong of [
    calculated('add', field('title'), one),
    calculated('add', one, due),
    calculated('add', due, one),
    calculated('add_days', field('points'), one),
    calculated('add_days', due, field('title')),
    calculated('subtract', calculated('add_days', due, one).value!, one),
  ]) {
    expect([wrong, issue({ actions: [wrong] })]).toEqual([wrong, 0]);
  }

  expect(issue({ actions: [calculated('add_days', due, calculated('add', one, field('points')).value!)] })).toBe(
    undefined
  );
});

test.each<[string, string, string, RuleAction[]]>([
  ['another type', 'source', 'propertyTypeChanged', [set('points', { kind: 'text', value: 'x' })]],
  [
    'another type of calculation',
    'source',
    'propertyTypeChanged',
    [set('due', calculated('add', number(1), number(1)).value!)],
  ],
  ['a property of another type', 'value', 'reasons.target_value_invalid', [set('title', field('points'))]],
  [
    'the only variable, of another type',
    'source',
    'reasons.target_value_invalid',
    [define('n', number(1)), set('title', { kind: 'variable', name: 'n' })],
  ],
  [
    'one of two variables, of another type',
    'value',
    'reasons.target_value_invalid',
    [define('n', number(1)), define('t', { kind: 'text', value: 'x' }), set('title', { kind: 'variable', name: 'n' })],
  ],
  [
    'a part of a calculation',
    'value',
    'reasons.definition_invalid',
    [set('points', calculated('add', field('title'), number(1)).value!)],
  ],
  ['another type in another database', 'source', 'propertyTypeChanged', [create('client', number(1))]],
  ['a property that is only computed now', 'property', '', [set('score', number(1))]],
  ['a deleted property', 'property', '', [set('gone', number(1))]],
])('the line below the form leads to a value that does not fit any more (%s)', async (_, place, sentence, actions) => {
  api.fields.mockResolvedValue(clients);
  await form({ actions });
  choose(label('timezone'), 'Europe/Paris');
  const focus = await follow(`checkAction ${actions.length}`);

  expect([named(focus), explained(focus)]).toEqual([text(place), sentence ? text(sentence) : undefined]);
  if (place === 'property')
    expect((focus as HTMLSelectElement).selectedOptions[0].textContent).toBe(text('savedChoice'));
});

test('no such sentence stands at what fits, is gone or has another reason', async () => {
  const wrong = { kind: 'text', value: 'x' };

  api.fields.mockResolvedValue(clients);
  api.getSchedule.mockResolvedValue({ revision: 1 } as ScheduleState);
  for (const changes of [
    { actions: [define('n', number(1)), set('points', { kind: 'variable', name: 'n' }), set('title', field('title'))] },
    { actions: [set('reviewer', people(avery)), set('parent', rows(avery))] },
    { actions: [set('title', field('gone')), set('title', { kind: 'variable', name: 'gone' })] },
    // Nothing gives these a property.
    { actions: [define('n', field('score')), calculated('add', wrong, wrong)] },
    // Without a row, no property has a value.
    { trigger: { type: 'scheduled' }, actions: [create('client', field('points')), set('title', field('points'))] },
  ] as Partial<DatabaseRule>[]) {
    const { unmount } = await form(changes);

    const sentence = screen.queryByText(/target_value_invalid|definition_invalid|propertyTypeChanged|takesOne/);

    expect([changes, sentence?.textContent]).toEqual([changes, undefined]);
    unmount();
  }
});

test('such a value can be replaced', async () => {
  await form({ actions: [set('points', { kind: 'text', value: 'x' })] });
  choose(label('timezone'), 'Europe/Paris');
  expect(label('source').selectedOptions[0].textContent).toBe(text('savedChoice'));
  choose(label('source'), 'number');
  expect(explained(label('source'))).toBeUndefined();
  choose(label('value'), '5');
  expect(button('save').disabled).toBe(false);
});

test('the focus stays where such a value was replaced, also if its property offers a single kind', async () => {
  api.fields.mockResolvedValue(clients);
  await form({ trigger: { type: 'row_deleted' }, actions: [create('projects', people(avery))] });
  choose(label('timezone'), 'Europe/Paris');
  expect(await follow('checkAction 1')).toBe(label('source'));
  expect(offers(label('source'))).toEqual(['relation']);
  choose(label('source'), 'relation');
  expect(document.activeElement).toBe(label('source'));
  expect(button('save').disabled).toBe(false);
  // A property that is chosen afterwards needs no list for its single kind.
  choose(label('property'), 'main');
  expect(screen.queryByLabelText(text('source'))).toBeNull();
});

test('a value that adds options has a source, and a property of another database must fit, too', async () => {
  const { unmount } = await form({
    actions: [set('labels', { kind: 'multi_select_delta', operation: 'add', value: ['open'] })],
  });

  expect(label('source').selectedOptions[0].textContent).toBe(text('kinds.multi_select'));
  unmount();
  api.fields.mockResolvedValue(clients);
  await form({ actions: [define('n', number(1)), create('client', { kind: 'variable', name: 'n' })] });
  choose(label('timezone'), 'Europe/Paris');
  expect(named(await follow('checkAction 2'))).toBe(text('source'));
});

test('a value from the row can be saved before the first schedule', async () => {
  api.getSchedule.mockRejectedValue({ code: ERROR_CODE.RECORD_NOT_FOUND });
  api.fields.mockResolvedValue(clients);
  await form({ trigger: { type: 'scheduled' }, actions: [create('client', field('title'))] });
  choose(label('timezone'), 'Europe/Paris');
  expect(button('save').disabled).toBe(false);
});

test('a property for one person takes the last choice, and only "Remove" names several', async () => {
  const pick = (id: string) => fireEvent.click(label('people').querySelector(`option[value="${id}"]`)!);

  await form({ actions: [set('reviewer', people(avery, morgan))] });
  choose(label('timezone'), 'Europe/Paris');
  expect(label('operator').options[0].disabled).toBe(true);
  // Several were chosen before the property was limited to one. Nobody is dropped without a word.
  expect(named(await follow('checkAction 1'))).toBe(text('takesOne'));
  choose(label('operator'), 'add');
  expect(chosen('people')).toEqual([avery, morgan]);
  expect(named(await follow('checkAction 1'))).toBe(text('takesOne'));
  choose(label('operator'), 'remove');
  expect(screen.queryByText(text('takesOne'))).toBeNull();
  expect(button('save').disabled).toBe(false);
  choose(label('operator'), 'replace');
  pick(avery);
  expect(chosen('people')).toEqual([morgan]);
  expect(button('save').disabled).toBe(false);
  pick(avery);
  expect(chosen('people')).toEqual([avery]);
  pick(morgan);
  expect(chosen('people')).toEqual([morgan]);
  pick(morgan);
  expect(chosen('people')).toEqual([]);
  choose(label('operator'), 'remove');
  pick(avery);
  pick(morgan);
  expect(chosen('people')).toEqual([avery, morgan]);
  expect(button('save').disabled).toBe(false);
});

test('a choice takes the place of somebody who left', async () => {
  await form({ actions: [set('reviewer', people(person))] });
  expect(screen.queryByText(person)).not.toBeNull();
  toggle('people', avery);
  expect(screen.queryByText(person)).toBeNull();
  expect(button('save').disabled).toBe(false);
});

test('a property for one linked row takes one', async () => {
  // The empty field at the end adds a row.
  for (const [id, count] of [
    ['parent', 1],
    ['subtasks', 2],
  ] as const) {
    const { container, unmount } = await form({ actions: [set(id, rows(avery))] });

    expect(container.querySelectorAll('[data-action-key] input[role=combobox]')).toHaveLength(count);
    unmount();
  }

  // A desktop app stores the limit as a 64-bit number.
  expect(takesOne(FieldType.Relation, { source_limit: BigInt(1) })).toBe(true);
  for (const id of ['parent', 'legacy']) {
    const { unmount } = await form({ actions: [set(id, rows(avery, morgan))] });

    choose(label('timezone'), 'Europe/Paris');
    expect(named(await follow('checkAction 1'))).toBe(text('takesOne'));
    unmount();
  }

  await form({ actions: [set('legacy', rows(avery))] });
  choose(label('rowId'), morgan);
  fireEvent.click(button('addRelation'));
  expect(screen.queryByText(avery)).toBeNull();
  expect(screen.queryByText(morgan)).not.toBeNull();
  expect(button('save').disabled).toBe(false);
});

const sent = (changes: Partial<RuleAction>) => ({
  ...mail('addressed_email', { to: ['ann@example.com'] }),
  ...changes,
});

// Each is one character longer than the server takes.
test.each<[string, string, (text: string) => RuleAction]>([
  ['value', 'é'.repeat(4097), (value) => set('title', { kind: 'text', value })],
  ['value', 'é'.repeat(4097), (value) => set('title', { kind: 'template', parts: [{ type: 'text', value }] })],
  ['value', 'é'.repeat(4097), (value) => create('client', { kind: 'text', value })],
  ['outboundMessage', 'é'.repeat(4097), (message) => sent({ message })],
  ['subject', 'é'.repeat(129), (subject) => sent({ subject })],
  ['subject', '漢'.repeat(85) + 'éé', (subject) => sent({ subject })],
  ['sender_name', 'é'.repeat(65), (sender_name) => sent({ sender_name })],
  ['subject', 'é'.repeat(129), (subject) => ({ type: 'email', recipient_id: avery, subject, message: 'Hello' })],
  [
    'sender_name',
    'é'.repeat(65),
    (sender_name) => ({ ...mail('member_addressed_email', { to: [address('ann@example.com')] }), sender_name }),
  ],
  [
    'outboundMessage',
    '😀'.repeat(1000) + 'é'.repeat(2001),
    (message) => ({ type: 'slack', connection_id: 'account', channel_id: 'channel', message }),
  ],
])('the form says that a text is too long for the server (%s)', async (name, long, action) => {
  const fits = Array.from(long).slice(1).join('');

  expect(issue({ actions: [action(fits)] })).toBeUndefined();
  expect(issue({ actions: [action(long)] })).toBe(0);
  if (name === 'subject') {
    const plain = (subject: string) => ({ ...mail('connected_email', { to: ['ann@example.com'] }), subject });

    expect([issue({ actions: [plain(fits)] }), issue({ actions: [plain(long)] })]).toEqual([undefined, 0]);
  }

  api.fields.mockResolvedValue(clients);
  await form({ actions: [action(long)] });
  choose(label('timezone'), 'Europe/Paris');
  // It also leads there past an optional list that is empty, such as the reply address of a mail.
  const place = await follow('checkAction 1');

  expect(place).toBe(label(name));
  expect(explained(place)).toBe('userError.TEXT_TOO_LONG');
  choose(label(name), fits);
  expect(document.querySelector('[aria-invalid=true]')).toBeNull();
  expect(button('save').disabled).toBe(false);
});

test('a very long notification says the limit of notifications', async () => {
  await form({ actions: [{ type: 'notify', notify_actor: true, message: 'x'.repeat(9000) }] });
  expect(explained(label('message'))).toBe(text('invalidButtonText'));
});

test('the texts of a template count together', () => {
  const parts = (...texts: string[]) =>
    issue({ actions: [template(...texts.map((value): TextPart => ({ type: 'text', value })))] });
  const value = (...texts: string[]) =>
    issue({
      actions: [set('title', { kind: 'template', parts: texts.map((value): TextPart => ({ type: 'text', value })) })],
    });

  expect([value('é'.repeat(4000), 'é'.repeat(96)), value('é'.repeat(4000), 'é'.repeat(97))]).toEqual([undefined, 0]);
  expect([parts('é'.repeat(400), 'é'.repeat(100)), parts('é'.repeat(400), 'é'.repeat(101))]).toEqual([undefined, 0]);
});

const scheduled: Partial<DatabaseRule> = {
  trigger: { type: 'scheduled' },
  actions: [{ type: 'notify', user_ids: [person] }],
};

function addCondition(id: string) {
  open('conditions');
  choose(label('conditionField'), id);
  fireEvent.click(button('addCondition'));
}

test('an automation whose schedule has no row says so before it uses conditions or properties', async () => {
  const missing = () => screen.queryByText(text('scheduleNeedsRow'));

  api.getSchedule.mockResolvedValue({ revision: 1 } as ScheduleState);
  await form({ ...scheduled, requires_source_row: false });
  choose(label('timezone'), 'Europe/Paris');
  expect(missing()).toBeNull();
  expect(button('save').disabled).toBe(false);
  addCondition('done');
  expect(missing()).not.toBeNull();
  expect(button('save').disabled).toBe(true);
  fireEvent.click(button('clearFilters'));
  expect(missing()).toBeNull();
  expect(button('save').disabled).toBe(false);
  choose(label('action'), 'set_property');
  expect(missing()).not.toBeNull();
  // Another trigger does not need the schedule.
  open('trigger');
  choose(label('trigger'), 'row_created');
  expect(missing()).toBeNull();
});

test.each<[string, () => Promise<ScheduleState>]>([
  ['is loading', () => new Promise(() => undefined)],
  ['was not saved yet', () => Promise.reject({ code: ERROR_CODE.RECORD_NOT_FOUND })],
  ['cannot be read', () => Promise.reject({ code: -1 })],
  ['has a row', async () => ({ revision: 1, row_id: 'row' } as ScheduleState)],
])('a schedule that %s does not stop an automation with conditions and a formula', async (_, load) => {
  api.getSchedule.mockImplementation(load);
  await form({ ...scheduled, actions: [formula('prop("points") + 1')] });
  addCondition('done');
  expect(api.getSchedule).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(text('scheduleNeedsRow'))).toBeNull();
  expect(document.querySelector('[aria-invalid=true]')).toBeNull();
  expect(button('save').disabled).toBe(false);
});

test('an automation whose schedule lost its row can still get another name', async () => {
  api.getSchedule.mockResolvedValue({ revision: 1 } as ScheduleState);
  await form({ ...scheduled, conditions: [leaf('done', 0, '')] });
  choose(label('name'), 'Renamed');
  expect(screen.queryByText(text('scheduleNeedsRow'))).toBeNull();
  expect(button('save').disabled).toBe(false);
  choose(label('timezone'), 'Europe/Paris');
  expect(screen.queryByText(text('scheduleNeedsRow'))).not.toBeNull();
});

test('a row that was typed in the trigger but not added is not dropped on save', async () => {
  const [saved, added, typed] = [1, 2, 3].map((n) => '53468847-d2e3-42f7-8581-8e66fa66fe0' + n);
  const contains = (...rows: string[]): RuleTrigger => ({
    type: 'row_events',
    triggers: [
      {
        type: 'property_edited',
        field_id: 'subtasks',
        ty: FieldType.Relation,
        condition: 2,
        content: JSON.stringify(rows),
      },
    ],
  });

  await form({ trigger: contains(saved) });
  open('trigger');
  choose(label('name'), 'Renamed');
  expect(button('save').disabled).toBe(false);
  choose(label('rowId'), added);
  // Closing the section does not discard it.
  open('trigger');
  const section = screen.getByRole('button', { name: new RegExp(`^${text('trigger')}`) }).closest('section');

  expect(section?.contains(await follow('checkTrigger'))).toBe(true);
  expect(section?.className).toContain('border-border-error-thick');
  fireEvent.click(button('addRelation'));
  expect(button('save').disabled).toBe(false);
  choose(label('rowId'), typed);
  expect(button('save').disabled).toBe(true);
  choose(label('rowId'), '');
  fireEvent.click(button('save'));
  await settle();
  expect(api.patch.mock.calls[0][4]).toEqual({ name: 'Renamed', trigger: contains(saved, added) });
});

test('the dialog asks before it drops a row that was typed in the trigger but not added', async () => {
  const close = jest.fn();
  const leave = () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  const event = { type: 'property_edited', field_id: 'subtasks', ty: FieldType.Relation, condition: 2, content: '[]' };

  await form({ trigger: { type: 'row_events', triggers: [event] } }, ({ children }) => (
    <Dialog open onOpenChange={close}>
      <AutomationDialogContent aria-describedby={undefined}>
        <DialogTitle>Automations</DialogTitle>
        {children}
      </AutomationDialogContent>
    </Dialog>
  ));
  open('trigger');
  choose(label('rowId'), 'unfinished');
  leave();
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('alertdialog')).getByText('button.cancel'));
  choose(label('rowId'), '');
  leave();
  expect(close).toHaveBeenCalledWith(false);
});

test('the form says when a Button opens the new row of another action', async () => {
  const [client, project] = [create('client'), create('projects')];
  const trigger = { type: 'button', field_id: 'send' };
  const moved = () => screen.queryByText(text('createdRowMoved') + ' 1');
  const press = (key: string, place: number) => fireEvent.click(screen.getAllByText(text(key))[place]);

  await form({ trigger, actions: [client, project] });
  fireEvent.click(button('addAction'));
  press('up', 1);
  expect(moved()).toBeNull();
  // The new action creates no row, which the form says already.
  press('up', 0);
  expect(screen.queryByText(text('missingCreateStep'))).not.toBeNull();
  expect(moved()).toBeNull();
  press('remove', 0);
  press('down', 0);
  expect(moved()).not.toBeNull();
  expect(button('save').disabled).toBe(false);
  press('up', 0);
  expect(moved()).toBeNull();
  // The next action takes its place.
  press('remove', 0);
  expect(moved()).not.toBeNull();

  api.patch.mockRejectedValue({ code: 1008, message: 'Invalid request:automation_revision_conflict:rule:6' });
  api.get.mockResolvedValue({ ...rule, trigger, actions: [project, client], revision: 6 });
  fireEvent.click(button('save'));
  await settle();
  fireEvent.click(button('reload'));
  await settle();
  choose(label('timezone'), 'Europe/Paris');
  expect(button('save').disabled).toBe(false);
  expect(moved()).toBeNull();
});

test('a new action where a Button opens nothing yet has not taken the place of another', async () => {
  await form({ trigger: { type: 'button', field_id: 'send' }, actions: [variable(number(1)), create('client')] });
  choose(label('timezone'), 'Europe/Paris');
  expect(screen.queryByText(text('missingCreateStep'))).not.toBeNull();
  fireEvent.click(screen.getAllByText(text('down'))[0]);
  expect(screen.queryByText(text('missingCreateStep'))).toBeNull();
  expect(screen.queryByText(text('createdRowMoved') + ' 1')).toBeNull();
  expect(button('save').disabled).toBe(false);
});
