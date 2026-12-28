import { expect, type Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

test('run a real Button cell using the clicker’s account and replay an interrupted submission', async ({
  page,
  integrationsURL,
}) => {
  const api = '/api/workspace/team/database/tasks/row/second';
  const submitted: unknown[] = [];
  const reads: string[] = [];

  await page.route('**/__fixtures__/automation-button', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()).pathname;

    if (url === api + '/button/review/run') {
      submitted.push(route.request().postDataJSON());
      if (submitted.length === 1) return route.abort('connectionreset');
      return route.fulfill({ json: { code: 0, data: 'accepted' } });
    }

    reads.push(url);
    if (url === api + '/button/review')
      return route.fulfill({
        json: {
          code: 0,
          data: {
            automation_id: 'scoped-rule',
            revision: 7,
            enabled: true,
            connectors: [{ action_index: 2, kind: 'gmail' }],
          },
        },
      });
    if (url === api + '/automation') return route.fulfill({ json: { code: 1004, message: 'read only' } });
    if (url === '/api/integrations/connections')
      return route.fulfill({
        json: {
          code: 0,
          data: {
            connections: [{ id: 'my-account', provider: 'gmail', status: 'active', account_identifier: 'My Gmail' }],
          },
        },
      });
    return route.fulfill({ status: 404, json: { code: -2, message: 'unexpected request' } });
  });
  await page.goto(new URL('/__fixtures__/automation-button', integrationsURL).href, { waitUntil: 'commit' });
  const cell = page.getByRole('button', { name: 'Request review' });

  await expect(cell).toHaveCount(2, { timeout: 60_000 });
  expect(reads).toEqual([]);
  await cell.nth(1).click();
  const dialog = page.getByRole('dialog', { name: 'Request review' });

  await expect(dialog.getByRole('button', { name: 'Run now' })).toBeDisabled();
  const connect = dialog.getByRole('button', { name: 'Connect Gmail' });

  await expect(connect).toBeEnabled();
  await expect(dialog.getByRole('button', { name: 'Connect Slack' })).toHaveCount(0);
  await dialog.getByLabel(/3 · Gmail account$/).selectOption('my-account');
  await expect(dialog.getByRole('button', { name: 'Set up for this row' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Run now' }).click();
  await expect(connect).toBeDisabled();
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Run queued.');
  expect(submitted).toHaveLength(2);
  expect(submitted[0]).toEqual({
    automation_id: 'scoped-rule',
    expected_revision: 7,
    request_id: expect.stringMatching(/^[\da-f-]{36}$/),
    connections: [{ action_index: 2, connection_id: 'my-account' }],
  });
  expect(submitted[1]).toEqual(submitted[0]);
  expect(reads.sort()).toEqual([api + '/button/review', api + '/automation', '/api/integrations/connections'].sort());
});

test('a guest configures a rule from the row header without database management or a Button field', async ({
  page,
  integrationsURL,
}) => {
  const routePath = '/api/workspace/team/database/tasks/row/second/automation';
  const calls: string[] = [];
  let body: Record<string, unknown> | undefined;
  let readsAfterCreate = 0;

  await page.route('**/__fixtures__/automation-button?row-setup', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const method = route.request().method();

    calls.push(method + ' ' + pathname);
    if (pathname !== routePath) return route.fulfill({ json: { code: 1012, message: 'permission denied' } });
    if (method === 'POST') {
      body = route.request().postDataJSON();
      return route.fulfill({ json: { code: 0, data: { ...body, revision: 1 } } });
    }

    const items = body
      ? [{ ...body, revision: 1, enabled: true, status: ++readsAfterCreate === 1 ? 'setting_up' : 'active' }]
      : [];

    return route.fulfill({ json: { code: 0, data: { items } } });
  });
  await page.goto(new URL('/__fixtures__/automation-button?row-setup', integrationsURL).href, { waitUntil: 'commit' });
  await page.getByRole('button', { name: 'Automations for this row' }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog', { name: 'Automations for this row' });

  await dialog.getByRole('button', { name: 'New automation' }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Flag for follow-up');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => body?.name).toBe('Flag for follow-up');
  expect(body?.trigger).toEqual({ type: 'row_created' });
  await expect(dialog.getByText('Setting up', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Check setup status' }).click();
  await expect(dialog.getByText('Active', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Check setup status' })).toHaveCount(0);
  expect(readsAfterCreate).toBe(2);
  expect(calls.filter((call) => call.includes('/automation')).every((call) => call.endsWith(routePath))).toBe(true);
  expect(calls.some((call) => call.includes('/button/'))).toBe(false);
  await expect(page.getByTestId('row-detail-duplicate')).toHaveCount(0);
});

test('review the authored Button message and open only a completed, authorized navigation result', async ({
  page,
  integrationsURL,
}) => {
  const endpoint = '/api/workspace/team/database/tasks/row/second/button/review';
  let submitted: { request_id: string; presentation_digest: string } | undefined;
  let resultReads = 0;

  await page.route('**/__fixtures__/automation-button?interactions', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;

    if (path === endpoint)
      return route.fulfill({
        json: {
          code: 0,
          data: {
            automation_id: 'bound',
            revision: 9,
            enabled: true,
            connectors: [],
            confirmation: 'Send the review summary?',
            has_open_target: true,
            presentation_digest: 'reviewed',
          },
        },
      });
    if (path === endpoint + '/run') {
      submitted = route.request().postDataJSON();
      return route.fulfill({ json: { code: 0, data: submitted?.request_id } });
    }

    if (submitted && path === endpoint + '/run/' + submitted.request_id) {
      resultReads++;
      return route.fulfill({
        json: {
          code: 0,
          data:
            resultReads === 1
              ? { status: 'running', target: { type: 'url', url: 'https://example.org/early' } }
              : { status: 'succeeded', target: { type: 'url', url: 'https://example.org/review' } },
        },
      });
    }

    return route.fulfill({ json: { code: 1012, message: 'Denied' } });
  });
  await page.goto(new URL('/__fixtures__/automation-button?interactions', integrationsURL).href, {
    waitUntil: 'commit',
  });
  await page.getByRole('button', { name: 'Request review' }).nth(1).click({ timeout: 60_000 });
  await expect(page.getByText('Send the review summary?')).toBeVisible();
  expect(submitted).toBeUndefined();
  await page.getByRole('button', { name: 'Run now' }).click();
  await expect(page.getByRole('link', { name: 'Open link' })).toHaveAttribute('href', 'https://example.org/review');
  expect(submitted?.presentation_digest).toBe('reviewed');
  expect(resultReads).toBe(2);
});

test('two rapid activations of a plain Button submit once and reopening the cell creates a new click', async ({
  page,
  integrationsURL,
}) => {
  const submitted: string[] = [];

  await page.route('**/__fixtures__/automation-button?interactions', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());

    if (url.pathname.endsWith('/button/review/run')) {
      const key = route.request().postDataJSON().request_id as string;

      submitted.push(key);
      await route.fulfill({ json: { code: 0, data: key } });
    } else if (url.pathname.endsWith('/button/review')) {
      await route.fulfill({
        json: { code: 0, data: { automation_id: 'direct-rule', revision: 1, enabled: true, connectors: [] } },
      });
    } else if (url.pathname.includes('/button/review/run/'))
      await route.fulfill({ json: { code: 0, data: { status: 'queued' } } });
    else if (url.pathname.endsWith('/automation')) await route.fulfill({ json: { code: 0, data: { items: [] } } });
    else await route.abort();
  });
  await page.goto(new URL('/__fixtures__/automation-button?interactions', integrationsURL).href, {
    waitUntil: 'commit',
  });
  const cell = page.getByRole('button', { name: 'Request review', exact: true }).nth(1);

  await expect(cell).toBeVisible({ timeout: 60_000 });
  expect(submitted).toHaveLength(0);
  await cell.evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect(page.getByRole('dialog').getByRole('status')).toHaveText('Run queued.');
  expect(submitted).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await cell.click();
  await expect(page.getByRole('dialog').getByRole('status')).toHaveText('Run queued.');
  expect(submitted).toHaveLength(2);
  expect(submitted[0]).not.toBe(submitted[1]);
});

test('a workflow editor saves a destination step and an explicitly bound calendar from the browser', async ({
  page,
  integrationsURL,
}) => {
  const base = '/api/workspace/team/database';
  const rules = base + '/tasks/automation';
  const row = 'd2ba21ea-2604-4acf-8feb-5dc766b3b512';
  const stored = {
    id: 'workflow',
    revision: 3,
    name: 'Update the new row',
    enabled: true,
    status: 'active',
    timezone: 'UTC',
    conditions: [],
    trigger: { type: 'row_created' },
    actions: [
      { type: 'create_row', database_id: 'dest', view_id: 'v', properties: [] },
      {
        type: 'edit_row',
        database_id: 'tasks',
        row: { type: 'trigger' },
        properties: [{ field_id: 'title', value: { kind: 'text', value: 'Initial title' } }],
      },
    ],
  };
  const scheduled = {
    ...stored,
    id: 'calendar',
    owner_uid: '52',
    name: 'Weekly update',
    trigger: { type: 'scheduled' },
    requires_source_row: true,
  };
  const calendar = {
    revision: 3,
    starts_on: '2026-11-18',
    local_time: '09:00:00',
    frequency: 'weekly',
    timezone: 'UTC',
    next_due_at: null,
  };
  let submittedRule: Record<string, unknown> | undefined;
  let submittedSchedule: Record<string, unknown> | undefined;

  await page.route('**/__fixtures__/automation-button?workflow', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const respond = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (method === 'PATCH' && path === rules + '/workflow') {
      submittedRule = route.request().postDataJSON();
      return respond(stored);
    }

    if (method === 'PUT' && path === rules + '/calendar/schedule') {
      submittedSchedule = route.request().postDataJSON();
      return respond(calendar);
    }

    if (path === rules) return respond({ items: [stored, scheduled] });
    if (path === rules + '/workflow') return respond(stored);
    if (path === rules + '/calendar') return respond(scheduled);
    if (path === rules + '/calendar/schedule') return respond(calendar);
    if (path.endsWith('/fields')) return respond([{ id: 'title', name: 'Title', field_type_id: 0 }]);
    if (path === base)
      return respond({
        databases: ['tasks', 'dest', 'other'].map((database_id) => ({
          database_id,
          views: [{ view_id: 'v', name: database_id }],
        })),
        has_more: false,
      });
    return route.fulfill({ status: 404 });
  });
  await page.goto(new URL('/__fixtures__/automation-button?workflow', integrationsURL).href, { waitUntil: 'commit' });
  await page.getByRole('button', { name: stored.name, exact: true }).click({ timeout: 60_000 });
  await page.getByRole('button', { name: /^Action 2/ }).click();
  const destination = page.getByLabel('Target database').last();
  const target = page.getByLabel('Target row');

  await expect(target).toHaveValue('trigger');
  await destination.selectOption('other');
  await expect(target).toHaveValue('id');
  await expect(target.getByRole('option', { name: 'Triggering row' })).toHaveCount(0);
  await destination.selectOption('dest');
  await expect(target).toHaveValue('step');
  await expect(page.getByLabel('Row from action')).toHaveValue('0');
  await page.getByRole('button', { name: 'Add a property' }).last().click();
  await page.getByLabel('Property', { exact: true }).selectOption('title');
  await page.getByLabel('Value', { exact: true }).fill('Updated title');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => submittedRule)
    .toEqual({
      expected_revision: 3,
      actions: [
        stored.actions[0],
        {
          type: 'edit_row',
          database_id: 'dest',
          row: { type: 'step', action_index: 0 },
          properties: [{ field_id: 'title', value: { kind: 'text', value: 'Updated title' } }],
        },
      ],
    });

  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await page.getByLabel('Row', { exact: true }).fill(row);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => submittedSchedule?.row_id).toBe(row);
});

test('a select variable is authored from destination property options and preserved through its consumers', async ({
  page,
  integrationsURL,
}) => {
  const base = '/api/workspace/team/database';
  const endpoint = base + '/tasks/automation';
  const definition = { type: 'define_variable', name: 'stage', value: { kind: 'text', value: '' } };
  const actions = [
    definition,
    {
      type: 'create_row',
      database_id: 'dest',
      view_id: 'v',
      properties: [{ field_id: 'stage', value: { kind: 'variable', name: 'stage' } }],
    },
  ];
  const stored = {
    id: 'copy',
    revision: 2,
    enabled: true,
    name: 'Plan a task',
    timezone: 'UTC',
    trigger: { type: 'scheduled' },
    conditions: [],
    actions,
    status: 'active',
  };
  const catalog = ['stage', 'other'].map((id) => ({
    id,
    name: id,
    field_type_id: 3,
    type_option: { content: { options: [{ id: id + '-ready', name: 'Ready' }] } },
  }));
  let posted: Record<string, unknown> | undefined;

  await page.route('**/__fixtures__/automation-button?workflow', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const respond = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (path === endpoint + '/copy' && route.request().method() === 'PATCH') {
      posted = route.request().postDataJSON();
      return respond(stored);
    }

    if (path === endpoint) return respond({ items: [stored] });
    if (path === endpoint + '/copy') return respond(stored);
    if (path === endpoint + '/copy/schedule') return route.fulfill({ json: { code: -2, message: 'Missing schedule' } });
    if (path === base + '/dest/fields') return respond(catalog);
    if (path === base)
      return respond({
        databases: [{ database_id: 'dest', views: [{ view_id: 'v', name: 'Archive' }] }],
        has_more: false,
      });
    return route.fulfill({ status: 404 });
  });
  await page.goto(new URL('/__fixtures__/automation-button?workflow', integrationsURL).href, { waitUntil: 'commit' });
  await page.getByRole('button', { name: stored.name, exact: true }).click({ timeout: 60_000 });
  const variable = page.getByRole('group', { name: 'Action 1', exact: true });

  await variable.getByLabel('Value source').selectOption('single_select');
  await variable.getByLabel('Target database').selectOption('dest');
  await variable.getByLabel('Property', { exact: true }).selectOption('other');
  await variable.getByLabel('Option', { exact: true }).selectOption('other-ready');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Choose options that belong to the property');
  expect(posted).toBeUndefined();
  await variable.getByLabel('Property', { exact: true }).selectOption('stage');
  await expect(variable.getByLabel('Value', { exact: true })).toHaveText('Saved choice');
  await variable.getByLabel('Option', { exact: true }).selectOption('stage-ready');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => posted)
    .toEqual({
      expected_revision: 2,
      actions: [{ ...definition, value: { kind: 'single_select', value: 'stage-ready' } }, actions[1]],
    });
});

