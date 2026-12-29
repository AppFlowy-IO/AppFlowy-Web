import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

import { expect, type APIRequestContext, type Page } from '@playwright/test';
import * as Y from 'yjs';

import { FieldType } from '../../src/application/database-yjs/database.type';
import { ViewLayout, type YDatabase, YjsDatabaseKey } from '../../src/application/types';

import { signInAndWaitForApp } from './auth-flow-helpers';
import { createFixtureFields, syncFixtureDatabase, type FixtureField } from './dashboard-fixture-api';
import { apiGet, apiHeaders, apiPatch, apiPost, browserAccessToken } from './dashboard-shared-helpers';
import { signInFixtureAccount } from './dashboard-test-helpers';
import { createFixtureGrid } from './page-context-fixture';
import { DatabaseGridSelectors } from './selectors';
import { grantTestWorkspaceProSubscription } from './subscription-test-helpers';
import { generateRandomEmail, TestConfig } from './test-config';

import type {
  ButtonBinding,
  DatabaseRule,
  PropertyValue,
  RuleAction,
  RuleRun,
  RuleTrigger,
} from '../../src/application/services/js-services/http/automation-api';
import type { AFNotificationListResponse } from '../../src/components/notifications/types';

const WEB_CLIENT_VERSION =
  process.env.APPFLOWY_WEB_VERSION ||
  createRequire(import.meta.url)('../../src/application/compatibility/web-server-compatibility.json')
    .reviewed_through_client_version;

type Grid = Awaited<ReturnType<typeof createFixtureGrid>>;
type Cells = Record<string, unknown>;
interface Row {
  id: string;
  cells: Cells;
}

export const guide = 'https://example.org/review';
export const confirmation = 'Send the review summary?';
export const archivePrompt = 'Archive this task?';
export const receipt = 'Submission received.';
export const reviewNotice = 'Launch announcement is ready for review.';

const reviewRows = ['Design brief', 'Launch announcement', 'Pricing comparison'];
const reviewLabel = 'Request review';

interface Example {
  title: string;
  label: string;
  names: string[];
}

const examples: Record<number, Example> = {
  28: { title: 'Editorial review', label: reviewLabel, names: reviewRows },
  29: { title: 'Review requests', label: reviewLabel, names: reviewRows },
  30: { title: 'Review queue', label: reviewLabel, names: reviewRows },
  31: { title: 'Completed tasks', label: 'Archive task', names: reviewRows },
  39: { title: 'Final checklist', label: 'Mark reviewed', names: reviewRows },
  46: { title: 'Document review', label: 'Approve', names: ['Project brief', 'Press release', 'Release notes'] },
  47: { title: 'Support requests', label: 'Escalate', names: ['Export request', 'Login issue', 'Theme question'] },
  48: { title: 'Bug tracker', label: 'Mark duplicate', names: ['Broken icon', 'Save error', 'Slow sync'] },
  49: { title: 'Expenses', label: 'Assign budget', names: ['Train ticket', 'Venue rental', 'Laptop stand'] },
  50: { title: 'Daily habits', label: 'Complete', names: ['Yesterday', 'Today', 'Tomorrow'] },
  51: { title: 'Knowledge base', label: 'Verify', names: ['Brand kit', 'Setup notes', 'FAQ'] },
  52: { title: 'Editorial queue', label: 'Submit', names: ['Proposal', 'Draft', 'Outline'] },
  62: { title: 'Document handoff', label: reviewLabel, names: reviewRows },
  66: { title: 'Review handbook', label: reviewLabel, names: reviewRows },
  67: { title: 'Review resources', label: reviewLabel, names: reviewRows },
};

export const needsBinding = (id: number) => [31, 39, 66, 67].includes(id);

