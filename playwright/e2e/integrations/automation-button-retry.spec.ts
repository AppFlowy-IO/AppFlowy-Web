import { expect, type Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

import type { ButtonBinding, ButtonInvocation } from '@/application/services/js-services/http/automation-api';

const binding: ButtonBinding = {
  automation_id: 'review',
  revision: 7,
  presentation_digest: 'presentation-7',
  enabled: true,
  connectors: [],
};

async function openGrid(page: Page, url: string, rule: ButtonBinding, interrupt: Promise<void>) {
  const submitted: ButtonInvocation[] = [];
  const path = '/api/workspace/team/database/tasks/row/second';

  await page.route('**/__fixtures__/automation-button?interactions', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (endpoint === path + '/button/review/run') {
      const body: ButtonInvocation = request.postDataJSON();

      submitted.push(body);
      if (submitted.length === 1) {
        await interrupt;
        return route.abort('connectionreset');
      }

      return ok(body.request_id);
    }

    if (endpoint.startsWith(path + '/button/review/run/')) return ok({ status: 'queued' });
    if (endpoint === path + '/button/review') return ok(rule);
    if (endpoint === path + '/automation') return ok({ items: [] });
    if (endpoint === '/api/integrations/connections')
      return ok({ connections: [{ id: 'work', provider: 'gmail', status: 'active', account_identifier: 'My Gmail' }] });
    return route.fulfill({ status: 404 });
  });
  await page.goto(new URL('/__fixtures__/automation-button?interactions', url).href, { waitUntil: 'commit' });
  const cell = page.getByRole('button', { name: 'Request review', exact: true }).nth(1);
  const dialog = page.getByRole('dialog', { name: 'Request review' });

  await cell.click({ timeout: 60_000 });
  return { cell, dialog, submitted };
}

test('Escape, Close and backdrop clicks reopen the outstanding run without posting a second request', async ({
  page,
  integrationsURL,
}) => {
  let loseReply!: () => void;
  const held = new Promise<void>((resolve) => {
    loseReply = resolve;
  });
  const { cell, dialog, submitted } = await openGrid(page, integrationsURL, binding, held);
  const status = dialog.getByRole('status');
  const close = dialog.getByRole('button', { name: 'Close', exact: true });

  await expect(status).toHaveText('Submitting run…');
  await expect.poll(() => submitted.length).toBe(1);
  // For a moment the dialog ignores a click beside it, which can be the second one of a double click.
  const clickBeside = () =>
    expect(async () => {
      await page.mouse.click(5, 5);
      await expect(dialog).toHaveCount(0, { timeout: 100 });
    }).toPass();

  for (const dismiss of [() => page.keyboard.press('Escape'), () => close.click(), clickBeside]) {
    await dismiss();
    await expect(dialog).toHaveCount(0);
    await cell.click();
    await expect(status).toHaveText('Submitting run…');
    await expect(dialog.getByRole('button', { name: 'Set up for this row' })).toBeDisabled();
    expect(submitted).toHaveLength(1);
  }

  loseReply();
  const retry = dialog.getByRole('button', { name: 'Retry' });

  await expect(retry).toBeEnabled();
  await close.click();
  await cell.click();
  await expect(dialog.getByRole('alert')).toContainText('The run could not be confirmed');
  expect(submitted).toHaveLength(1);
  await retry.click();
  await expect(status).toHaveText('Run queued.');
  expect(submitted).toHaveLength(2);
  expect(submitted[1]).toEqual(submitted[0]);
  await close.click();
  await cell.click();
  await expect(status).toHaveText('Run queued.');
  expect(submitted).toHaveLength(3);
  expect(submitted[2].request_id).not.toBe(submitted[0].request_id);
});

test('an interrupted confirmed Button retains the chosen account until an explicit retry', async ({
  page,
  integrationsURL,
}) => {
  const rule: ButtonBinding = {
    ...binding,
    confirmation: 'Send report?',
    connectors: [{ action_index: 2, kind: 'gmail' }],
  };
  const { cell, dialog, submitted } = await openGrid(page, integrationsURL, rule, Promise.resolve());
  const account = dialog.getByLabel(/3 · Gmail account$/);

  await account.selectOption('work');
  await dialog.getByRole('button', { name: 'Run now' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');
  await cell.click();
  await expect(dialog.getByText('Send report?')).toBeVisible();
  await expect(account).toHaveValue('work');
  await expect(account).toBeDisabled();
  expect(submitted).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Run queued.');
  expect(submitted[1]).toEqual(submitted[0]);
  expect(submitted[0]).toMatchObject({
    presentation_digest: rule.presentation_digest,
    connections: [{ action_index: 2, connection_id: 'work' }],
  });
});

test('a changed Button cannot replay an unconfirmed run under the replacement rule', async ({
  page,
  integrationsURL,
}) => {
  const rule = { ...binding };
  const { cell, dialog, submitted } = await openGrid(page, integrationsURL, rule, Promise.resolve());

  await expect(dialog.getByRole('button', { name: 'Retry' })).toBeVisible();
  await page.keyboard.press('Escape');
  rule.presentation_digest = 'changed';
  await cell.click();
  await dialog.getByRole('button', { name: 'Reload saved version' }).click();
  await expect(dialog.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  expect(submitted).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Run now' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Run queued.');
  expect(submitted[1].request_id).not.toBe(submitted[0].request_id);
  expect(submitted[1].presentation_digest).toBe('changed');
});
