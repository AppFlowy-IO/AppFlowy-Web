import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { apiGet, browserAccessToken } from '../../support/dashboard-shared-helpers';
import { createDatabaseView } from '../../support/database-ui-helpers';
import { getPrimaryFieldId, typeTextIntoCell } from '../../support/field-type-helpers';
import { addInputField, renameField, revealColumn } from '../../support/formula-test-helpers';
import { getVisibleDataRowIds } from '../../support/row-detail-helpers';
import { DatabaseGridSelectors } from '../../support/selectors';
import { generateRandomEmail } from '../../support/test-config';

const { Given, When, Then } = createBdd();

interface Contacts {
  email: string;
  rows: string[];
  phone: string;
  numbers: string[];
  state: string;
  followUp: string;
  rules: { url: string; target: string }[];
}

const grids = new WeakMap<Page, Contacts>();

function contacts(page: Page) {
  const grid = grids.get(page);

  if (!grid) throw new Error('Missing contacts grid');
  return grid;
}

Given('a contact grid with Phone, State and Follow-up properties', async ({ page, request }) => {
  const email = generateRandomEmail();

  await signInAndWaitForApp(page, request, email, 0);
  await createDatabaseView(page, 'Grid', 0);
  await expect(DatabaseGridSelectors.dataRows(page)).toHaveCount(3);
  const rows = await getVisibleDataRowIds(page);
  const phone = await getPrimaryFieldId(page);

  await renameField(page, phone, 'Phone');
  const state = await addInputField(page, 'State', 'Text');
  const followUp = await addInputField(page, 'Follow-up', 'Text');

  await typeTextIntoCell(page, state, 0, 'Delaware');
  grids.set(page, { email, rows, phone, numbers: ['', '', ''], state, followUp, rules: [] });
});

async function createRule(
  page: Page,
  name: string,
  trigger: [string, string, string],
  change: [string, string],
  target: string
) {
  await page.getByRole('button', { name: 'Automations', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Automations', exact: true });
  const field = (label: string) => dialog.getByLabel(label, { exact: true });

  await dialog.getByRole('button', { name: 'New automation' }).click();
  await field('Name').fill(name);
  await field('When').selectOption('row_events');
  await field('When').nth(1).selectOption('property_edited');
  await field('Property').selectOption(trigger[0]);
  await field('Operation').selectOption({ label: trigger[1] });
  await field('Value').fill(trigger[2]);
  await field('Action').selectOption('set_property');
  const action = dialog.getByRole('group', { name: 'Action 1' });

  await action.getByLabel('Property', { exact: true }).selectOption(change[0]);
  await action.getByLabel('Value', { exact: true }).fill(change[1]);
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/automation')),
    dialog.getByRole('button', { name: 'Save', exact: true }).click(),
  ]);
  const result = await response.json();

  expect(result).toMatchObject({ code: 0, data: { name, enabled: true } });
  await expect(dialog.getByRole('button', { name, exact: true })).toBeVisible();
  const url = new URL(response.url()).pathname + '/' + result.data.id;

  contacts(page).rules.push({ url, target });
  await waitForRule(page, url, 'active');
}

async function waitForRule(page: Page, url: string, status: 'disabled' | 'active') {
  const dialog = page.getByRole('dialog', { name: 'Automations', exact: true });

  // A new or resumed rule needs a baseline before the next human edit can be observed.
  const token = await browserAccessToken(page);

  await expect
    .poll(
      async () => {
        const rule = await apiGet<{ status: string }>(page.request, token, url);

        return rule.status;
      },
      { timeout: 45_000 }
    )
    .toBe(status);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
}

Given('I create a rule that requests review when State is New Jersey', async ({ page }) => {
  const { state, followUp, rows } = contacts(page);

  await createRule(page, 'Review state changes', [state, 'Is', 'New Jersey'], [followUp, 'Review'], rows[2]);
});

