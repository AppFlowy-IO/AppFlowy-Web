/** The form of an automation with a real document of its database, and with the filter editors of its views. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { DatabaseContext, type DatabaseContextState, FieldType } from '@/application/database-yjs';
import { databaseDoc } from '@/application/database-yjs/__tests__/database-documents';
import type { ServerInfo } from '@/application/services/js-services/http/auth-api';
import { type DatabaseRule, ruleApi } from '@/application/services/js-services/http/automation-api';
import { AFConfigContext } from '@/components/main/app.hooks';

import { RuleForm } from '../AutomationEditor';
import { actionTypes, ruleCapabilities, triggerTypes } from '../model';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
jest.mock('@/application/services/js-services/http/automation-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/automation-api'),
  ruleApi: { patch: jest.fn() },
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

/** Presses Save, and returns what the server is asked to change. */
async function save() {
  expect(button('save').disabled).toBe(false);
  fireEvent.click(button('save'));
  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  return api.patch.mock.calls[0][4];
}

beforeEach(() => {
  jest.clearAllMocks();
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
