/* eslint-disable import/default, import/no-named-as-default-member -- protobufjs exposes its Node API via its default export. */
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import { expect, type APIRequestContext, type Page, type WebSocketRoute } from '@playwright/test';
import { createBdd } from 'playwright-bdd';
import protobuf from 'protobufjs';
import * as Y from 'yjs';

import { type YDatabase, YjsDatabaseKey as Key, ViewLayout, DatabaseViewLayout } from '../../../src/application/types';
import { createConfirmedPasswordUser } from '../../support/auth-utils';
import { createFixtureFields } from '../../support/dashboard-fixture-api';
import { apiGet, apiHeaders, apiPost, readServerDatabaseDoc, readServerRowDoc } from '../../support/dashboard-shared-helpers';
import { renameField } from '../../support/formula-test-helpers';
import { DatabaseViewSelectors, FieldType } from '../../support/selectors';
import { generateRandomEmail, installRuntimeTestConfig, TestConfig } from '../../support/test-config';

import type { messages, collab } from '../../../src/proto/messages';
import type { AuthSession } from '../../support/dashboard-test-helpers';

const { Given, When, Then, After } = createBdd();
const envelope = protobuf.loadSync(resolve('src/proto/messages.proto')).lookupType('messages.Message');
const selectContent = (names: string[]) => JSON.stringify({
  disable_color: false, options: names.map((name, index) => ({ id: String(index + 1), name, color: 'Blue' })),
});
const getDatabase = (doc: Y.Doc) => doc.getMap<YDatabase>('data').get('database')!;
const field = (doc: Y.Doc, id: string) => getDatabase(doc).get(Key.fields).get(id);
const typeOptions = (doc: Y.Doc, id: string, type: number) => field(doc, id).get(Key.type_option).get(String(type));