test('a notification editor saves a workspace group and inline formula through the rule API', async ({
  page,
  integrationsURL,
}) => {
  const collection = '/api/workspace/team/database/tasks/automation';
  const group = '825119c1-c9e1-4bcd-b54c-b31ba43ee9de';
  const rule = {
    id: 'rich',
    name: 'Notify reviewers',
    enabled: true,
    status: 'active',
    revision: 4,
    timezone: 'UTC',
    trigger: { type: 'row_created' },
    conditions: [],
    actions: [{ type: 'notify', notify_actor: true, message_template: { parts: [{ type: 'text', value: 'Review' }] } }],
  };
  let saved: Record<string, unknown> | undefined;

  await page.route('**/__fixtures__/automation-button?workflow', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (path === collection) return ok({ items: [rule] });
    if (path === collection + '/rich') {
      if (route.request().method() === 'PATCH') saved = route.request().postDataJSON();
      return ok(rule);
    }

    if (path === '/api/workspace/team/groups') return ok({ groups: [{ group_id: group, name: 'Design reviewers' }] });
    if (path.endsWith('/fields')) return ok([{ id: 'projects', name: 'Projects', field_type_id: 10 }]);
    if (path.endsWith('/database')) return ok({ databases: [], has_more: false });
    return route.fulfill({ status: 404 });
  });
  await page.goto(new URL('/__fixtures__/automation-button?workflow', integrationsURL).href, { waitUntil: 'commit' });
  await page.getByRole('button', { name: rule.name, exact: true }).click({ timeout: 60_000 });
  const template = page.getByRole('group', { name: 'Notification message', exact: true });

  await template.getByLabel('Value source').selectOption('group');
  await template.getByLabel('Value', { exact: true }).selectOption({ label: 'Design reviewers' });
  await template.getByRole('button', { name: 'Add a part', exact: true }).click();
  await template.getByLabel('Value source').nth(1).selectOption('expression');
  await template.getByLabel('Formula expression').fill('prop("projects").length()');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => saved)
    .toEqual({
      expected_revision: 4,
      actions: [
        {
          type: 'notify',
          notify_actor: true,
          message_template: {
            parts: [
              { type: 'group', group_id: group },
              { type: 'expression', expression: 'prop("projects").length()' },
            ],
          },
        },
      ],
    });
});

