import { randomUUID } from 'node:crypto';

import { expect, type Page } from '@playwright/test';

import { FieldType } from '../../src/application/database-yjs/database.type';

import { desktopPeer, paired } from './automation-peer';
import { openRoute, scene } from './automation-walkthrough';
import { createFixtureFields, type FixtureField } from './dashboard-fixture-api';
import { apiGet, apiHeaders, apiPatch, apiPost, readServerRowDoc } from './dashboard-shared-helpers';
import { type AuthSession, signBrowserInWithSession, signInFixtureAccount } from './dashboard-test-helpers';
import { createFixtureGrid } from './page-context-fixture';
import { getVisibleDataRowIds } from './row-detail-helpers';
import { DatabaseGridSelectors as grid, PageSelectors } from './selectors';
import { grantTestWorkspaceProSubscription } from './subscription-test-helpers';
import { installRuntimeTestConfig, TestConfig } from './test-config';

import type {
  DatabaseRule,
  RuleAction,
  RuleRun,
  RuleTrigger,
} from '../../src/application/services/js-services/http/automation-api';
import type { AFNotificationListResponse } from '../../src/components/notifications/types';

export const worker = { timeout: 60_000 };

export function field(
  name: string,
  type = FieldType.RichText,
  typeOptionData: Record<string, unknown> = {}
): FixtureField {
  return { name, type, typeOptionData };
}

export function choice(name: string, names: string[], multiple = false) {
  const options = names.map((label, i) => ({
    name: label,
    id: label.toLowerCase().replaceAll(' ', '-'),
    color: ['Blue', 'Green', 'Purple', 'Orange'][i],
  }));

  return field(name, multiple ? FieldType.MultiSelect : FieldType.SingleSelect, {
    content: JSON.stringify({ options, disable_color: false }),
  });
}

type Grid = Awaited<ReturnType<typeof createFixtureGrid>> & {
  base: string;
  fields: Record<string, string>;
  first: string;
};

export class Flow {
  source!: Grid;
  rule!: string;

  private constructor(
    readonly page: Page,
    readonly id: number,
    readonly owner: AuthSession,
    readonly email: string,
    readonly workspace: string,
    readonly space: string
  ) {}

  static async start(page: Page, id: number) {
    const email = `avery-${randomUUID().slice(0, 8)}@example.com`;
    const owner = await signInFixtureAccount(page.request, email);

    await apiPost(page.request, owner.accessToken, '/api/user/update', { name: 'Avery Smith' });
    const { workspace_id: workspace } = await apiPost<{ workspace_id: string }>(
      page.request,
      owner.accessToken,
      '/api/workspace',
      { workspace_name: 'Studio North' }
    );
    const space = randomUUID();
    const flow = new Flow(page, id, owner, email, workspace, space);

    await flow.post('/api/workspace/' + workspace + '/space', {
      view_id: space,
      name: 'Team projects',
      space_permission: 0,
      space_icon: '',
      space_icon_color: '',
    });
    return flow;
  }

  get token() {
    return this.owner.accessToken;
  }
  get user() {
    return this.owner.tokenData.user!.id!;
  }
  get dialog() {
    return this.page.getByRole('dialog', { name: 'Automations', exact: true });
  }
  cue(text: string) {
    return scene(this.page, this.id, text);
  }
  get<T>(path: string) {
    return apiGet<T>(this.page.request, this.token, path);
  }
  post<T>(path: string, body: unknown) {
    return apiPost<T>(this.page.request, this.token, path, body);
  }

