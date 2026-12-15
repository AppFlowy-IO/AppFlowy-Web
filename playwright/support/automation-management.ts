import { expect, type Page } from '@playwright/test';

import { desktopPeer, paired } from './automation-peer';
import { scene } from './automation-walkthrough';
import { apiGet, apiHeaders, browserAccessToken } from './dashboard-shared-helpers';
import { getPrimaryFieldId } from './field-type-helpers';
import { closeRowDetail, getVisibleDataRowIds, openRowDetailByRowId } from './row-detail-helpers';
import { DatabaseGridSelectors } from './selectors';
import { TestConfig } from './test-config';

import type { DatabaseRule, RuleRun } from '../../src/application/services/js-services/http/automation-api';
import type { AFNotificationListResponse } from '../../src/components/notifications/types';

const worker = { timeout: 60_000 };

export const reminder = 'Review reminder';
export const message = 'Review the latest changes.';
export const watched = 'Watched properties (leave empty for all)';

export type Rule = DatabaseRule & { path: string };

/** A single account and its grid. Keep the paths returned by Cloud, including row scope. */
export class Management {
  static async onGrid(page: Page, id: number) {
    await expect(DatabaseGridSelectors.dataRows(page)).toHaveCount(3, worker);
    return new Management(
      page,
      id,
      await getVisibleDataRowIds(page),
      await getPrimaryFieldId(page),
      await browserAccessToken(page)
    );
  }

  private constructor(
    readonly page: Page,
    readonly id: number,
    readonly rows: string[],
    readonly title: string,
    readonly token: string
  ) {}

  scene(caption: string) {
    return scene(this.page, this.id, caption);
  }

  desktop(rule: Rule, operation: Parameters<typeof desktopPeer>[5], details: Record<string, unknown> = {}) {
    const [base, scope] = rule.path.split('/automation/')[0].split('/row/');

    return desktopPeer(this.page, this.id, this.token, base, rule.id, operation, { scope, ...details });
  }

  get dialog() {
    return this.page.getByRole('dialog', { name: /^Automations( for this row)?$/ });
  }

  field(name: string) {
    return this.dialog.getByLabel(name, { exact: true });
  }

  button(name: string) {
    return this.dialog.getByRole('button', { name, exact: true });
  }

  entry(rule: Rule) {
    return this.button(rule.name).locator('..');
  }

  async open(row?: string) {
    if (row) {
      await openRowDetailByRowId(this.page, row);
      await this.page.getByTestId('row-detail-more-actions').click();
      await this.page.getByRole('menuitem', { name: 'Automations for this row' }).click();
    } else {
      await this.page.getByRole('button', { name: 'Automations', exact: true }).click();
    }

    await expect(this.button('New automation')).toBeVisible();
  }

  async close(row = false) {
    await this.page.keyboard.press('Escape');
    await expect(this.dialog).toBeHidden();
    if (row) {
      const menu = this.page.getByRole('menu', { name: 'More row actions' });

      if (await menu.isVisible()) await this.page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await closeRowDetail(this.page);
    }
  }

  async draft(name: string, trigger: string) {
    await this.button('New automation').click();
    await this.field('Name').fill(name);
    await this.field('When').selectOption(trigger);
  }

  get<T>(path: string) {
    return apiGet<T>(this.page.request, this.token, path);
  }

  async expectRejected(path: string, code: number) {
    const response = await this.page.request.get(TestConfig.apiUrl + path, { headers: apiHeaders(this.token) });

    expect(await response.json()).toMatchObject({ code });
  }

  async submit(method: string, path: string, button: string) {
    const [response] = await Promise.all([
      this.page.waitForResponse(
        (res) => res.request().method() === method && new URL(res.url()).pathname.endsWith(path)
      ),
      (button === 'Duplicate' ? this.page.getByRole('menuitem', { name: button }) : this.button(button)).click(),
    ]);

    expect(response.ok()).toBeTruthy();
    return { path: new URL(response.url()).pathname, result: await response.json() };
  }

  async save(name: string, previous?: Rule, button = 'Save') {
    const submit = () => this.submit(previous ? 'PATCH' : 'POST', previous?.path ?? '/automation', button);
    let reply = await submit();

    // A new grid may still be publishing its permission topology. Retry the very same draft.
    if (reply.result.code === -5 && button === 'Save') {
      await expect
        .poll(
          async () => {
            await expect(this.dialog.getByRole('alert')).toBeVisible();
            reply = await submit();
            return reply.result.code;
          },
          { timeout: 30_000 }
        )
        .not.toBe(-5);
    }

    expect(reply.result).toMatchObject({ code: 0, data: { name } });
    const data: DatabaseRule = reply.result.data;
    const path = previous?.path ?? reply.path + '/' + data.id;

    if (previous) {
      expect(data.id).toBe(previous.id);
      expect(data.revision).toBeGreaterThan(previous.revision);
    }

    expect(await this.get(path)).toMatchObject({ id: data.id, name, enabled: data.enabled, revision: data.revision });
    return { ...data, path };
  }