for (const allowed of [true, false]) {
  test(`opening a failed row-scoped rule from the inbox rechecks access (${allowed ? 'editor' : 'revoked'})`, async ({page, integrationsURL}) => {
    const database = 'bcbbf78c-9f95-45a8-b79d-1573a789da37';
    const id = 'bbdd71d4-01db-44d4-adb4-862f8ef55962';
    const row = 'bec03fe2-a539-43cf-b70b-44167e356507';
    const calls: string[] = [];
    const path = '/api/workspace/team/database/' + database + '/row/' + row + '/automation/' + id;

    await page.route('**/__fixtures__/automation-button?recover*', route => route.fulfill({
      contentType: 'text/html', body: fixtureHTML('automation-button'),
    }));
    await page.route('**/api/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname;

      if (pathname === path && route.request().method() === 'GET') {
        calls.push(pathname);
        return route.fulfill({ json: allowed ? { code: 0, data: {
          id, revision: 4, name: 'Fix assignment', enabled: false, status: 'disabled', timezone: 'Etc/UTC',
          trigger: { type: 'row_created' }, actions: [{ type: 'notify', notify_actor: true }], conditions: [],
        } } : { code: 1012, message: 'access revoked' } });
      }

      return route.fulfill({json:{code:0,data:{items:[]}}});
    });
    const url = new URL('/__fixtures__/automation-button', integrationsURL);

    url.search = new URLSearchParams({recover: '1', automationDatabase: database, automationId: id, automationRow: row}).toString();
    await page.goto(url.href, { waitUntil:'commit' });
    const dialog = page.getByRole('dialog');

    if (allowed) {
      await expect(dialog.getByLabel('Name', {exact:true})).toHaveValue('Fix assignment');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      expect(new URL(page.url()).searchParams.has('automationId')).toBe(false);
      expect(new URL(page.url()).searchParams.has('recover')).toBe(true);
    } else {
      await expect(dialog.getByRole('alert')).toBeVisible();
      await expect(dialog.getByLabel('Name', {exact:true})).toHaveCount(0);
    }

    expect(calls).toEqual([path]);
  });
}

