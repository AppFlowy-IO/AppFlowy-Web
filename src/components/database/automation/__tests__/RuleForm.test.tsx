/** The form of an automation with a real document of its database, and with the filter editors of its views. */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import dayjs from 'dayjs';
import { debounce } from 'lodash-es';

import { DatabaseContext, type DatabaseContextState, DateFilterCondition, FieldType } from '@/application/database-yjs';
import { databaseDoc, databaseWithViews } from '@/application/database-yjs/__tests__/database-documents';
import type { ServerInfo } from '@/application/services/js-services/http/auth-api';
import {
  type DatabaseRule,
  type RuleAction,
  ruleApi,
  type RuleTrigger,
} from '@/application/services/js-services/http/automation-api';
import type { View } from '@/application/types';
import { AFConfigContext } from '@/components/main/app.hooks';

import { RuleForm } from '../AutomationEditor';
import { actionTypes, ruleCapabilities, triggerTypes } from '../model';
import { moveDays } from '../rule-zone';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    // The values that these tests look for stand behind the key.
    t: (key: string, { zone, value, max }: Record<string, unknown> = {}) =>
      [key, zone, value, max].filter((part) => part !== undefined).join(' '),
    i18n: { language: 'en' },
  }),
}));
jest.mock('@/application/services/js-services/http/automation-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/automation-api'),
  ruleApi: { patch: jest.fn(), databases: jest.fn(), fields: jest.fn() },
}));
jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => {
  const people = { users: [], fetchUsers: async () => undefined };

  return { useMentionableUsers: () => people };
});

const api = ruleApi as jest.Mocked<typeof ruleApi>;
const caps = ruleCapabilities({
  enable_database_automations: true,
  database_automation_triggers: triggerTypes,
  database_automation_actions: actionTypes,
  database_automation_trigger_features: ['property_edited_v1'],
} as ServerInfo);
const options = {
  options: [
    { id: 'open', name: 'Open', color: 0 },
    { id: 'done', name: 'Done', color: 1 },
  ],
};
const properties = {
  notes: { id: 'notes', name: 'Notes', ty: FieldType.RichText },
  status: {
    id: 'status',
    name: 'Status',
    ty: FieldType.SingleSelect,
    type_option: { [FieldType.SingleSelect]: { content: JSON.stringify(options) } },
  },
  price: { id: 'price', name: 'Price', ty: FieldType.Number },
  due: { id: 'due', name: 'Due', ty: FieldType.DateTime },
};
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
const condition = (field_id: string, ty: FieldType, condition: number, content: string) => ({
  id: field_id,
  filter_type: 2,
  field_id,
  ty,
  condition,
  content,
});
const editRows = (...conditions: unknown[]): RuleAction => ({
  type: 'edit_row',
  database_id: 'd',
  row: { type: 'matching', conditions },
  properties: [{ field_id: 'notes', value: { kind: 'text', value: 'Checked' } }],
});

function form(
  base: Partial<DatabaseRule> = {},
  context: Partial<DatabaseContextState> = {},
  copyFilters: () => unknown[] = () => [],
  capabilities = caps
) {
  return render(
    <AFConfigContext.Provider value={{ isAuthenticated: true, openLoginModal: jest.fn() } as never}>
      <DatabaseContext.Provider
        value={
          {
            readOnly: false,
            databaseDoc: databaseDoc({ fields: properties }),
            databasePageId: 'view',
            activeViewId: 'view',
            workspaceId: 'w',
            ...context,
          } as DatabaseContextState
        }
      >
        <RuleForm
          workspace='w'
          database='d'
          id='rule'
          base={{ ...rule, ...base }}
          fields={Object.values(properties).map(({ id, name, ty }) => ({ id, name, type: ty }))}
          caps={capabilities}
          copyFilters={copyFilters}
          back={jest.fn()}
          saved={jest.fn()}
        />
      </DatabaseContext.Provider>
    </AFConfigContext.Provider>
  );
}