// Only the primary column and the properties in this example belong in the walkthrough.
async function prepareView(request: APIRequestContext, token: string, workspace: string, database: string) {
  const initial = await syncFixtureDatabase(request, token, workspace, database);
  const doc = new Y.Doc();

  try {
    Y.applyUpdate(doc, initial.missingUpdate);
    const grid = doc.getMap('data').get('database') as YDatabase;
    const before = Y.encodeStateVector(doc);
    let primary = '';

    grid.get(YjsDatabaseKey.fields).forEach((field, key) => {
      const isPrimary = field.get(YjsDatabaseKey.is_primary);

      if (isPrimary) primary = key;
      grid.get(YjsDatabaseKey.views).forEach((view) => {
        const fields = view.get(YjsDatabaseKey.field_settings);
        const settings = fields.get(key) ?? new Y.Map<unknown>();

        if (!fields.has(key)) fields.set(key, settings);

        if (isPrimary) settings.set(YjsDatabaseKey.width, 230);
        else settings.set(YjsDatabaseKey.visibility, 2);
      });
    });
    expect(primary).toBeTruthy();
    await syncFixtureDatabase(
      request,
      token,
      workspace,
      database,
      Y.encodeStateAsUpdate(doc, before),
      initial.collabVersion
    );
    return primary;
  } finally {
    doc.destroy();
  }
}

