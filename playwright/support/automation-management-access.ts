import { randomUUID } from 'node:crypto';

import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';

import { signInAndWaitForApp } from './auth-flow-helpers';
import { Management } from './automation-management';
import { desktopPeer } from './automation-peer';
import { apiHeaders, apiPost, browserAccessToken, pressEscapeUntilHidden } from './dashboard-shared-helpers';
import { createDatabaseView } from './database-ui-helpers';
import { typeTextIntoCell } from './field-type-helpers';
import { WorkspaceSelectors } from './selectors';
import { generateRandomEmail, TestConfig } from './test-config';

export async function guestGrid(page: Page, request: APIRequestContext, browser: Browser) {
  const owner = await browser.newPage();
  const email = generateRandomEmail();

  try {
    await Promise.all([
      signInAndWaitForApp(page, request, email, 0),
      signInAndWaitForApp(owner, request, generateRandomEmail(), 0),
    ]);
    await createDatabaseView(owner, 'Grid', 0);
    const tasks = await Management.onGrid(owner, 32);

    await typeTextIntoCell(owner, tasks.title, 0, 'Review launch plan');
    const [, , workspace, view] = new URL(owner.url()).pathname.split('/');
    const response = await request.put(TestConfig.apiUrl + '/api/sharing/workspace/' + workspace + '/view', {
      headers: apiHeaders(await browserAccessToken(owner)),
      data: { view_id: view, emails: [email], access_level: 30, auto_confirm: true },
    });

    expect(await response.json()).toMatchObject({ code: 0 });
    await page.goto(owner.url());
    const guest = await Management.onGrid(page, 32);

    expect(guest.rows).toEqual(tasks.rows);
    expect(await guest.get('/api/workspace/' + workspace + '/member')).toContainEqual(
      expect.objectContaining({ email, role: 'Guest' })
    );
    return guest;
  } finally {
    await owner.close();
  }
}

export async function webhookFixture(tasks: Management) {
  await tasks.open();
  await tasks.draft('Check workspace policy', 'manual');
  const workspace = new URL(tasks.page.url()).pathname.split('/')[2];
  const endpoint = await apiPost<{ endpoint: { id: string } }>(
    tasks.page.request,
    tasks.token,
    '/api/workspace/' + workspace + '/automation-webhooks',
    { name: 'Project updates', url: 'https://example.org/updates' }
  );

  await tasks.button('Cancel').click();
  await tasks.close();
  // This fixture checks registration policy only. The disabled rule is never invoked.
  return {
    id: randomUUID(),
    name: 'Project updates',
    enabled: false,
    trigger: { type: 'manual' },
    actions: [{ type: 'webhook', endpoint_id: endpoint.endpoint.id, message: 'Ready for review' }],
  };
}

export async function toggleWebhooks(tasks: Management, enabled: boolean) {
  const { page } = tasks;
  const settings = page.getByTestId('settings-dialog');

  await WorkspaceSelectors.dropdownTrigger(page).click();
  await page.getByTestId('settings-button').click();
  await settings.getByTestId('settings-menu-manage_data').click();
  const control = settings.getByRole('switch', { name: 'Allow outgoing automation webhooks' });

  await expect(control).toHaveAttribute('aria-checked', String(!enabled));
  await tasks.scene(
    enabled
      ? 'Allow outgoing automation webhooks again for this workspace.'
      : 'Turn off outgoing automation webhooks in workspace settings.'
  );
  const [response] = await Promise.all([
    page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' && /\/api\/workspace\/[^/]+\/settings$/.test(new URL(res.url()).pathname)
    ),
    control.click(),
  ]);

  expect(await response.json()).toMatchObject({ code: 0, data: { disable_automation_webhooks: !enabled } });
  await expect(control).toHaveAttribute('aria-checked', String(enabled));
  await expect(control).toBeEnabled();
  await control.focus();
  await pressEscapeUntilHidden(page, settings);
}

export async function checkWebhooks(
  tasks: Management,
  payload: Awaited<ReturnType<typeof webhookFixture>>,
  enabled: boolean
) {
  const [response] = await Promise.all([
    tasks.page.waitForResponse(
      (res) => res.request().method() === 'GET' && new URL(res.url()).pathname.endsWith('/automation')
    ),
    tasks.open(),
  ]);
  const collection = new URL(response.url()).pathname;

  const base = collection.slice(0, -'/automation'.length);

  await desktopPeer(tasks.page, tasks.id, tasks.token, base, payload.id, 'policy', { allowed: enabled });
  await tasks.draft('Project updates', 'manual');
  for (const kind of ['webhook', 'webhook_properties']) {
    await expect(tasks.field('Action').locator('option[value="' + kind + '"]')).toHaveCount(enabled ? 1 : 0);
  }

  const saved = await tasks.page.request.post(TestConfig.apiUrl + collection, {
    headers: apiHeaders(tasks.token),
    data: payload,
  });

  if (!enabled) {
    expect(await saved.json()).toMatchObject({ code: 1067 });
    expect(await tasks.get(collection)).toMatchObject({ items: [] });
    await tasks.scene('Both webhook actions are unavailable. Cloud also blocks new webhook rules.');
    await tasks.button('Cancel').click();
    await tasks.close();
  } else {
    expect(await saved.json()).toMatchObject({ code: 0, data: payload });
    await tasks.button('Cancel').click();
    await tasks.close();
    await tasks.open();
    await tasks.button(payload.name).click();
    await expect(tasks.field('Action')).toHaveValue('webhook');
    await expect(tasks.field('Enabled')).not.toBeChecked();
    await desktopPeer(tasks.page, tasks.id, tasks.token, base, payload.id, 'inspect');
    await tasks.scene('The saved rule uses a webhook. It stays disabled until you enable it.');
  }
}