const reviewer = '825119c1-c9e1-4bcd-b54c-b31ba43ee9de';

for (const scenario of ['phone prefix', 'blog contributor', 'review assignment', 'Slack announcement']) {
  test(`the database toolbar saves and reopens the ${scenario} rule`, async ({ page, integrationsURL }) => {
    const collection = '/api/workspace/team/database/tasks/automation';
    let saved: Record<string, unknown> | undefined;

    await page.route('**/__fixtures__/automation-button?toolbar', (route) =>
      route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
    );
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const ok = (data: unknown) => route.fulfill({ json: { code: 0, data } });

      if (path === collection && request.method() === 'POST') {
        saved = { ...request.postDataJSON(), revision: 1, status: 'active' };
        return ok(saved);
      }

      if (path === collection) return ok({ items: saved ? [saved] : [] });
      if (saved && path === collection + '/' + saved.id) return ok(saved);
      if (path === '/api/workspace/team/mentionable-person')
        return ok({ persons: [{ person_id: reviewer, name: 'Avery', uid: '52' }] });
      if (path === '/api/integrations/connections')
        return ok({
          connections: [{ id: 'team', provider: 'slack', status: 'active', account_identifier: 'Team Slack' }],
        });
      if (path === '/api/integrations/proxy') return ok({ data: { channels: [{ id: 'C42', name: 'new-tasks' }] } });
      return route.fulfill({ status: 404 });
    });

    await page.goto(new URL('/__fixtures__/automation-button?toolbar', integrationsURL).href, { waitUntil: 'commit' });
    await page.getByRole('button', { name: 'Automations', exact: true }).click({ timeout: 60_000 });
    const dialog = page.getByRole('dialog');
    const field = (name: string) => dialog.getByLabel(name, { exact: true });
    const action = dialog.getByRole('group', { name: 'Action 1' });

    await dialog.getByRole('button', { name: 'New automation' }).click();
    await field('Name').fill(scenario);
    let trigger: Record<string, unknown> = { type: 'row_created' };
    let effect: Record<string, unknown>;

    if (scenario === 'review assignment') {
      await field('When').selectOption('status_set_to');
      await field('Property').selectOption('status');
      await field('Option').selectOption({ label: 'Ready for review' });
      trigger = { type: 'status_set_to', field_id: 'status', option_id: 'ready' };
    } else if (scenario !== 'Slack announcement') {
      const phone = scenario === 'phone prefix';
      const predicate = {
        type: 'property_edited',
        field_id: phone ? 'phone' : 'title',
        ty: 0,
        condition: phone ? 4 : 2,
        content: phone ? '732' : 'blog',
      };

      await field('When').selectOption('row_events');
      await field('When').nth(1).selectOption(predicate.type);
      await field('Property').selectOption(predicate.field_id);
      await field('Operation').selectOption(String(predicate.condition));
      await field('Value').fill(predicate.content);
      trigger = { type: 'row_events', match: 'any', triggers: [predicate] };
    }

    if (scenario === 'Slack announcement') {
      await field('Action').selectOption('slack');
      await field('Slack connection').selectOption('team');
      await field('Slack channel').selectOption({ label: 'new-tasks' });
      await field('Message').fill('A new task is ready for triage.');
      effect = { type: 'slack', connection_id: 'team', channel_id: 'C42', message: 'A new task is ready for triage.' };
    } else {
      await field('Action').selectOption('set_property');
      if (scenario === 'phone prefix') {
        await action.getByLabel('Property', { exact: true }).selectOption('state');
        await action.getByLabel('Value', { exact: true }).fill('New Jersey');
        effect = { type: 'set_property', field_id: 'state', value: { kind: 'text', value: 'New Jersey' } };
      } else {
        const operation = scenario === 'blog contributor' ? 'add' : 'replace';

        await action.getByLabel('Property', { exact: true }).selectOption('owner');
        await action.getByLabel('Operation').selectOption(operation);
        await action.getByLabel('Workspace members').selectOption({ label: 'Avery' });
        effect = {
          type: 'set_property',
          field_id: 'owner',
          value: { kind: 'person', ...(operation === 'add' && { operation }), value: [reviewer] },
        };
      }
    }

    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await dialog.getByRole('button', { name: scenario, exact: true }).click();
    expect(saved).toMatchObject({ name: scenario, enabled: true, trigger, actions: [effect] });
    await expect(field('When').first()).toHaveValue(String(trigger.type));
    await expect(field('Action')).toHaveValue(String(effect.type));
    await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  });
}