  async grid(name: string, columns: FixtureField[], data: Record<string, unknown>[]) {
    const db = await createFixtureGrid(this.page.request, this.token, this.workspace, this.space, name);
    const base = `/api/workspace/${this.workspace}/database/${db.database}`;
    const original = await this.get<{ id: string; is_primary: boolean }[]>(base + '/fields');
    const title = original.find((f) => f.is_primary)!.id;
    const fields = await createFixtureFields(this.page.request, this.token, this.workspace, db.database, columns);

    fields.Name = title;
    const table = { ...db, base, fields, first: String(data[0].Name) };

    for (const [i, row] of data.entries()) {
      await apiPatch(this.page.request, this.token, base + '/row/' + db.initialRowIds[i], {
        cells: this.cells(table, row),
        parse_link_as_link_preview: false,
      });
    }

    return table;
  }

  cells(table: Grid, row: Record<string, unknown>) {
    return Object.fromEntries(
      Object.entries(row).map(([name, value]) => {
        if (!table.fields[name]) throw new Error('Missing column ' + name);
        return [table.fields[name], value];
      })
    );
  }

  async open(table = this.source) {
    if (table === this.source) {
      await this.page.goto(`/app/${this.workspace}/${table.container}`, { waitUntil: 'domcontentloaded' });
    } else {
      await this.page.keyboard.press('Escape');
      await PageSelectors.pageByViewId(this.page, table.container).click();
    }

    await expect(this.cell('Name', 0, table)).toHaveText(table.first, worker);
  }

  cell(field: string, index = 0, table = this.source) {
    return grid.cellByIds(this.page, table.initialRowIds[index], table.fields[field]);
  }