async function openSelectDatabase(page: Page, request: APIRequestContext) {
  const seeded = process.env.SEEDED_USER_EMAIL && process.env.SEEDED_USER_PASSWORD;
  const email = seeded ? process.env.SEEDED_USER_EMAIL! : generateRandomEmail();
  const password = seeded || randomUUID();

  if (!seeded) await createConfirmedPasswordUser(request, email, password);
  const login = await request.post(TestConfig.gotrueUrl + '/token?grant_type=password', { data: { email, password } });

  expect(login.status()).toBe(200);
  const tokenData = await login.json() as AuthSession['tokenData'];
  const token = tokenData.access_token;
  const refreshToken = tokenData.refresh_token;

  if (!token || !refreshToken) throw new Error('Test account sign-in returned no session');
  const verified = await request.get(TestConfig.apiUrl + '/api/user/verify/' + token, { headers: apiHeaders(token) });

  expect(verified.status()).toBe(200);
  expect((await verified.json()).code).toBe(0);
  const { visiting_workspace } = await apiGet<{ visiting_workspace: { workspace_id: string } }>(request, token, '/api/user/workspace');
  const access = { token, workspaceId: visiting_workspace.workspace_id };
  const path = '/api/workspace/' + access.workspaceId;
  const folder = await apiGet<{ children: { view_id: string; is_space: boolean }[] }>(request, token, path + '/folder?depth=1');
  const boardPage = await apiPost<{ view_id: string; database_id: string }>(request, token, path + '/page-view', {
    parent_view_id: folder.children.find((view) => view.is_space)!.view_id, layout: ViewLayout.Board, name: 'Release review',
  });
  const databaseId = boardPage.database_id;
  const boardId = await readServerDatabaseDoc(request, access, databaseId, (db) => {
    const views = (db as YDatabase).get(Key.views);

    return Array.from(views.values()).find((view) => Number(view.get(Key.layout)) === DatabaseViewLayout.Board)!.get(Key.id);
  });
  const grid = await apiPost<{ view_id: string }>(request, token, path + '/page-view/' + boardId + '/database-view', {
    parent_view_id: boardPage.view_id, database_id: databaseId, layout: ViewLayout.Grid, name: 'Grid', embedded: false,
  });
  const priority = selectContent(['High']);
  const labels = selectContent(['Customer', 'Design']);
  const ids = await createFixtureFields(request, token, access.workspaceId, databaseId, [
    { name: 'Priority', type: FieldType.SingleSelect, typeOptionData: { content: priority } },
    { name: 'Labels', type: FieldType.MultiSelect, typeOptionData: { content: labels } },
  ]);
  const replica = new Y.Doc();
  const snapshot = await readServerDatabaseDoc(request, access, databaseId, (db) => Y.encodeStateAsUpdate(db!.doc!));

  Y.applyUpdate(replica, snapshot);
  const fields = Array.from(getDatabase(replica).get(Key.fields).values());
  const status = fields.find((f) => f.get(Key.id) !== ids.Priority && Number(f.get(Key.type)) === FieldType.SingleSelect)!;
  const statusId = status.get(Key.id);
  const statusContent = typeOptions(replica, statusId, FieldType.SingleSelect).get(Key.content);
  const statusOption = JSON.parse(statusContent).options[0] as { id: string; name: string };
  const title = fields.find((f) => f.get(Key.is_primary))!.get(Key.name);
  const rowId = await apiPost<string>(request, token, path + '/database/' + databaseId + '/row', {
    cells: { [title]: 'Review launch', [status.get(Key.name)]: statusOption.name, Priority: 'High', Labels: ['Customer', 'Design'] },
    document: null,
  });
  const author = new Y.Doc();
  const edits: Uint8Array[] = [];

  Y.applyUpdate(author, snapshot);
  author.on('update', (bytes: Uint8Array) => edits.push(bytes));
  field(author, ids.Labels).set(Key.name, 'Review labels');
  typeOptions(author, ids.Priority, FieldType.SingleSelect).set(Key.content, selectContent(['Urgent']));
  typeOptions(author, ids.Labels, FieldType.MultiSelect).set(Key.content, selectContent(['Partner', 'Design']));
  author.destroy();

  // Control delivery for this database only. The independent replica sees exactly
  // what the browser uploads, and each upload also travels to the real Cloud server.
  let socket: WebSocketRoute | undefined;
  const transport = { holding: false, requests: 0 };

  await installRuntimeTestConfig(page.context());
  await page.routeWebSocket(/\/ws\//, (client) => {
    const server = client.connectToServer();
    const decode = (frame: Buffer | string) => typeof frame === 'string' ? undefined : (envelope.decode(frame) as messages.Message).collabMessage;

    client.onMessage((frame) => {
      const msg = decode(frame);

      if (msg?.objectId === databaseId) {
        socket = client;
        if (msg.update?.payload?.length) Y.applyUpdate(replica, msg.update.payload);
        if (transport.holding && msg.syncRequest) transport.requests++;
      }

      server.send(frame);
    });
    server.onMessage((frame) => {
      const msg = decode(frame);

      // Delay catch-up data while allowing Cloud to acknowledge the independent property rename.
      if (transport.holding && msg?.objectId === databaseId && (msg.update || msg.syncRequest)) return;
      client.send(frame);
    });
  });
  const deliver = (message: collab.ICollabMessage) => {
    if (!socket) throw new Error('The database has not bound its realtime connection');
    socket.send(Buffer.from(envelope.encode({ collabMessage: { objectId: databaseId, collabType: 1, ...message } }).finish()));
  };

  await page.addInitScript(({ origin, tokenData, token, refreshToken }) => {
    if (location.origin !== origin || localStorage.getItem('token')) return;
    localStorage.setItem('token', JSON.stringify(tokenData));
    localStorage.setItem('af_auth_token', token);
    localStorage.setItem('af_refresh_token', refreshToken);
    if (tokenData.user?.id) localStorage.setItem('af_user_id', tokenData.user.id);
  }, { origin: new URL(TestConfig.baseUrl).origin, tokenData, token, refreshToken });
  await page.goto('/app/' + access.workspaceId + '/' + boardPage.view_id + '?v=' + boardId);
  await expect(page.getByTestId('board-column').first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Review launch', { exact: true }).first()).toBeVisible();
  await DatabaseViewSelectors.viewTab(page, grid.view_id).click();
  const chip = (id: string) => page.getByTestId('select-option-cell-' + rowId + '-' + id);

  await expect(chip(ids.Priority)).toHaveText('High');
  await expect(chip(ids.Labels)).toHaveText('CustomerDesign');
  await expect(chip(statusId)).toHaveText(statusOption.name);
  await expect.poll(() => Boolean(socket)).toBe(true);
  return { access, databaseId, replica, edits, transport, deliver, ids, rowId, statusId, statusOption, statusContent, priority, labels, chip };
}