test('decimal predicates submit with Enter and removing the last destination filter requires consent', async ({
  page,
  integrationsURL,
}) => {
  const base = '/api/workspace/team/database';
  const collection = base + '/tasks/automation';
  const saved: Record<string, unknown>[] = [];

  await page.route('**/__fixtures__/automation-button?toolbar&workflow', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (path === collection && request.method() === 'POST') {
      const record = { ...request.postDataJSON(), revision: 1, status: 'active' };

      saved.push(record);
      return ok(record);
    }

    if (path === collection) return ok({ items: saved });
    if (path === base)
      return ok({ databases: [{ database_id: 'dest', views: [{ view_id: 'v', name: 'Tasks' }] }], has_more: false });
    if (path === base + '/dest/fields')
      return ok([
        { id: 'estimate', name: 'Estimate', field_type_id: 1 },
        { id: 'title', name: 'Title', field_type_id: 0 },
      ]);
    if (path.endsWith('/mentionable-person')) return ok({ persons: [] });
    return route.fulfill({ status: 404 });
  });

  await page.goto(new URL('/__fixtures__/automation-button?toolbar&workflow', integrationsURL).href, {
    waitUntil: 'commit',
  });
  await page.getByRole('button', { name: 'Automations', exact: true }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog');
  const field = (name: string) => dialog.getByLabel(name, { exact: true });
  const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click();
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  const consent = dialog.getByRole('checkbox', { name: /edit every row/ });

  await click('New automation');
  await field('Name').fill('Check estimate');
  await field('When').selectOption('row_events');
  await field('When').nth(1).selectOption('property_edited');
  await field('Property').selectOption('points');
  await field('Value').pressSequentially('1.5');
  await field('Value').press('Enter');
  await expect.poll(() => saved[0]?.trigger).toMatchObject({ triggers: [{ field_id: 'points', content: '1.5' }] });

  await click('New automation');
  await field('Name').fill('Update matching rows');
  await field('Action').selectOption('edit_row');
  await field('Target database').selectOption('dest');
  await field('Target row').selectOption('matching');
  await click('Add a property');
  await field('Property').selectOption('title');
  await field('Value').fill('Review');
  await expect(save).toBeDisabled();
  await consent.check();
  await expect(save).toBeEnabled();
  await field('Condition property').selectOption('estimate');
  await click('Add group');
  await expect(save).toBeDisabled();
  await expect(consent).toHaveCount(0);
  await field('Value').first().fill('4');
  await expect(save).toBeEnabled();
  await dialog.getByRole('button', { name: 'Remove condition' }).first().click();
  await expect(save).toBeDisabled();
  await click('Remove condition');
  await expect(consent).not.toBeChecked();
  await expect(save).toBeDisabled();
  expect(saved).toHaveLength(1);
  await click('Add condition');
  await field('Value').first().pressSequentially('2.5');
  await field('Value').first().press('Enter');
  await expect
    .poll(() => saved[1]?.actions)
    .toMatchObject([
      { type: 'edit_row', row: { type: 'matching', conditions: [{ field_id: 'estimate', content: '2.5' }] } },
    ]);
});

