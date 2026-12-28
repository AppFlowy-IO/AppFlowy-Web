/** The form of an automation with a real document of its database, and with the filter editors of its views. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { DatabaseContext, type DatabaseContextState, FieldType } from '@/application/database-yjs';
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

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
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
  id: 'condition',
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

function form(base: Partial<DatabaseRule> = {}, context: Partial<DatabaseContextState> = {}) {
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
          caps={caps}
          copyFilters={() => []}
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

test('a decimal comma is read in "Property edited" and in the conditions of matching rows', async () => {
  form({
    trigger: trigger({ type: 'property_edited', field_id: 'price', ty: FieldType.Number, condition: 0, content: '' }),
    actions: [editRows(condition('price', FieldType.Number, 0, ''))],
  });
  open('trigger');
  await screen.findByLabelText('Price');
  const values = screen.getAllByLabelText<HTMLInputElement>('databaseAutomation.value');

  for (const [i, typed] of ['2,5', '10,75'].entries()) {
    choose(values[i], typed);
    // The typed text stays until the field loses the focus.
    expect(values[i].value).toBe(typed);
  }

  const changes = await save();

  expect(changes.trigger?.triggers?.[0].content).toBe('2.5');
  expect(changes.actions).toEqual([editRows(condition('price', FieldType.Number, 0, '10.75'))]);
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