  async draft(name: string, trigger: RuleTrigger, actions: RuleAction[], conditions: unknown[] = [], timezone = 'UTC') {
    const path = this.source.base + '/automation';
    const draft = await this.post<DatabaseRule>(path, {
      id: randomUUID(),
      name,
      trigger,
      actions,
      conditions,
      enabled: false,
      timezone,
    });

    this.rule = path + '/' + draft.id;
    await installRuntimeTestConfig(this.page.context());
    await openRoute(this.page, () => signBrowserInWithSession(this.page, this.owner));
    await openRoute(this.page, () => this.open());
    await this.cue(name);
    await this.page.getByRole('button', { name: 'Automations', exact: true }).click();
    await this.dialog.getByRole('button', { name, exact: true }).click();
    await expect(this.dialog.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(name);
  }

  async enable(description: string) {
    await this.dialog.getByRole('checkbox', { name: 'Enabled', exact: true }).check();
    if (this.id === 40) {
      await expect(this.dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
      await this.dialog.getByRole('checkbox', { name: /edit every row/ }).check();
    }

    await this.cue(description);
    const step = this.dialog.getByRole('button', { name: /^Action [0-9]/ }).last();

    if (await step.getAttribute('aria-expanded') === 'false') await step.click();
    await this.dialog.getByLabel('Action', { exact: true }).last().scrollIntoViewIfNeeded();
    const [result] = await Promise.all([
      this.page.waitForResponse(
        (res) => res.request().method() === 'PATCH' && new URL(res.url()).pathname === this.rule
      ),
      this.dialog.getByRole('button', { name: 'Save', exact: true }).click(),
    ]);

    expect(await result.json()).toMatchObject({ code: 0, data: { enabled: true } });
    await expect.poll(async () => (await this.get<DatabaseRule>(this.rule)).status, worker).toBe('active');
    await this.page.keyboard.press('Escape');
    await expect(this.dialog).toBeHidden();
    if (paired) {
      const saved = await this.desktop('edit');

      await this.page.getByRole('button', { name: 'Automations', exact: true }).click();
      await expect(this.dialog.getByRole('button', { name: saved.name, exact: true })).toBeVisible();
      await this.cue('Reopen Automations on Web. The updated name from Desktop is here.');
      await this.page.keyboard.press('Escape');
      await expect(this.dialog).toBeHidden();
    }
  }

  desktop(action: 'edit' | 'history') {
    return desktopPeer(this.page, this.id, this.token, this.source.base, this.rule.split('/').pop()!, action);
  }

  async successful(row: string = this.source.initialRowIds[0], notices = 0) {
    const read = async () => (await this.get<{ items: RuleRun[] }>(this.rule + '/runs')).items;

    await expect
      .poll(read, worker)
      .toEqual([expect.objectContaining({ row_id: row, status: 'succeeded', notified_count: notices })]);
    return (await read())[0];
  }

  async select(status: string) {
    await this.cue('Change the first record to ' + status + '.');
    await this.cell('Status').click();
    await this.page.getByTestId('select-option-menu').getByText(status, { exact: true }).click();
    await expect(this.cell('Status')).toHaveText(status);
    await this.page.keyboard.press('Escape');
  }

  async teammate() {
    grantTestWorkspaceProSubscription(this.workspace);
    const member = await signInFixtureAccount(this.page.request, `sam-${randomUUID().slice(0, 8)}@example.com`);

    await apiPost(this.page.request, member.accessToken, '/api/user/update', { name: 'Sam Taylor' });
    const { code } = await this.post<{ code: string }>(`/api/workspace/${this.workspace}/invite-code`, {
      validity_period_hours: 24,
    });

    await apiPost(this.page.request, member.accessToken, '/api/workspace/join-by-invite-code', { code });
    return member.tokenData.user!.id!;
  }

  async inbox(run: RuleRun, message: string) {
    const url = TestConfig.apiUrl + '/api/workspace/' + this.workspace + '/notifications';

    await expect
      .poll(async () => {
        const result = await this.page.request.get(url, { headers: { ...apiHeaders(this.token), 'x-platform': 'web' } });
        const inbox: AFNotificationListResponse = (await result.json()).data;

        return inbox.notifications.filter((n) => n.metadata.run_id === run.id).map((n) => n.metadata.message);
      }, worker)
      .toEqual([message]);
    await this.page.keyboard.press('Escape');
    await this.page.getByRole('button', { name: 'Notifications', exact: true }).click();
    await this.page.mouse.move(600, 90);
    await expect(this.page.getByText(message, { exact: false }).first()).toBeVisible(worker);
    await this.cue('The recipient sees the message in the workspace inbox.');
  }

  target!: Grid;
  created!: string;

  async newRecord(copy = true) {
    // Closing Automations can remount the grid. Wait for its seeded rows before
    // counting the new record, even when virtualization briefly renders none.
    const before: readonly string[] = this.source.initialRowIds;

    await expect.poll(async () => (await getVisibleDataRowIds(this.page)).sort(), worker).toEqual([...before].sort());

    if (copy) {
      const row = grid.rowById(this.page, this.source.initialRowIds[0]);

      await row.hover();
      await row.locator('..').getByTestId('row-accessory-button').click();
      await this.cue('Duplicate the first row to create a record with its initial values.');
      await this.page.getByTestId('row-menu-duplicate').click();
    } else {
      await this.cue('Add a new record. Existing entries should keep their values.');
      await grid.newRowButton(this.page).click();
    }

    await expect(grid.dataRows(this.page)).toHaveCount(before.length + 1, worker);
    const extra = (await getVisibleDataRowIds(this.page)).filter((id) => !before.includes(id));

    expect(extra).toHaveLength(1);
    this.created = extra[0];
    await this.page.keyboard.press('Escape');
  }

  async setPoints(text: string) {
    const points = this.cell('Points');

    await points.click();
    const editor = points.locator('textarea');

    await editor.fill(text);
    await editor.press('Enter');
    await expect(points).toHaveText(text);
  }

  createdCell(name: string) {
    return grid.cellByIds(this.page, this.created, this.source.fields[name]);
  }

  async raw(table: Grid, rowId: string, column: string) {
    return readServerRowDoc(
      this.page.request,
      { workspaceId: this.workspace, token: this.token },
      rowId,
      (row) => row?.toJSON().cells?.[table.fields[column]]?.data
    );
  }

  async persisted(column: string, index = 0, table = this.source) {
    return this.raw(table, table.initialRowIds[index], column);
  }
}