test('pending relation and webhook edits cannot submit an empty or previous value with Enter', async ({
  page,
  integrationsURL,
}) => {
  const collection = '/api/workspace/team/database/tasks/automation';
  const saved: Record<string, unknown>[] = [];
  const original = { id: 'a', name: 'Initial receiver', key_version: 1 };
  const replacement = { id: 'b', name: 'New receiver', key_version: 1 };
  let complete!: () => void;
  const registration = new Promise<void>((resolve) => {
    complete = resolve;
  });

  await page.route('**/__fixtures__/automation-button?toolbar', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (path === collection && request.method() === 'POST') {
      const record = { ...request.postDataJSON(), revision: 1, status: 'active' };

      saved.push(record);
      return ok(record);
    }

    if (path === collection) return ok({ items: saved });
    if (path.endsWith('/mentionable-person')) return ok({ persons: [] });
    if (path.endsWith('/automation-webhooks')) {
      if (request.method() === 'POST') {
        await registration;
        return ok({ endpoint: replacement, signing_secret: 'example-only' });
      }

      return ok({ items: [original, replacement] });
    }

    return route.fulfill({ status: 404 });
  });
  await page.goto(new URL('/__fixtures__/automation-button?toolbar', integrationsURL).href, { waitUntil: 'commit' });
  await page.getByRole('button', { name: 'Automations', exact: true }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog');
  const field = (name: string) => dialog.getByLabel(name, { exact: true });
  const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click();
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  const entry = field('Row ID');
  const related = 'ddce3e62-ad45-4309-a241-f6587a7aac3c';

  await click('New automation');
  await field('Name').fill('Link subtasks');
  await field('Action').selectOption('set_property');
  await field('Property').selectOption('links');
  await expect(save).toBeEnabled();
  await entry.fill('unfinished');
  await entry.press('Enter');
  await expect(save).toBeDisabled();
  await entry.fill(related);
  await expect(save).toBeDisabled();
  await entry.press('Enter');
  await expect(entry).toHaveValue('');
  await expect(dialog.getByText(related)).toBeVisible();
  await entry.fill(related.toUpperCase());
  await entry.press('Enter');
  await expect(save).toBeDisabled();
  await entry.clear();
  expect(saved).toHaveLength(0);
  await save.click();
  await expect.poll(() => saved[0]?.actions).toEqual([
    { type: 'set_property', field_id: 'links', value: { kind: 'relation', value: [related] } },
  ]);

  await click('New automation');
  await field('Name').fill('Change destination');
  await field('Action').selectOption('webhook');
  await field('Webhook endpoint').selectOption('a');
  await field('Message').fill('New task');
  await expect(save).toBeEnabled();
  await click('Register endpoint');
  await field('Name').nth(1).fill(replacement.name);
  await field('HTTPS URL').fill('https://example.org/intake');
  await field('HTTPS URL').press('Enter');
  await expect(save).toBeDisabled();
  await click('Confirm');
  await expect(dialog.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled();
  await expect(save).toBeDisabled();
  expect(saved).toHaveLength(1);
  complete();
  await expect(field('Webhook endpoint')).toHaveValue('b');
  await click('Hide secret');
  await save.click();
  await expect.poll(() => saved[1]?.actions).toMatchObject([{ type: 'webhook', endpoint_id: 'b' }]);
});

test('search and keyboard actions remain reachable with a long rule name and a narrow editor', async ({
  page,
  integrationsURL,
}) => {
  const name = 'Quarterly roadmap review '.repeat(7).trim();
  const template = {
    id: 'review',
    name,
    owner_uid: '52',
    status: 'active',
    revision: 1,
    enabled: true,
    timezone: 'UTC',
    conditions: [],
    trigger: { type: 'manual' },
    actions: [{ type: 'notify', notify_actor: true, message: 'Plan review' }],
  };
  const rules = '/api/workspace/team/database/tasks/automation';

  await page.route('**/__fixtures__/automation-button?toolbar', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (path === rules) return ok({ items: [template, { ...template, id: 'other', name: 'Release checklist' }] });
    if (path === rules + '/review') return ok(template);
    if (path === rules + '/review/runs') return ok({ items: [] });
    if (path.endsWith('/mentionable-person')) return ok({ persons: [] });
    return route.fulfill({ status: 404 });
  });
  await page.goto(new URL('/__fixtures__/automation-button?toolbar', integrationsURL).href, { waitUntil: 'commit' });
  await page.getByRole('button', { name: 'Automations', exact: true }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog');
  const search = dialog.getByRole('searchbox', { name: 'Search automations' });
  const options = dialog.getByRole('button', { name: 'Options for ' + name, exact: true });
  const fits = async () => {
    await expect.poll(() => dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  };

  await search.fill('roadmap');
  await expect(dialog.getByRole('button', { name: 'Release checklist', exact: true })).toHaveCount(0);
  for (const width of [1440, 720, 360]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(options).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('button', { name: 'New automation' })).toBeInViewport({ ratio: 1 });
    await fits();
  }

  const rule = dialog.getByRole('button', { name, exact: true });
  const run = dialog.getByRole('button', { name: 'Run now' });

  await search.press('Tab');
  const enabled = dialog.getByRole('switch', { name: 'Enabled · ' + name });

  await expect(enabled).toBeFocused();
  await expect(enabled).toBeChecked();
  await enabled.press('Tab');
  await expect(rule).toBeFocused();
  await expect(rule).toHaveAccessibleDescription(/Active · Run manually → Send a notification/);
  await expect(page.getByRole('tooltip')).toContainText(name);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toBeHidden();
  await expect(rule).toBeFocused();
  await rule.press('Tab');
  await expect(run).toBeFocused();
  await expect(run).toHaveCSS('outline-width', '2px');
  await expect(run).toHaveCSS('outline-style', 'solid');
  await expect(run).not.toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');
  await run.press('Tab');
  await expect(options).toBeFocused();
  await expect(page.getByRole('tooltip')).toHaveText('Options for ' + name);
  await options.press('Enter');
  const history = page.getByRole('menuitem', { name: 'Run history' });

  await expect(history).toBeVisible();
  const edit = page.getByRole('menuitem', { name: 'Edit automation' });

  await expect(edit).toBeFocused();
  await expect(edit).toHaveCSS('outline-offset', '-2px');
  await expect(edit).not.toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Duplicate' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(options).toBeFocused();
  await options.press('Enter');
  await history.press('Enter');
  await expect(dialog.getByText('This automation has not run yet.')).toBeVisible();
  await fits();
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(search).toHaveValue('roadmap');
  await dialog.getByRole('button', { name, exact: true }).click();
  const ruleName = dialog.getByLabel('Name', { exact: true });

  await expect(ruleName).toHaveValue(name);
  await ruleName.fill('Renamed draft');
  await ruleName.press('Tab');
  await page.keyboard.press('Tab');
  const trigger = dialog.getByRole('button', { name: /^When/ });

  await expect(trigger).toBeFocused();
  await expect(page.getByRole('tooltip')).toContainText('Run manually');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(ruleName).toHaveValue('Renamed draft');
  await expect(dialog.getByRole('button', { name: /^Conditions/ })).toBeVisible();
  await fits();
  await dialog.getByRole('button', { name: /^When/ }).click();
  await fits();
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });

  const zone = dialog.getByLabel('Time zone', { exact: true });

  await zone.click();
  await zone.press('ControlOrMeta+a');
  await zone.pressSequentially('Mars/Nowhere');
  await expect(zone).toHaveValue('Mars/Nowhere');
  await expect(zone).toHaveAccessibleDescription('Enter a time zone such as Europe/Paris.');
  for (const dark of [false, true]) {
    await page.evaluate((mode) => (document.documentElement.dataset.darkMode = String(mode)), dark);
    await zone.focus();
    const error = await zone.evaluate((input) => {
      const color = document.createElement('span');

      color.style.color = 'var(--border-error-thick)';
      input.after(color);
      const token = getComputedStyle(color).color;

      color.remove();
      return token;
    });

    await expect(zone).toHaveCSS('border-color', error);
    await zone.press('Tab');
    await expect(zone).toHaveCSS('border-color', error);
  }

  await zone.click();
  await zone.press('ControlOrMeta+a');
  await zone.pressSequentially('Europe/Paris');
  await expect(zone).toHaveValue('Europe/Paris');
  await expect(zone).toHaveAttribute('aria-invalid', 'false');
  await page.setViewportSize({ width: 360, height: 540 });
  const close = dialog.getByRole('button', { name: 'Close' });
  const title = dialog.getByRole('heading', { name: 'Automations' });

  for (let i = 0; i < 4; i++) await dialog.getByRole('button', { name: 'Add action' }).click();
  await dialog.getByRole('button', { name: 'Remove action' }).last().scrollIntoViewIfNeeded();
  await expect(dialog.getByLabel('Name', { exact: true })).not.toBeInViewport();
  for (const element of [title, close, dialog.getByRole('button', { name: 'Save' })]) {
    await expect(element).toBeInViewport({ ratio: 1 });
  }

  await fits();
  await close.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
});

