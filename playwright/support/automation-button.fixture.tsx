import { createInstance } from 'i18next';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { BrowserRouter } from 'react-router-dom';
import * as Y from 'yjs';

import en from '@/@types/translations/en.json';
import type { DatabaseContextState } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import { initAPIService } from '@/application/services/js-services/http/core';
import { Role, type User, type YDoc, YjsEditorKey } from '@/application/types';
import { AuthInternalContext } from '@/components/app/contexts/AuthInternalContext';
import AutomationButton from '@/components/database/automation/AutomationButton';
import { RuleManager } from '@/components/database/automation/AutomationEditor';
import { FailureRuleDialog } from '@/components/database/automation/FailureRuleDialog';
import { ruleCapabilities } from '@/components/database/automation/model';
import { Cell } from '@/components/database/components/cell/Cell';
import { CenterPeekHeader } from '@/components/database/components/database-row/RowPeekHeader';
import PropertyMenu from '@/components/database/components/property/PropertyMenu';
import { DatabaseContextProvider } from '@/components/database/DatabaseContext';
import { AFConfigContext } from '@/components/main/app.hooks';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { updateServerInfo } from '@/utils/server-info';
import '@/styles/app.scss';
import '@/styles/global.css';

const language = createInstance();

await language.use(initReactI18next).init({ lng: 'en', resources: { en: { translation: en } } });
initAPIService({ baseURL: location.origin, gotrueURL: location.origin, wsURL: '' });
const property = new URLSearchParams(location.search).has('property');
const toolbar = new URLSearchParams(location.search).has('toolbar');
const workflow = new URLSearchParams(location.search).has('workflow');
const recover = new URLSearchParams(location.search).has('recover');
const info = {
  enable_page_history: false,
  self_hosted: true,
  enable_database_automations: true,
  database_automation_trigger_features: toolbar ? ['property_edited_v1'] : [],
  database_automation_triggers: [
    'row_created',
    'manual',
    'button',
    ...(workflow ? ['scheduled'] : []),
    ...(toolbar ? ['row_events', 'status_set_to', 'row_updated', 'row_deleted'] : []),
  ],
  database_automation_actions: [
    'notify',
    ...(workflow ? ['create_row', 'edit_row', 'define_variable'] : []),
    ...(toolbar ? ['set_property', 'define_variable', 'slack', 'webhook'] : []),
  ],
  database_automation_value_features: workflow
    ? ['formula_expression_v1', 'rich_action_text_v1', 'formula_related_inputs_v1']
    : [],
  database_automation_scope_features: [
    'row_scoped_v1',
    ...(new URLSearchParams(location.search).has('interactions') ? ['button_interactions_v1'] : []),
  ],
};

updateServerInfo(getCloudBaseURL(), { status: 'available', info });
const rowSetup = new URLSearchParams(location.search).has('row-setup');
const doc = new Y.Doc() as YDoc;
const options = new Y.Map([['20', new Y.Map([['label', 'Request review']])]]);
const field = new Y.Map<unknown>([
  ['id', 'review'],
  ['name', 'Review'],
  ['ty', FieldType.Button],
  ['type_option', options],
]);
const fields = new Y.Map(rowSetup ? [] : [['review', field]]);
const definitions = [
  { id: 'title', name: 'Task name', type: FieldType.RichText },
  { id: 'points', name: 'Points', type: FieldType.Number },
  { id: 'phone', name: 'Phone', type: FieldType.RichText },
  { id: 'state', name: 'State', type: FieldType.RichText },
  { id: 'owner', name: 'Assignee', type: FieldType.Person },
  { id: 'links', name: 'Subtasks', type: FieldType.Relation },
  { id: 'status', name: 'Status', type: FieldType.SingleSelect },
];
const workspace = {
  id: 'team',
  name: 'Team',
  icon: '',
  databaseStorageId: 'catalog',
  memberCount: 2,
  createdAt: '2026-01-01',
  role: Role.Owner,
};

if (toolbar) {
  const content = JSON.stringify({ options: [{ id: 'ready', name: 'Ready for review', color: 'Green' }] });

  for (const { id, name, type } of definitions) {
    fields.set(
      id,
      new Y.Map<unknown>([
        ['id', id],
        ['name', name],
        ['ty', type],
        ['type_option', new Y.Map([[String(type), new Y.Map([['content', content]])]])],
      ])
    );
  }
}

// A formula names this property. The form stops a save that names a deleted one.
if (workflow) {
  fields.set(
    'projects',
    new Y.Map<unknown>([
      ['id', 'projects'],
      ['name', 'Projects'],
      ['ty', FieldType.Relation],
    ])
  );
}

const view = new Y.Map<unknown>([
  ['id', 'grid'],
  ['row_orders', new Y.Array()],
  ['field_orders', Y.Array.from(toolbar ? definitions.map(({ id }) => ({ id })) : rowSetup ? [] : [{ id: 'review' }])],
  ['field_settings', new Y.Map()],
]);

doc.getMap(YjsEditorKey.data_section).set(
  YjsEditorKey.database,
  new Y.Map<unknown>([
    ['id', recover ? 'bcbbf78c-9f95-45a8-b79d-1573a789da37' : 'tasks'],
    ['fields', fields],
    ['views', new Y.Map([['grid', view]])],
  ])
);
const context: DatabaseContextState = {
  databaseDoc: doc,
  activeViewId: 'grid',
  databasePageId: 'grid',
  workspaceId: 'team',
  rowMap: {},
  readOnly: rowSetup,
  canWrite: true,
};

function ButtonProperty() {
  const [open, setOpen] = useState(false);

  return (
    <PropertyMenu open={open} onOpenChange={setOpen} fieldId='review'>
      <button>Review property</button>
    </PropertyMenu>
  );
}

createRoot(document.getElementById('root')!).render(
  <I18nextProvider i18n={language}>
    <AFConfigContext.Provider
      value={{
        isAuthenticated: true,
        currentUser: { uuid: 'clicker', attributionUid: '52' } as User,
        openLoginModal: () => undefined,
        updateCurrentUser: async () => undefined,
      }}
    >
      <DatabaseContextProvider value={context}>
        {property ? (
          <ButtonProperty />
        ) : toolbar ? (
          <AuthInternalContext.Provider
            value={{
              currentWorkspaceId: 'team',
              isAuthenticated: true,
              userWorkspaceInfo: { userId: 'clicker', workspaces: [workspace], selectedWorkspace: workspace },
              onChangeWorkspace: async () => undefined,
            }}
          >
            <AutomationButton />
          </AuthInternalContext.Provider>
        ) : recover ? (
          <BrowserRouter>
            <FailureRuleDialog />
          </BrowserRouter>
        ) : workflow ? (
          <RuleManager workspace='team' database='tasks' caps={ruleCapabilities(info)} viewerUid='52' />
        ) : rowSetup ? (
          <CenterPeekHeader rowId='second' onClose={() => undefined} />
        ) : (
          ['first', 'second'].map((rowId) => <Cell key={rowId} rowId={rowId} fieldId='review' wrap={false} />)
        )}
      </DatabaseContextProvider>
    </AFConfigContext.Provider>
  </I18nextProvider>
);
