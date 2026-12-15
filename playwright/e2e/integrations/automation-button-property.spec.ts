import { expect } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

import type { DatabaseRule } from '@/application/services/js-services/http/automation-api';

test('the Button property creates, binds and edits its default after the menu closes', async ({
  page,
  integrationsURL,
}) => {
  const collection = '/api/workspace/team/database/tasks/automation';
  let saved: DatabaseRule | undefined;
  const writes: string[] = [];
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });

  await page.route('**/__fixtures__/automation-button?property&interactions', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { code: 0, data } });

    if (path.endsWith('/mentionable-person')) return ok({ persons: [] });
    if (path === collection && request.method() === 'POST') {
      writes.push('create');
      await pending;
      saved = { ...request.postDataJSON(), revision: 1, status: 'active' };
      return ok(saved);
    }

    if (path === collection) return ok({ items: saved ? [saved] : [] });
    if (saved && path === collection + '/' + saved.id) {
      if (request.method() === 'PATCH') {
        writes.push('edit');
        expect(request.postDataJSON()).toEqual({ expected_revision: 1, name: 'Send final review' });
        saved = { ...saved, name: 'Send final review', revision: 2 };
      }

      return ok(saved);
    }

    return route.fulfill({ status: 404 });
  });
  await page.goto(new URL('/__fixtures__/automation-button?property&interactions', integrationsURL).href, {
    waitUntil: 'commit',
  });
  const property = page.getByRole('button', { name: 'Review property' });
  const dialog = page.getByRole('dialog');
  const field = (name: string) => page.getByLabel(name, { exact: true });

  await property.click({ timeout: 60_000 });
  await expect(field('Default automation')).toHaveValue('');
  await page.getByRole('button', { name: 'Create automation' }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(dialog.getByText(/When someone clicks Review/)).toBeVisible();
  await expect(field('When')).toHaveCount(0);
  await field('Name').fill('Request review');
  await field('Notification message').fill('Please review this item');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => writes).toEqual(['create']);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  finish();
  await expect(dialog).toHaveCount(0);
  expect(saved).toMatchObject({
    trigger: { type: 'button', field_id: 'review' },
    enabled: true,
    actions: [{ type: 'notify', notify_actor: true, message: 'Please review this item' }],
  });
  await property.click();
  await expect(field('Default automation')).toHaveValue(saved!.id);
  await expect(
    field('After this automation succeeds').getByRole('option', { name: 'Row created by a step' })
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit automation' }).click();
  await expect(field('Name')).toHaveValue('Request review');
  await field('Name').fill('Send final review');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await property.click();
  await expect(field('Default automation').locator('option:checked')).toHaveText('Send final review');
  expect(writes).toEqual(['create', 'edit']);
});

test('Button properties identify invalid input, clear errors as users edit and persist the corrected values', async ({
  page,
  integrationsURL,
}) => {
  await page.route('**/__fixtures__/automation-button?property&interactions', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHTML('automation-button') })
  );
  await page.route('**/api/**', (route) => route.fulfill({ json: { code: 0, data: { items: [] } } }));
  await page.goto(new URL('/__fixtures__/automation-button?property&interactions', integrationsURL).href, {
    waitUntil: 'commit',
  });
  const property = page.getByRole('button', { name: 'Review property' });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const label = page.getByLabel('Button label', { exact: true });
  const confirmation = page.getByLabel('Confirmation message', { exact: true });
  const url = page.getByLabel('Web address', { exact: true });

  await property.click({ timeout: 60_000 });
  await expect(save).toBeEnabled();
  await label.fill('a'.repeat(128));
  await label.press('End');
  await label.press('z');
  await expect(save).toBeDisabled();
  await expect(label).toHaveAccessibleDescription(/up to 128 characters/);
  await label.press('Backspace');
  await expect(label).toHaveAccessibleDescription('');
  await expect(save).toBeEnabled();
  await confirmation.fill('x'.repeat(257));
  await expect(save).toBeDisabled();
  await expect(confirmation).toHaveAccessibleDescription(/up to 256 characters/);
  await confirmation.fill('Send the updated report?');
  await page.getByLabel('After this automation succeeds').selectOption('url');
  await url.fill('file:///report');
  await expect(url).toHaveAccessibleDescription(/HTTP or HTTPS/);
  await expect(save).toBeDisabled();
  await url.fill('https://example.org/report');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await save.click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await property.click();
  await expect(label).toHaveValue('a'.repeat(128));
  await expect(confirmation).toHaveValue('Send the updated report?');
  await expect(url).toHaveValue('https://example.org/report');
});
