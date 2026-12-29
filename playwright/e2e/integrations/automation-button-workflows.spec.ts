import { expect, type Page } from '@playwright/test';

import type { ButtonBinding, ButtonInvocation } from '@/application/services/js-services/http/automation-api';

import { fixtureHTML, test } from '../../support/integrations-server';

const button: ButtonBinding = {
  automation_id: 'review',
  revision: 1,
  enabled: true,
  confirmation: 'Review now?',
  connectors: [],
};
const row = '/api/workspace/team/database/tasks/row/second';

async function grid(page: Page, url: string, binding: ButtonBinding) {
  await page.route('**/__fixtures__/automation-button?interactions', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (path === row + '/button/review') return ok(binding);
    if (path.startsWith(row + '/button/review/run/')) return ok({ status: 'succeeded' });
    if (request.method() === 'GET' && path === row + '/automation') return ok({ items: [] });
    if (path.endsWith('/mentionable-person')) return ok({ persons: [] });
    return route.fallback();
  });
  await page.goto(new URL('/__fixtures__/automation-button?interactions', url).href, { waitUntil: 'commit' });
  const cell = page.getByRole('button', { name: 'Request review', exact: true }).nth(1);

  await cell.waitFor({ timeout: 60_000 });
  return { cell, dialog: page.getByRole('dialog', { name: 'Request review' }) };
}

test('row setup keeps one editor and its draft until the rule save settles', async ({ page, integrationsURL }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const creates: string[] = [];

  await page.route('**' + row + '/automation', async (route) => {
    creates.push(route.request().postDataJSON().id);
    await pending;
    return route.fulfill({ json: { code: 1004, message: 'permission denied' } });
  });
  const { cell, dialog } = await grid(page, integrationsURL, button);

  await cell.click();
  await dialog.getByRole('button', { name: 'Set up for this row' }).click();
  const name = dialog.getByLabel('Name', { exact: true });

  await name.fill('Request peer review');
  await dialog.getByLabel('Notification message', { exact: true }).fill('Please review this row.');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => creates.length).toBe(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  const close = dialog.getByRole('button', { name: 'Close', exact: true });

  if (await close.isEnabled()) await close.click();
  await page.mouse.click(4, 4);
  await expect(name).toHaveValue('Request peer review');
  release();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(name).toHaveValue('Request peer review');
  const question = page.getByRole('alertdialog', { name: 'Unsaved changes' });

  await close.click();
  await question.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(name).toHaveValue('Request peer review');
  await close.click();
  await question.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  expect(creates).toHaveLength(1);
});

test('a revoked connection refreshes choices and allows a new confirmed run without retrying the unavailable account', async ({
  page,
  integrationsURL,
}) => {
  const submitted: ButtonInvocation[] = [];

  await page.route('**/api/integrations/connections*', (route) => {
    const id = submitted.length === 0 ? 'old' : 'new';

    return route.fulfill({
      json: {
        code: 0,
        data: {
          connections: [
            { id, provider: 'gmail', status: 'active', account_identifier: 'Q'.repeat(96) + id + '@example.org' },
          ],
        },
      },
    });
  });
  await page.route('**' + row + '/button/review/run', (route) => {
    const body: ButtonInvocation = route.request().postDataJSON();

    submitted.push(body);
    return route.fulfill({
      json:
        submitted.length === 1
          ? { code: 1012, message: 'button connection unavailable' }
          : { code: 0, data: body.request_id },
    });
  });
  await page.setViewportSize({ width: 360, height: 540 });
  const { cell, dialog } = await grid(page, integrationsURL, {
    ...button,
    confirmation: 'T'.repeat(240),
    connectors: [{ action_index: 0, kind: 'gmail' }],
  });

  await cell.click();
  const account = dialog.getByRole('combobox');
  const run = dialog.getByRole('button', { name: 'Run now' });

  await account.selectOption('old');
  expect(
    await account.evaluate((el) => {
      const body = el.closest('.automation-dialog')!.querySelector('[data-slot=dialog-header] + div')!;

      return body.scrollWidth <= body.clientWidth && el.getBoundingClientRect().right <= window.innerWidth;
    })
  ).toBe(true);
  await account.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Q'.repeat(96) + 'old@example.org');
  await run.click();
  await expect(dialog.getByRole('alert')).toContainText('This connection is no longer available');
  await expect(account).toHaveValue('');
  await expect(account).toBeEnabled();
  await expect(run).toBeDisabled();
  await expect(account.locator('option[value="old"]')).toHaveCount(0);
  expect(submitted).toHaveLength(1);
  await account.selectOption('new');
  await run.click();
  await expect(dialog.getByRole('status')).toHaveText('Automation completed.');
  expect(submitted).toHaveLength(2);
  expect(submitted[1].request_id).not.toBe(submitted[0].request_id);
  expect(submitted.map((v) => v.connections[0].connection_id)).toEqual(['old', 'new']);
});

test('an empty webhook picker explains registration and a clipped grid label is readable from the keyboard', async ({
  page,
  integrationsURL,
}) => {
  await page.route('**/automation-webhooks*', (route) => route.fulfill({ json: { code: 0, data: { items: [] } } }));
  const { cell, dialog } = await grid(page, integrationsURL, {
    ...button,
    connectors: [{ action_index: 0, kind: 'webhook' }],
  });

  await page.addStyleTag({ content: '#root { width: 80px }' });
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(cell).toBeFocused();
  // WebKit can apply the app's styles a moment after it shows the page.
  await expect.poll(() => cell.evaluate((el) => el.clientWidth)).toBeLessThanOrEqual(80);
  await expect(page.getByRole('tooltip')).toHaveText('Request review');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('status')).toContainText('No active webhook endpoints');
  await expect(dialog.getByRole('combobox')).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Run now' })).toBeDisabled();

  const title = dialog.getByRole('heading').locator('span');

  await expect(title).not.toHaveAttribute('tabindex');
  await page.addStyleTag({ content: '[data-slot=dialog-title] span { width: 4ch }' });
  await expect(title).toHaveAttribute('tabindex', '0');
  await title.focus();
  await expect(page.getByRole('tooltip')).toHaveText('Request review');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(dialog).toBeVisible();
});