const label = (key: string) => screen.getByLabelText<HTMLInputElement & HTMLSelectElement>(`databaseAutomation.${key}`);
const button = (key: string) => screen.getByRole<HTMLButtonElement>('button', { name: `databaseAutomation.${key}` });
const open = (section: string) =>
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^databaseAutomation\\.${section}`) }));
const choose = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const typeChanged = () => screen.queryByText('databaseAutomation.propertyTypeChanged');

/** Presses Save, and returns what the server is asked to change. */
async function save() {
  expect(button('save').disabled).toBe(false);
  fireEvent.click(button('save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  return api.patch.mock.calls[0][4];
}

/** Follows the link that says why Save is off, which must lead to the field. */
async function follow(link: string, field: () => Element | null) {
  expect(button('save').disabled).toBe(true);
  button(link).focus();
  fireEvent.click(button(link));
  await waitFor(() => expect(document.activeElement).toBe(field()));
}

beforeEach(() => {
  jest.clearAllMocks();
  api.databases.mockResolvedValue({
    databases: [{ database_id: 'd', views: [{ view_id: 'view', name: 'Tasks', layout: 1 }] }],
    has_more: false,
  });
  // The server lists every property of the database.
  api.fields.mockResolvedValue(
    Object.values(properties).map(({ id, name, ty }) => ({
      id,
      name,
      field_type_id: ty,
      ...(id === 'status' && { type_option: { content: options } }),
    }))
  );
});

test('the value of a condition can be chosen where the database itself is read-only', async () => {
  form({}, { readOnly: true });
  open('conditions');
  choose(label('conditionField'), 'status');
  fireEvent.click(button('addCondition'));
  fireEvent.click(screen.getByTestId('database-filter-condition'));
  fireEvent.click(await screen.findByText('Done'));
  expect((await save()).conditions).toEqual([
    expect.objectContaining({ field_id: 'status', ty: FieldType.SingleSelect, content: 'done' }),
  ]);
});

test('a condition made for an earlier type of its property says so, stops the save and is set again', async () => {
  const outdated = condition('status', FieldType.RichText, 0, 'Done');

  form({ enabled: false, disabled_reason: 'definition_invalid', conditions: [outdated] });
  // Somebody who changes nothing, or only the name, is asked nothing.
  choose(label('name'), 'Renamed');
  expect(button('save').disabled).toBe(false);
  fireEvent.click(label('enabled'));
  // The focus is on the text or on the condition around it.
  await follow('checkTrigger', () => typeChanged()?.closest(':focus') ?? null);
  fireEvent.click(screen.getByTestId('database-filter-condition'));
  fireEvent.click(await screen.findByText('Done'));
  expect(typeChanged()).toBeNull();
  expect(await save()).toEqual({
    name: 'Renamed',
    enabled: true,
    conditions: [{ ...outdated, ty: FieldType.SingleSelect, condition: 0, content: 'done' }],
  });
});

test.each([
  ['the operator that was chosen', 'filter-condition-trigger', 'filter-condition-6', [6]],
  ['the filter that was deleted', 'filter-more-options-button', 'delete-filter-button', []],
])('a text that was just typed in a condition does not undo %s', async (_what, menu, choice, operators) => {
  const other = condition('price', FieldType.Number, 0, '4');

  // As in the app, the text waits for half a second.
  jest.mocked(debounce).mockImplementationOnce(jest.requireActual('lodash').debounce);
  form({ conditions: [condition('notes', FieldType.RichText, 2, 'old'), other] });
  open('conditions');
  fireEvent.click(screen.getAllByTestId('database-filter-condition')[0]);
  choose(screen.getByTestId('text-filter-input'), 'new');
  fireEvent.keyDown(screen.getByTestId(menu), { key: 'ArrowDown' });
  fireEvent.click(await screen.findByTestId(choice));
  await waitFor(() => expect(screen.queryByTestId('text-filter-input')).toBeNull());
  const { conditions } = await save();

  expect(conditions).toHaveLength(operators.length + 1);
  expect(conditions?.slice(0, -1)).toEqual(operators.map((condition) => expect.objectContaining({ condition })));
  expect(conditions?.at(-1)).toEqual(other);
});

test('a condition of matching rows that was made for an earlier type is set again', async () => {
  const outdated = condition('status', FieldType.RichText, 0, 'Done');

  form({ enabled: false, actions: [editRows(outdated)] });
  const operator = await screen.findByLabelText<HTMLSelectElement>('Status');

  expect(operator.value).toBe('');
  fireEvent.click(label('enabled'));
  await follow('checkAction', typeChanged);
  choose(operator, '4');
  expect(typeChanged()).toBeNull();
  expect(await save()).toEqual({
    enabled: true,
    actions: [editRows({ ...outdated, ty: FieldType.SingleSelect, condition: 4, content: '' })],
  });
});

const trigger = (...triggers: RuleTrigger[]): RuleTrigger => ({ type: 'row_events', match: 'any', triggers });

test('a property whose type has changed counts as not chosen in "Property edited"', async () => {
  const edited = { type: 'property_edited', field_id: 'status', ty: FieldType.RichText, condition: 0, content: 'Done' };

  form({ trigger: trigger(edited) });
  open('trigger');
  expect(label('property').value).toBe('');
  expect(typeChanged()).not.toBeNull();
  expect(screen.queryByLabelText('databaseAutomation.operator')).toBeNull();
  expect(screen.queryByLabelText('databaseAutomation.value')).toBeNull();
  choose(label('property'), 'status');
  expect(label('property').value).toBe('status');
  expect(typeChanged()).toBeNull();
  choose(label('operator'), '4');
  expect(await save()).toEqual({
    trigger: trigger({ ...edited, ty: FieldType.SingleSelect, condition: 4, content: '' }),
  });
});

test('a property that was deleted keeps its saved comparison in "Property edited"', () => {
  form({
    trigger: trigger({ type: 'property_edited', field_id: 'gone', ty: FieldType.RichText, condition: 0, content: 'x' }),
  });
  open('trigger');
  expect(label('operator').value).toBe('0');
  expect(label('value').value).toBe('x');
});

test.each([
  ['2,5', '2.5', '10,75', '10.75'],
  // A percentage is stored as a fraction.
  ['50%', '0.5', '12.5 %', '0.125'],
])('"Property edited" reads %s as %s, and the conditions of matching rows read %s as %s', async (...values) => {
  const [edited, storedEdited, matching, storedMatching] = values;

  form({
    trigger: trigger({ type: 'property_edited', field_id: 'price', ty: FieldType.Number, condition: 0, content: '' }),
    actions: [editRows(condition('price', FieldType.Number, 0, ''))],
  });
  open('trigger');
  await screen.findByLabelText('Price');
  const inputs = screen.getAllByLabelText<HTMLInputElement>('databaseAutomation.value');

  for (const [i, typed] of [edited, matching].entries()) {
    choose(inputs[i], typed);
    // The typed text stays until the field loses the focus.
    expect(inputs[i].value).toBe(typed);
  }

  const changes = await save();

  expect(changes.trigger?.triggers?.[0].content).toBe(storedEdited);
  expect(changes.actions).toEqual([editRows(condition('price', FieldType.Number, 0, storedMatching))]);
});

describe('the views of a trigger', () => {
  const views = {
    grid: { name: 'Grid', created_at: '1' },
    board: { name: 'Board', created_at: '2' },
    unnamed: { name: '', created_at: '3' },
    widget: { name: 'Widget', created_at: '4', dashboard_owner: 'dashboard' },
  };
  const page = (view_id: string, name: string, rest: Partial<View> = {}) =>
    ({ view_id, name, children: [], ...rest } as unknown as View);
  const pages: Record<string, View> = {
    grid: page('grid', 'All tasks', { parent_view_id: 'page' }),
    page: page('page', 'Tasks', {
      extra: { is_space: false, is_database_container: true },
      children: [page('grid', 'All tasks')],
    }),
  };
  const list = () => Array.from(label('view').options).map((o) => [o.value, o.text]);

  test('are called as in the sidebar, or else as in the database', async () => {
    const context = {
      databaseDoc: databaseWithViews(views),
      databasePageId: 'grid',
      loadViewMeta: async (id: string) => pages[id],
    };
    const ui = form({ trigger: trigger({ type: 'row_created' }) }, context);

    open('trigger');
    await waitFor(() =>
      expect(list()).toEqual([
        ['', 'databaseAutomation.entireDatabase'],
        ['grid', 'All tasks'],
        ['board', 'Board'],
        ['unnamed', 'untitled'],
      ])
    );
    ui.unmount();
    form({ trigger: trigger({ type: 'row_created' }) }, { ...context, loadViewMeta: () => Promise.reject(new Error()) });
    open('trigger');
    await act(async () => undefined);
    expect(list()[1]).toEqual(['grid', 'Grid']);
  });

  test('are the tabs of the database where it is opened from a widget, and the saved view stays chosen', async () => {
    form(
      { trigger: { ...trigger({ type: 'row_created' }), view_id: 'widget' } },
      { databaseDoc: databaseWithViews(views), databasePageId: 'widget' }
    );
    open('trigger');
    expect(label('view').value).toBe('widget');
    expect(list()).toEqual([
      ['', 'databaseAutomation.entireDatabase'],
      ['widget', 'databaseAutomation.savedChoice'],
      ['grid', 'Grid'],
      ['board', 'Board'],
      ['unnamed', 'untitled'],
    ]);
    choose(label('view'), 'board');
    expect(await save()).toEqual({ trigger: { ...trigger({ type: 'row_created' }), view_id: 'board' } });
  });
});

describe('the days in conditions are days in the time zone of the automation', () => {
  // The first two are on both sides of every computer. The third one has no midnight on 6 September 2026.
  const zones = ['Etc/GMT+12', 'Pacific/Kiritimati', 'America/Santiago'];
  const chip = () => screen.getByTestId('database-filter-condition');
  const due = (content: Record<string, unknown>, operator = DateFilterCondition.DateStartsOn) =>
    condition('due', FieldType.DateTime, operator, JSON.stringify(content));
  const at = (time: string, zone: string) => fromZonedTime(time, zone).getTime() / 1000;
  const days = (saved: unknown, zone: string) =>
    Object.values<number>(JSON.parse((saved as { content: string }).content)).map((seconds) =>
      formatInTimeZone(seconds * 1000, zone, 'MM/dd/yyyy')
    );

  test.each(zones)('when a saved day is shown and another one is chosen, in %s', async (timezone) => {
    const saved = { start: at('2026-12-28T00:00:00', timezone), end: at('2026-12-31T23:59:59', timezone) };

    form({ timezone, conditions: [due(saved, DateFilterCondition.DateStartsBetween)] });
    open('conditions');
    expect(chip().textContent).toContain('12/28/2026 - 12/31/2026');
    fireEvent.click(chip());
    fireEvent.click(screen.getByTestId('date-filter-date-picker'));
    choose(screen.getAllByTestId('datetime-date-input')[0], '09/06/2026');
    expect(chip().textContent).toContain('09/06/2026 - 12/31/2026');
    expect(days((await save()).conditions?.[0], timezone)).toEqual(['09/06/2026', '12/31/2026']);
  });

  test.each(zones)('when a new condition starts with today, in %s', async (timezone) => {
    jest.useFakeTimers({ now: Date.parse('2026-12-28T12:00:00Z') });
    const today = dayjs().format('MM/DD/YYYY');

    form({ timezone });
    open('conditions');
    choose(label('conditionField'), 'due');
    fireEvent.click(button('addCondition'));
    jest.useRealTimers();
    expect(chip().textContent).toContain(today);
    expect(days((await save()).conditions?.[0], timezone)).toEqual([today]);
  });

  test.each(zones)('when the filters of a view are copied, in %s', async (timezone) => {
    // The days of a view belong to the zone of the browser.
    const day = due({ timestamp: dayjs('2026-09-06').unix() });
    const notes = condition('notes', FieldType.RichText, 0, '{"timestamp":1}');
    const group = { id: 'group', filter_type: 1, children: [day, notes] };

    form({ timezone }, {}, () => [group, notes]);
    open('conditions');
    fireEvent.click(button('useFilters'));
    const [copied, text] = (await save()).conditions as [typeof group, typeof notes];

    expect(days(copied.children[0], timezone)).toEqual(['09/06/2026']);
    expect(copied).toEqual({ ...group, children: [expect.objectContaining({ field_id: 'due' }), notes] });
    expect(text).toEqual(notes);
  });

  test.each([
    // Names that are not complete, and other zones on the way to the last one.
    ['Pacific/Kiritimati', '00:00', ['Etc/', 'Etc/GMT', 'Etc/GMT+', 'Etc/GMT+1', 'Etc/GMT+12']],
    ['Etc/GMT+12', '23:59', ['Pacific/', 'Pacific/Kiritimati']],
  ])('when the automation gets another time zone than %s', async (timezone, time, names) => {
    form({ timezone, conditions: [due({ timestamp: at(`2026-12-28T${time}`, timezone) })] });
    open('trigger');
    open('conditions');
    for (const name of names) {
      choose(label('timezone'), name);
      expect(chip().textContent).toContain('12/28/2026');
    }

    const changes = await save();

    expect(Object.keys(changes)).toEqual(['timezone', 'conditions']);
    expect(days(changes.conditions?.[0], names[names.length - 1])).toEqual(['12/28/2026']);
  });

  test('when the zone changes for an automation without days, only the zone is saved', async () => {
    form({
      conditions: [condition('notes', FieldType.RichText, 0, 'x'), due({ relative_date: 'Today' })],
      actions: [editRows(condition('notes', FieldType.RichText, 0, 'x'))],
    });
    open('trigger');
    choose(label('timezone'), 'Etc/GMT+12');
    expect(await save()).toEqual({ timezone: 'Etc/GMT+12' });
  });

  test('when the zone changes, also in the conditions of matching rows', () => {
    const edit = editRows({
      id: 'group',
      filter_type: 0,
      children: [due({ timestamp: at('2026-12-28T00:00', 'UTC') })],
    });
    const [notify] = rule.actions;
    const { actions } = moveDays({ ...rule, actions: [edit, notify] }, 'UTC', 'Etc/GMT+12');
    const [group] = actions[0].row?.type === 'matching' ? (actions[0].row.conditions as { children: unknown[] }[]) : [];

    expect(days(group.children[0], 'Etc/GMT+12')).toEqual(['12/28/2026']);
    expect(actions[1]).toBe(notify);
  });
});

describe('a fixed date and time', () => {
  const setDue = (value: string): RuleAction => ({
    type: 'set_property',
    field_id: 'due',
    value: { kind: 'date_time', value },
  });
  const field = (zone: string) => label(`dateTime ${zone}`);

  test.each([
    ['Etc/GMT+12', '2026-12-28T08:00:00Z', '2026-12-27T20:00'],
    ['Pacific/Kiritimati', '2026-12-28T09:00:00+01:00', '2026-12-28T22:00'],
    ['Asia/Kathmandu', '2026-12-28T03:00:30.5-05:00', '2026-12-28T13:45:30'],
  ])('is shown in the time zone of the automation and stays as it was saved, in %s', async (timezone, saved, shown) => {
    form({ timezone, actions: [setDue(saved)] });
    expect(field(timezone).value).toContain(shown);
    open('trigger');
    choose(label('timezone'), 'UTC');
    expect(field('UTC').value).toContain('2026-12-28T08:00');
    expect(await save()).toEqual({ timezone: 'UTC' });
  });

  test.each([
    ['Etc/GMT+12', '2026-12-28T21:00:00Z'],
    ['Pacific/Kiritimati', '2026-12-27T19:00:00Z'],
    ['America/Santiago', '2026-12-28T12:00:00Z'],
  ])('is chosen in the time zone of the automation, in %s', async (timezone, saved) => {
    form({ timezone, actions: [{ ...setDue(''), value: { kind: 'event_time' } }] });
    choose(label('source'), 'date_time');
    await follow('checkAction', () => field(timezone));
    for (const typed of ['0002-12-28T09:00', '0202-12-28T09:00', '2026-12-28T09:00']) {
      choose(field(timezone), typed);
      expect(field(timezone).value).toBe(typed);
    }

    expect(await save()).toEqual({ actions: [setDue(saved)] });
  });

  test('that cannot be read stays visible until another one is chosen', async () => {
    const saved = '+12026-12-28T08:00:00Z';
    const unreadable = () => screen.queryByText(`databaseAutomation.unreadableDate ${saved}`);

    form({ enabled: false, actions: [setDue(saved)] });
    expect(field('UTC').value).toBe('');
    expect(unreadable()).not.toBeNull();
    // The browser does not ask for a date when only the name changes.
    choose(label('name'), 'Renamed');
    expect(button('save').disabled).toBe(false);
    expect(button('save').form?.checkValidity()).toBe(true);
    fireEvent.click(label('enabled'));
    await follow('checkAction', () => field('UTC'));
    choose(field('UTC'), '2026-12-28T09:00');
    expect(unreadable()).toBeNull();
    // An emptied field is not taken for a date.
    choose(field('UTC'), '');
    expect(button('save').disabled).toBe(true);
    choose(field('UTC'), '2026-12-28T09:30:15');
    expect(await save()).toEqual({ name: 'Renamed', enabled: true, actions: [setDue('2026-12-28T09:30:15Z')] });
  });
});

test('the name of a variable is marked and says why the server would refuse it', async () => {
  const variable = (name: string): RuleAction => ({ type: 'define_variable', name, value: { kind: 'text', value: '' } });
  const names = () => screen.getAllByLabelText<HTMLInputElement>('databaseAutomation.variableName');
  const refused = (reason: string) => screen.queryByText(`databaseAutomation.${reason}VariableName`);

  form({ actions: [variable('owner'), variable('due_date')] });
  await act(async () => undefined);
  for (const typed of ['due date', 'a'.repeat(65), 'größe']) {
    choose(names()[0], typed);
    expect(refused('invalid')).not.toBeNull();
    await follow('checkAction', () => names()[0]);
  }

  choose(names()[0], '');
  expect(refused('invalid')).toBeNull();
  await follow('checkAction', () => names()[0]);
  choose(names()[0], 'due_date');
  expect(refused('repeated')?.id).toBe(names()[1].getAttribute('aria-describedby'));
  await follow('checkAction', () => names()[1]);
  choose(names()[1], 'Due_Date_2');
  expect(refused('repeated')).toBeNull();
  expect(await save()).toEqual({ actions: [variable('due_date'), variable('Due_Date_2')] });
});

describe('a message that the server would refuse is marked and says why', () => {
  const refused = () => screen.queryByText('databaseAutomation.invalidButtonText 500');
  const texts = {
    accepted: ['\n' + '😀'.repeat(500) + ' ', 'One\n\tTwo'],
    refused: ['a'.repeat(501), 'One\u0007Two', 'One\u202eTwo'],
  };

  async function check(field: () => HTMLElement) {
    for (const text of texts.accepted) {
      choose(field(), text);
      expect(refused()).toBeNull();
      expect(button('save').disabled).toBe(false);
    }

    for (const text of texts.refused) {
      choose(field(), text);
      expect(refused()).not.toBeNull();
      expect(button('save').disabled).toBe(true);
    }

    await follow('checkAction', field);
  }

  test('as a plain text', async () => {
    form();
    await check(() => label('message'));
  });

  test('where the server knows no templates', async () => {
    form({}, {}, undefined, { ...caps, actions: ['notify'] });
    await check(() => label('message'));
  });

  test('as a template', async () => {
    form();
    fireEvent.click(button('template'));
    // Nothing but empty text says nothing.
    expect(button('save').disabled).toBe(true);
    await check(() => label('value'));
  });
});

test('a template becomes a plain text only after a question, and can be restored', async () => {
  const parts = [
    { type: 'text', value: 'Due: ' },
    { type: 'field', field_id: 'due' },
  ];
  const question = () => screen.queryByText('databaseAutomation.plainTextWarning');

  form({ actions: [{ type: 'notify', notify_actor: true, message_template: { parts } as never }] });
  choose(label('name'), 'Renamed');
  fireEvent.click(button('literal'));
  await follow('pendingAction', () => question()!.parentElement);
  fireEvent.click(within(question()!.parentElement!).getByText('databaseAutomation.cancel'));
  expect(question()).toBeNull();
  expect(button('save').disabled).toBe(false);
  fireEvent.click(button('literal'));
  fireEvent.click(button('plainTextConfirm'));
  expect(question()).toBeNull();
  expect(label('message').value).toBe('Due: ');
  fireEvent.click(button('undoConversion'));
  // Nothing of the action has changed, so only the name is sent.
  expect(await save()).toEqual({ name: 'Renamed' });
});
