import { expect, type Page } from '@playwright/test';

import { archivePrompt, guide, type ButtonExample } from './automation-buttons';
import { scene } from './automation-walkthrough';
import { openPropertyMenu } from './formula-test-helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });

export async function createButtonRule(page: Page, example: ButtonExample) {
  await scene(page, example.id, 'Start with an unbound Button and three unchecked tasks.');
  await button(page, 'Automations').click();
  const dialog = page.getByRole('dialog', { name: 'Automations', exact: true });

  await dialog.getByRole('button', { name: 'New automation' }).click();
  await field(page, 'Name').fill(example.label);
  await field(page, 'When').selectOption('button');
  await field(page, 'Button').selectOption(example.ids.Action);
  await field(page, 'Action').selectOption('set_property');
  await field(page, 'Property').selectOption(example.ids.Complete);
  await field(page, 'Checked').check();
  await scene(page, example.id, 'Choose the Action Button as the trigger and check Complete on that row.');
  const [response] = await Promise.all([
    page.waitForResponse(
      (reply) => reply.request().method() === 'POST' && new URL(reply.url()).pathname === example.db + '/automation'
    ),
    dialog.getByRole('button', { name: 'Save', exact: true }).click(),
  ]);
  const result = await response.json();

  expect(result).toMatchObject({
    code: 0,
    data: {
      enabled: true,
      trigger: { type: 'button', field_id: example.ids.Action },
      actions: [{ type: 'set_property', field_id: example.ids.Complete, value: { kind: 'checkbox', value: true } }],
    },
  });
  example.rule = result.data.id;
  await expect(dialog.getByRole('button', { name: example.label, exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
}

export async function bindButton(page: Page, example: ButtonExample, kind?: 'created_row' | 'page' | 'url') {
  const { id, label, ids, rule } = example;

  if (kind) await scene(page, id, 'Edit the Action property to give every row the same Button default.');
  await openPropertyMenu(page, ids.Action);
  const input = (key: string) => field(page, key);

  await input('Button label').fill(label);
  await input('Default automation').selectOption(rule);
  if (kind === 'created_row') await input('Confirmation message').fill(archivePrompt);
  if (kind) await input('After this automation succeeds').selectOption(kind);
  if (kind === 'created_row') {
    await input('Action that creates the row').selectOption('0');
    await scene(page, id, 'Ask before archiving, then open the row created by Action 1.');
  } else if (kind === 'page') {
    await input('Page link or ID').fill(example.targetPage);
    await scene(page, id, 'Open the workspace checklist when the review request succeeds.');
  } else if (kind === 'url') {
    await input('Web address').fill(guide);
    await scene(page, id, 'Offer the review guide as an HTTPS link after success.');
  } else {
    await scene(page, id, 'Set Mark reviewed as the default automation for the Action column.');
  }

  await button(page, 'Save').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(input('Button label')).toBeHidden();
  await expect(example.trigger).toBeVisible();

  // The cell label is local. Wait until Cloud resolves this field on the selected row.
  await expect(async () => {
    expect(await example.binding()).toMatchObject({
      automation_id: rule,
      enabled: true,
      ...(kind && { has_open_target: true }),
      ...(kind === 'created_row' && { confirmation: archivePrompt }),
    });
  }).toPass({ timeout: 45_000 });
}