const scenarios = new WeakMap<Page, Awaited<ReturnType<typeof openSelectDatabase>>>();
const scenario = (page: Page) => scenarios.get(page)!;

Given('I open a Board and switch to its Grid with populated Priority, Labels and Status cells', async ({ page, request }) => {
  scenarios.set(page, await openSelectDatabase(page, request));
});

When('two option edits reach the open tab before their prerequisite', async ({ page }) => {
  const { transport, deliver, edits } = scenario(page);

  transport.holding = true;
  deliver({ update: { flags: 0, payload: Y.mergeUpdates(edits.slice(1)) } });
  await expect.poll(() => transport.requests).toBeGreaterThan(0);
});

Then('the Grid shows blank chips for the missing lists and keeps the Status chip', async ({ page }) => {
  const { chip, ids, statusId, statusOption } = scenario(page);

  await expect(chip(ids.Priority)).toHaveText('');
  await expect(chip(ids.Labels)).toHaveText('');
  await expect(chip(statusId)).toHaveText(statusOption.name);
});

When('I reload the Grid while the earlier edit is still delayed', async ({ page }) => {
  const { transport } = scenario(page);
  const previousRequests = transport.requests;

  await page.reload();
  await expect.poll(() => transport.requests).toBeGreaterThan(previousRequests);
});

When('the tab receives a sync request and I rename the Priority property', async ({ page }) => {
  const { deliver, replica, ids } = scenario(page);

  deliver({ syncRequest: { stateVector: Y.encodeStateVector(replica) } });
  await renameField(page, ids.Priority, 'Review priority');
  await expect.poll(() => field(replica, ids.Priority).get(Key.name)).toBe('Review priority');
});

Then('the receiving replica keeps both option lists and the property rename', async ({ page, request }) => {
  const { access, databaseId, replica, ids, priority, labels, statusId, statusContent } = scenario(page);
  const read = (doc: Y.Doc) => [
    typeOptions(doc, ids.Priority, FieldType.SingleSelect).get(Key.content),
    typeOptions(doc, ids.Labels, FieldType.MultiSelect).get(Key.content),
    typeOptions(doc, statusId, FieldType.SingleSelect).get(Key.content),
    field(doc, ids.Priority).get(Key.name),
  ];
  const expected = [priority, labels, statusContent, 'Review priority'];
  let stored: ReturnType<typeof read> = [];

  await expect.poll(async () => {
    stored = await readServerDatabaseDoc(request, access, databaseId, (db) => read(db!.doc!));
    return stored[3];
  }).toBe('Review priority');
  expect({ received: read(replica), stored }).toEqual({ received: expected, stored: expected });
});

When('the missing edit reaches the open tab', async ({ page }) => {
  const { deliver, edits, replica, chip, ids, transport } = scenario(page);

  deliver({ update: { flags: 0, payload: edits[0] } });
  await expect(chip(ids.Priority)).toHaveText('Urgent');
  await expect(chip(ids.Labels)).toHaveText('PartnerDesign');
  transport.holding = false;
  deliver({ syncRequest: { stateVector: Y.encodeStateVector(replica) } });
});

Then('the Grid shows the updated options and reopens with the same row selections', async ({ page, request }) => {
  const { access, databaseId, ids, rowId, statusId, statusOption, chip } = scenario(page);

  await expect.poll(() => readServerDatabaseDoc(request, access, databaseId, (db) => [
    typeOptions(db!.doc!, ids.Priority, FieldType.SingleSelect).get(Key.content),
    typeOptions(db!.doc!, ids.Labels, FieldType.MultiSelect).get(Key.content),
  ])).toEqual([selectContent(['Urgent']), selectContent(['Partner', 'Design'])]);
  await expect.poll(() => readServerRowDoc(request, access, rowId, (row) => {
    const cells = row!.get(Key.cells) as Y.Map<Y.Map<string>>;

    return [ids.Priority, ids.Labels, statusId].map((id) => cells.get(id)?.get('data'));
  })).toEqual(['1', '1,2', statusOption.id]);
  await page.reload();
  await expect(chip(ids.Priority)).toHaveText('Urgent');
  await expect(chip(ids.Labels)).toHaveText('PartnerDesign');
  await expect(chip(statusId)).toHaveText(statusOption.name);
});

After({ tags: '@select-option-sync' }, async ({ page }) => {
  scenarios.get(page)?.replica.destroy();
  scenarios.delete(page);
});