export async function setupButtons(page: Page, request: APIRequestContext, id: number) {
  await signInAndWaitForApp(page, request, generateRandomEmail(), 0);
  const token = await browserAccessToken(page);
  const { uuid: owner, uid_string: ownerUid } = await apiGet<{ uuid: string; uid_string: string }>(
    request,
    token,
    '/api/user/profile'
  );
  const { workspace_id: workspace } = await apiPost<{ workspace_id: string }>(request, token, '/api/workspace', {
    workspace_name: 'Fieldwork',
  });
  const base = `/api/workspace/${workspace}`;
  const space = randomUUID();
  const rule = randomUUID();
  const targetPage = randomUUID();
  const { title, label, names } = examples[id];

  const setName = async (access: string, name: string) => {
    const response = await request.put(TestConfig.apiUrl + base + '/update-member-profile', {
      headers: apiHeaders(access),
      data: { name },
    });

    expect(await response.json()).toMatchObject({ code: 0 });
  };

  const inbox = async (access = token) => {
    // Legacy clients deliberately receive a filtered inbox. Use the same projection as Web.
    const response = await request.get(TestConfig.apiUrl + base + '/notifications', {
      headers: { ...apiHeaders(access), 'x-platform': 'web', 'client-version': WEB_CLIENT_VERSION },
    });
    const body = await response.json();

    expect(body.code).toBe(0);
    return (body.data as AFNotificationListResponse).notifications.filter((n) => n.type === 'automation_notification');
  };

  let writer = token;
  let reviewer = owner;

  if ([28, 52, 62].includes(id)) await setName(token, id === 62 ? 'Sam' : 'Avery');
  if (id === 47 || id === 52) {
    grantTestWorkspaceProSubscription(workspace);
    const { accessToken } = await signInFixtureAccount(request, generateRandomEmail());
    const { code } = await apiPost<{ code: string }>(request, token, base + '/invite-code', {
      validity_period_hours: 24,
    });

    await apiPost(request, accessToken, '/api/workspace/join-by-invite-code', { code });
    await setName(accessToken, id === 47 ? 'Avery' : 'Morgan');
    if (id === 52) writer = accessToken;
    else reviewer = (await apiGet<{ uuid: string }>(request, accessToken, '/api/user/profile')).uuid;
  }

  await apiPost(request, token, base + '/space', {
    view_id: space,
    name: 'Studio',
    space_permission: 0,
    space_icon: '',
    space_icon_color: '',
  });
  const grid = (name: string) => createFixtureGrid(request, token, workspace, space, name);
  const { database, container, initialRowIds: rows } = await grid(title);
  const db = base + '/database/' + database;
  const primary = await prepareView(request, token, workspace, database);
  const fields: FixtureField[] = [];
  const options: Record<string, string> = {};
  const initial: Cells = {};
  const field = (name: string, type: FieldType, typeOptionData: Cells = {}) => {
    fields.push({ name, type, typeOptionData });
  };

  const check = (name: string) => field(name, FieldType.Checkbox);
  const select = (name: string, choices: string[], multiple = false) => {
    const values = choices.map((choice, index) => {
      const option = randomUUID().replaceAll('-', '');

      options[choice] = option;
      return { id: option, name: choice, color: ['Blue', 'Green'][index] };
    });

    field(name, multiple ? FieldType.MultiSelect : FieldType.SingleSelect, {
      content: JSON.stringify({ options: values, disable_color: false }),
    });
    initial[name] = multiple ? [values[0].id] : values[0].id;
  };

  let destination: Grid | undefined;

  switch (id) {
    case 31:
      destination = await grid('Archive');
      break;
    case 39:
      check('Complete');
      break;
    case 46:
      select('Status', ['Review', 'Approved']);
      field('Completed', FieldType.DateTime);
      break;
    case 47:
      field('Reviewer', FieldType.Person);
      field('Due date', FieldType.DateTime);
      break;
    case 48:
      select('Labels', ['Bug', 'Duplicate'], true);
      select('Status', ['Open', 'Archived']);
      break;
    case 49:
      destination = await grid('Budgets');
      await apiPatch(
        request,
        token,
        base + '/database/' + destination.database + '/row/' + destination.initialRowIds[0],
        {
          cells: { Name: 'Events' },
        }
      );
      field('Budget', FieldType.Relation, { database_id: destination.database });
      check('Assigned');
      break;
    case 50:
      check('Read');
      check('Walk');
      break;
    case 51:
      select('Category', ['Team', 'Guide'], true);
      check('Verified');
      break;
    case 52:
      field('Last editor', FieldType.LastEditedBy);
      break;
    case 62:
      select('Status', ['Draft', 'Review']);
      break;
    case 66:
      await apiPost(request, token, base + '/page-view', {
        view_id: targetPage,
        collab_id: targetPage,
        parent_view_id: space,
        layout: ViewLayout.Document,
        name: 'Review checklist',
        page_data: {
          type: 'page',
          children: [
            { type: 'paragraph', data: { delta: [{ insert: 'Check the headline and confirm the launch date.' }] } },
          ],
        },
      });
      check('Requested');
      break;
    default:
      check('Requested');
  }

  field(
    'Action',
    FieldType.Button,
    needsBinding(id)
      ? {}
      : {
          label,
          automation_id: rule,
          ...(id === 28 && { confirmation, open_target: { type: 'url', url: guide } }),
        }
  );
  const ids = await createFixtureFields(request, token, workspace, database, fields);

  for (const [index, rowId] of rows.entries()) {
    await apiPatch(request, writer, db + '/row/' + rowId, { cells: { [primary]: names[index], ...initial } });
  }

  const set = (key: string, value: PropertyValue): RuleAction => ({ type: 'set_property', field_id: ids[key], value });
  const checked = (key: string) => set(key, { kind: 'checkbox', value: true });
  const status = (value: string) => set('Status', { kind: 'single_select', value: options[value] });
  const tag = (name: string, choice: string) =>
    set(name, {
      kind: 'multi_select_delta',
      operation: 'add',
      value: [options[choice]],
    });
  const notify = (message: string): RuleAction => ({ type: 'notify', notify_actor: true, message });
  const save = async (ruleId: string, name: string, trigger: RuleTrigger, actions: RuleAction[]) => {
    await apiPost(request, token, db + '/automation', {
      id: ruleId,
      name,
      enabled: true,
      trigger,
      timezone: 'UTC',
      conditions: [],
      actions,
    });
    await expect
      .poll(async () => (await apiGet<DatabaseRule>(request, token, db + '/automation/' + ruleId)).status, {
        timeout: 45_000,
      })
      .toBe('active');
  };

  const linked = randomUUID();
  let actions: RuleAction[] = [checked('Requested')];

  switch (id) {
    case 28:
    case 66:
    case 67:
      actions.push(notify(reviewNotice));
      break;
    case 31: {
      if (!destination) throw new Error('Missing archive');
      const columns = await apiGet<{ id: string; is_primary: boolean }[]>(
        request,
        token,
        base + '/database/' + destination.database + '/fields'
      );
      const name = columns.find((item) => item.is_primary);

      if (!name) throw new Error('Missing archive title');
      actions = [
        {
          type: 'create_row',
          database_id: destination.database,
          view_id: destination.tab,
          properties: [{ field_id: name.id, value: { kind: 'text', value: 'Launch announcement' } }],
        },
      ];
      break;
    }

    case 46:
      actions = [status('Approved'), set('Completed', { kind: 'event_time' })];
      break;
    case 47:
      actions = [
        set('Reviewer', { kind: 'person', value: [reviewer] }),
        set('Due date', {
          kind: 'formula',
          value: {
            operator: 'add_days',
            left: { kind: 'event_time' },
            right: { kind: 'number', value: 7 },
          },
        }),
      ];
      break;
    case 48:
      actions = [tag('Labels', 'Duplicate'), status('Archived')];
      break;
    case 49:
      if (!destination) throw new Error('Missing budget');
      actions = [set('Budget', { kind: 'relation', value: [destination.initialRowIds[0]] }), checked('Assigned')];
      break;
    case 50:
      actions = [checked('Read'), checked('Walk')];
      break;
    case 51:
      actions = [tag('Category', 'Guide'), checked('Verified')];
      break;
    case 52:
      actions = [
        { type: 'set_property', field_id: primary, value: { kind: 'text', value: 'Submitted' } },
        { type: 'notify', person_field_ids: [ids['Last editor']], notify_actor: false, message: receipt },
      ];
      break;
    case 62:
      await save(linked, 'Tell Sam', { type: 'status_set_to', field_id: ids.Status, option_id: options.Review }, [
        { type: 'notify', user_ids: [owner], message: reviewNotice },
      ]);
      actions = [status('Review')];
      break;
  }

  if (id !== 39) await save(rule, label, { type: 'button', field_id: ids.Action }, actions);
  const row = rows[1];
  const button = db + '/row/' + row + '/button/' + ids.Action;
  const binding = () => apiGet<ButtonBinding>(request, token, button);
  const history = async (ruleId: string) => {
    const pageOfRuns = await apiGet<{ items: RuleRun[] }>(request, token, db + '/automation/' + ruleId + '/runs');

    return pageOfRuns.items;
  };

  const details = async () => {
    const items = await apiGet<Row[]>(request, token, db + '/row/detail?ids=' + rows.join(','));

    expect(items).toHaveLength(rows.length);
    return Object.fromEntries(items.map((item) => [item.id, item.cells]));
  };

  const before = await details();

  await page.goto('/app/' + workspace + '/' + container, { waitUntil: 'domcontentloaded' });
  await expect(DatabaseGridSelectors.dataRows(page)).toHaveCount(3, { timeout: 45_000 });
  const cell = (key: string, rowId = row) => DatabaseGridSelectors.cellByIds(page, rowId, ids[key]);
  const trigger = cell('Action').getByRole('button', { name: label, exact: true });

  await expect(DatabaseGridSelectors.cellByIds(page, row, primary)).toContainText(names[1]);
  return {
    id,
    title,
    label,
    row,
    rows,
    ids,
    names,
    primary,
    rule,
    workspace,
    linked,
    db,
    base,
    destination,
    reviewer,
    ownerUid,
    targetPage,
    inbox: () => inbox(),
    priorInbox: () => inbox(writer),
    before,
    cell,
    trigger,
    history,
    binding,
    details,
    button,
    get: <T>(path: string) => apiGet<T>(request, token, path),
  };
}

export type ButtonExample = Awaited<ReturnType<typeof setupButtons>>;