const message = 'Dear team,\n\nTomorrow at 11.\nRegards';
const selectedRow = '53468847-d2e3-42f7-8581-8e66fa66fedb';

async function openReviewRule(page: Page, integrationsURL: string, trigger: { type: string; field_ids?: string[] }) {
  const path = '/api/workspace/team/database/tasks/automation';
  const edits: Record<string, unknown>[] = [];
  const runs: Record<string, unknown>[] = [];
  const rule = {
    id: 'review',
    name: 'Review roadmap',
    owner_uid: '52',
    status: 'active',
    revision: 1,
    enabled: true,
    timezone: 'UTC',
    conditions: [],
    trigger,
    actions: [{ type: 'notify', notify_actor: true, message }],
  };

  await page.route('**/__fixtures__/automation-button?toolbar', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const url = new URL(req.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (url === path) return ok({ items: [rule] });
    if (url === path + '/review') {
      if (req.method() === 'PATCH') {
        const edit = req.postDataJSON();

        edits.push(edit);
        Object.assign(rule, edit, { revision: rule.revision + 1 });
      }

      return ok(rule);
    }

    if (url === path + '/review/run' && req.method() === 'POST') {
      runs.push(req.postDataJSON());
      return ok('accepted');
    }

    if (url.endsWith('/mentionable-person')) return ok({ persons: [] });
    if (url.endsWith('/mentions/search')) {
      return ok({
        sections: [
          {
            items: [
              {
                title: 'Review launch plan',
                can_access_context: true,
                mention: { type: 'databaseRow', database_id: 'tasks', row_id: selectedRow },
              },
            ],
          },
        ],
      });
    }

    return route.fulfill({ status: 404 });
  });
  await page.goto(new URL('/__fixtures__/automation-button?toolbar', integrationsURL).href, { waitUntil: 'commit' });
  await page.getByRole('button', { name: 'Automations', exact: true }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });

  return { dialog, button, edit: () => button(rule.name).click(), edits, runs };
}