Given('I create a rule that sets State to New Jersey when Phone starts with 732', async ({ page }) => {
  const { phone, state, rows } = contacts(page);

  await createRule(page, 'Route contacts', [phone, 'Starts with', '732'], [state, 'New Jersey'], rows[1]);
});

for (const command of ['pause', 'resume']) {
  When(`I ${command} the routing rule`, async ({ page }) => {
    const { url } = contacts(page).rules[0];
    const enabled = command === 'resume';
    const dialog = page.getByRole('dialog', { name: 'Automations', exact: true });
    const rule = dialog.getByRole('button', { name: 'Route contacts', exact: true });

    await page.getByRole('button', { name: 'Automations', exact: true }).click();
    await rule.click();
    const checkbox = dialog.getByRole('checkbox', { name: 'Enabled' });

    await expect(checkbox).toBeChecked({ checked: !enabled });
    await checkbox.setChecked(enabled);
    const [response] = await Promise.all([
      page.waitForResponse((res) => res.request().method() === 'PATCH' && new URL(res.url()).pathname === url),
      dialog.getByRole('button', { name: 'Save', exact: true }).click(),
    ]);

    expect(await response.json()).toMatchObject({ code: 0, data: { enabled } });
    await expect(rule).toBeVisible();
    await waitForRule(page, url, enabled ? 'active' : 'disabled');
  });
}

for (const [index, ordinal] of ['first', 'second'].entries()) {
  When(`I enter {string} for the ${ordinal} contact`, async ({ page }, number: string) => {
    const { phone, numbers } = contacts(page);

    await typeTextIntoCell(page, phone, index, number);
    numbers[index] = number;
  });
}

async function expectColumn(page: Page, field: string, values: string[]) {
  await revealColumn(page, field);
  await expect(DatabaseGridSelectors.dataRowCellsForField(page, field)).toHaveText(values, { timeout: 45_000 });
}

Then('the second contact gets New Jersey and the first keeps Delaware', async ({ page }) => {
  await expectColumn(page, contacts(page).state, ['Delaware', 'New Jersey', '']);
});

When("I set the third contact's State to New Jersey myself", async ({ page }) => {
  const { state, followUp } = contacts(page);

  await typeTextIntoCell(page, state, 2, 'New Jersey');
  // Let a later human edit prove the downstream rule is active before checking the non-event.
  await expectColumn(page, followUp, ['', '', 'Review']);
});

async function verifyContacts(
  page: Page,
  browser: Browser,
  request: APIRequestContext,
  states: string[],
  reviews: string[]
) {
  const { state, followUp, phone, numbers, email, rows } = contacts(page);
  const fresh = await browser.newPage();

  try {
    await signInAndWaitForApp(fresh, request, email, 0);
    await fresh.goto(page.url());
    await expect(DatabaseGridSelectors.dataRows(fresh)).toHaveCount(3);
    expect(await getVisibleDataRowIds(fresh)).toEqual(rows);
    await expectColumn(fresh, phone, numbers);
    await expectColumn(fresh, state, states);
    await expectColumn(fresh, followUp, reviews);
  } finally {
    await fresh.close();
  }
}

Then('a fresh browser shows only the third contact needs review', async ({ page, browser, request }) => {
  await verifyContacts(page, browser, request, ['Delaware', 'New Jersey', 'New Jersey'], ['', '', 'Review']);
});

Then(
  'a fresh browser shows the new phone number but the first contact still has Delaware',
  async ({ page, browser, request }) => {
    // Prove the edit reached Cloud while the rule was disabled before enabling it again.
    await verifyContacts(page, browser, request, ['Delaware', '', ''], ['', '', '']);
  }
);

Then('each contact automation has exactly one successful run on its intended row', async ({ page, request }) => {
  const token = await browserAccessToken(page);

  await Promise.all(
    contacts(page).rules.map(async ({ url, target }) => {
      const history = await apiGet<{ items: unknown[] }>(request, token, url + '/runs');

      expect(history.items).toEqual([expect.objectContaining({ row_id: target, status: 'succeeded' })]);
    })
  );
});