  async active(rule: Rule) {
    await expect.poll(() => this.get(rule.path), worker).toMatchObject({ enabled: true, status: 'active' });
  }

  async manualRule(row?: string) {
    await this.open(row);
    await this.scene(row ? 'Set up a reminder for this row only.' : 'Create a reminder to run on a task you choose.');
    await this.draft(reminder, 'manual');
    await this.field('Notification message').fill(message);
    const rule = await this.save(reminder);

    expect(rule.trigger.type).toBe('manual');
    expect(rule.actions).toMatchObject([{ type: 'notify', notify_actor: true, message }]);
    if (row) expect(rule.path).toContain('/row/' + row + '/automation/');
    await expect(this.button(reminder)).toBeVisible();
    return rule;
  }

  async run(rule: Rule, row: string) {
    if (paired && rule.path.includes('/row/')) {
      const reply = await this.desktop(rule, 'manual');

      expect(typeof reply.requestId).toBe('string');
      return reply.requestId as string;
    }

    await this.entry(rule).getByRole('button', { name: 'Run now' }).click();
    if (!rule.path.includes('/row/')) {
      await this.field('Row').fill('Review launch plan');
      const match = this.page.getByRole('option', { name: /Review launch plan/ });

      await expect(match).toHaveAttribute('data-row-id', row);
      await match.click();
    }
    await expect(this.field('Row')).toHaveAttribute('data-row-id', row);
    const { result } = await this.submit('POST', rule.path + '/run', 'Run now');

    expect(result.code).toBe(0);
    await expect(this.dialog.getByRole('status')).toHaveText('Run queued.');
    await this.button('Back').click();
    expect(typeof result.data).toBe('string');
    return result.data as string;
  }

  async runs(rule: Rule) {
    const query = rule.trigger.type === 'scheduled' ? '?include_database_runs=true' : '';

    return (await this.get<{ items: RuleRun[] }>(rule.path + '/runs' + query)).items;
  }

  async receipts(rule: Rule, rows: (string | undefined)[], text: string, failure?: string) {
    const expected = rows.map((row) =>
      expect.objectContaining({
        status: 'succeeded',
        notified_count: 1,
        ...(row && { row_id: row }),
      })
    );

    if (failure) expected.push(expect.objectContaining({ id: failure, status: 'failed', reason: 'definition_invalid' }));
    await expect.poll(() => this.runs(rule), worker).toEqual(expect.arrayContaining(expected));
    const runs = await this.runs(rule);

    expect(runs).toHaveLength(expected.length);
    const successful = runs.filter((run) => run.status === 'succeeded');
    const inbox = await this.inbox(rule);
    const notices = inbox.notifications.filter(
      (n) => n.type === 'automation_notification' && n.metadata.automation_id === rule.id
    );

    expect(notices).toHaveLength(rows.length);
    for (const run of successful) {
      expect(notices.find((n) => n.metadata.run_id === run.id)?.metadata).toMatchObject({
        message: text,
        automation_name: rule.name,
        ...(run.row_id && { row_id: run.row_id }),
      });
    }

    return successful;
  }

  async inbox(rule: Rule) {
    const workspace = rule.path.split('/')[3];

    // Older clients are deliberately excluded from the automation inbox.
    const response = await this.page.request.get(TestConfig.apiUrl + '/api/workspace/' + workspace + '/notifications', {
      headers: { ...apiHeaders(this.token), 'x-platform': 'web' },
    });
    const body = await response.json();

    expect(body.code).toBe(0);
    return body.data as AFNotificationListResponse;
  }

  async history(rule: Rule, count: number) {
    await this.button('Options for ' + rule.name).click();
    await this.page.getByRole('menuitem', { name: 'Run history' }).click();
    await expect(this.dialog.getByText(/· Succeeded$/)).toHaveCount(count);
    await expect(this.dialog.getByText(/Notifications: 1$/)).toHaveCount(count);
    const latest = this.dialog.getByText(/Notifications: 1$/).first();

    await expect(latest).toBeVisible();
    // Flush the painted result before the recording switches to the Desktop peer.
    if (this.page.video()) await latest.screenshot();
  }

  async showInbox(text: string) {
    await this.page.getByRole('button', { name: 'Notifications', exact: true }).click();
    await expect(this.page.getByText(text, { exact: true }).first()).toBeVisible();
  }
}