test('a multiline notification survives edits, template conversion and reopening', async ({ page, integrationsURL }) => {
  const { dialog, button, edit, edits } = await openReviewRule(page, integrationsURL, { type: 'manual' });
  const body = dialog.getByLabel('Notification message', { exact: true });

  await edit();
  await expect(body).toHaveValue(message);
  await body.press('Control+End');
  await body.press('!');
  await button('Save').click();
  await expect.poll(() => edits[0]?.actions).toEqual([{ type: 'notify', notify_actor: true, message: message + '!' }]);
  await edit();
  await expect(body).toHaveValue(message + '!');
  await button('Use a template').click();
  const part = dialog.getByLabel('Value', { exact: true });

  await expect(part).toHaveValue(message + '!');
  await part.press('Control+End');
  await part.press('Enter');
  await part.pressSequentially('QA');
  await expect(part).toHaveValue(message + '!\nQA');
  expect(edits).toHaveLength(1);
  await button('Save').click();
  await expect
    .poll(() => edits[1]?.actions)
    .toEqual([
      { type: 'notify', notify_actor: true, message_template: { parts: [{ type: 'text', value: message + '!\nQA' }] } },
    ]);
  await edit();
  await button('Use plain text').click();
  await expect(body).toHaveValue(message + '!\nQA');
});

test('Tab and Escape discard a search without changing the row a manual rule runs on', async ({
  page,
  integrationsURL,
}) => {
  const { dialog, button, runs } = await openReviewRule(page, integrationsURL, { type: 'manual' });

  await button('Run now').click();
  const input = dialog.getByRole('combobox');
  const option = dialog.getByRole('option', { name: 'Review launch plan' });

  await input.fill('Review');
  await option.click();
  for (const key of ['Tab', 'Escape']) {
    await input.fill('Rev');
    await expect(option).toBeVisible();
    await input.press(key);
    await expect(dialog).toBeVisible();
    await expect(option).toHaveCount(0);
    await expect(input).toHaveValue('Review launch plan');
    await expect(input).toHaveAttribute('data-row-id', selectedRow);
  }

  await expect(input).toBeFocused();
  await button('Run now').click();
  await expect(dialog.getByRole('status')).toHaveText('Run queued.');
  expect(runs).toEqual([{ row_id: selectedRow, expected_revision: 1, request_id: expect.any(String) }]);
});

test('ordinary clicks toggle watched properties without dropping other choices', async ({ page, integrationsURL }) => {
  const { dialog, button, edit, edits } = await openReviewRule(page, integrationsURL, {
    type: 'row_updated',
    field_ids: ['title'],
  });

  await edit();
  await dialog.getByRole('button', { name: /^When/ }).click();
  const list = dialog.locator('select[multiple]').first();
  const selected = () => list.evaluate((node: HTMLSelectElement) => Array.from(node.selectedOptions, (o) => o.value));

  await list.scrollIntoViewIfNeeded();
  const point = await list.evaluate((node: HTMLSelectElement) => {
    const rect = node.getBoundingClientRect();

    return { x: rect.x + 30, y: rect.y + 5, height: node.options[0].getBoundingClientRect().height };
  });
  const toggle = (i: number) => page.mouse.click(point.x, point.y + (i + 0.5) * point.height);

  await toggle(1);
  await expect.poll(selected).toEqual(['title', 'points']);
  await toggle(2);
  await expect.poll(selected).toEqual(['title', 'points', 'phone']);
  await toggle(0);
  await expect.poll(selected).toEqual(['points', 'phone']);
  await list.press('ArrowDown');
  await list.press('Enter');
  await expect.poll(selected).toEqual(['phone']);
  await list.press('Space');
  await button('Save').click();
  await expect.poll(() => edits[0]?.trigger).toEqual({ type: 'row_updated', field_ids: ['points', 'phone'] });
});

test('Inbox repair keeps a pending save visible and preserves the draft on rejection', async ({
  page,
  integrationsURL,
}) => {
  const database = 'bcbbf78c-9f95-45a8-b79d-1573a789da37';
  const id = 'bbdd71d4-01db-44d4-adb4-862f8ef55962';
  const row = 'bec03fe2-a539-43cf-b70b-44167e356507';
  const path = '/api/workspace/team/database/' + database + '/row/' + row + '/automation/' + id;
  const writes: unknown[] = [];
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route('**/__fixtures__/automation-button?recover*', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const request = route.request();

    if (new URL(request.url()).pathname !== path) return route.fulfill({ json: { code: 0, data: { persons: [] } } });
    if (request.method() === 'PATCH') {
      writes.push(request.postDataJSON());
      await delayed;
      return route.fulfill({ json: { code: 1012, message: 'access revoked' } });
    }

    return route.fulfill({
      json: {
        code: 0,
        data: {
          id,
          revision: 4,
          name: 'Fix assignment',
          enabled: false,
          status: 'disabled',
          timezone: 'Etc/UTC',
          trigger: { type: 'row_created' },
          actions: [{ type: 'notify', notify_actor: true }],
          conditions: [],
        },
      },
    });
  });
  const url = new URL('/__fixtures__/automation-button', integrationsURL);

  url.search = new URLSearchParams({
    recover: '1',
    automationDatabase: database,
    automationId: id,
    automationRow: row,
  }).toString();
  await page.goto(url.href, { waitUntil: 'commit' });
  const dialog = page.getByRole('dialog');
  const name = dialog.getByLabel('Name', { exact: true });
  const save = dialog.getByRole('button', { name: 'Save', exact: true });

  await name.fill('Fixed assignment');
  try {
    await save.click();
    await expect.poll(() => writes.length).toBe(1);
    await page.keyboard.press('Escape');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.mouse.click(4, 4);
    await expect(save).toBeDisabled();
  } finally {
    release();
  }

  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(name).toHaveValue('Fixed assignment');
  await expect(save).toBeEnabled();
  expect(writes).toEqual([{ expected_revision: 4, name: 'Fixed assignment' }]);
});
