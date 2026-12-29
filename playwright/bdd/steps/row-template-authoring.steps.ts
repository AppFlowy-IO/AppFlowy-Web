import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { getFieldIdByName } from '../../support/field-type-helpers';
import {
  createNamedGridDatabase,
  createRelationViaCreationDialog,
  getCurrentDatabaseInfo,
  getRelationCellRowIdsDirect,
} from '../../support/relation-test-helpers';
import { closeRowDetailWithEscape, openRowDetail } from '../../support/row-detail-helpers';
import { editTemplate } from '../../support/row-template-helpers';
import { body, closeEditor, modal, syncTemplates, templateProperty } from '../../support/row-template-repeat';
import { DatabaseGridSelectors } from '../../support/selectors';

const { Given, Then, When } = createBdd();
const editor = (page: Page) => page.getByTestId('database-template-editor');
const choices = (page: Page) => modal(page).getByTestId('blank-page-templates');

Given('a titled page with an empty body in a database without templates', async ({ page }) => {
  await createNamedGridDatabase(page, 'Editorial planning', ['Original page']);
  await openRowDetail(page);
  await expect(choices(page).getByRole('button')).toHaveCount(1);
  await modal(page).getByTestId('row-detail-more-actions').click();
  await expect(page.getByTestId('row-detail-duplicate')).toBeVisible();
  await expect(page.getByTestId('apply-template')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('row-detail-duplicate')).toHaveCount(0);
});

async function startTemplate(page: Page, name: string) {
  await choices(page).getByRole('button', { name: 'New template', exact: true }).click();
  const draft = editor(page);

  const title = draft.getByTestId('row-title-input');

  await expect(draft.getByTestId('database-template-editor-banner')).toContainText('Editorial planning');
  await expect(title).toHaveCSS('font-size', '28px');
  await expect(title).toHaveCSS('font-weight', '600');
  await expect(title).toHaveCSS('line-height', '40px');
  await title.fill(name);
}

When('I start a new template called {string} from the blank page', async ({ page }, name: string) => {
  await startTemplate(page, name);
});

When('I create {string} with {string} from the blank page', async ({ page }, name: string, text: string) => {
  await startTemplate(page, name);
  // The original row and the template both have Slate editors. Type only in the draft.
  await editor(page).getByTestId('editor-content').locator('[data-block-type="paragraph"]').first().click();
  await page.keyboard.type(text, { delay: 30 });
  await expect(editor(page).getByTestId('editor-content')).toContainText(text);
  await editor(page).getByTestId('database-template-editor-close').click();
  await expect(editor(page)).toHaveCount(0);
});

Then('the page is unchanged and offers {string} and New template', async ({ page }, name: string) => {
  await expect(modal(page).getByTestId('row-title-input')).toHaveText('Original page');
  await expect(body(page)).toBeVisible();
  await expect(choices(page).getByRole('button', { name: 'Apply ' + name, exact: true })).toBeVisible();
  await expect(choices(page).getByTestId('blank-page-new-template')).toBeVisible();
});

When(
  'I add a {string} text property with {string} in the template editor',
  async ({ page }, name: string, value: string) => {
    const draft = editor(page);

    await draft.getByTestId('template-new-property').click();
    const input = page.getByTestId('property-name-input');

    await input.fill(name);
    await input.press('Enter');
    await templateProperty(draft, name).getByText('Empty', { exact: true }).click();
    await page.keyboard.type(value);
    await page.keyboard.press('Enter');
    await expect(draft.getByText(value, { exact: true })).toBeVisible();
  }
);

When('I add a relation to This row in the template editor', async ({ page }) => {
  const { databaseId } = await getCurrentDatabaseInfo(page);
  const draft = editor(page);

  await createRelationViaCreationDialog(
    page,
    { fieldName: 'Related task', relatedDatabaseId: databaseId, relatedDatabaseName: 'Editorial planning' },
    draft.getByTestId('template-new-property')
  );
  await templateProperty(draft, 'Related task').getByText('Empty', { exact: true }).click();
  await page.getByTestId('template-mention-@this_page').click();
  await expect(draft.locator('[data-template-token="@this_page"]')).toHaveText('This row');
});

Then('the new fields are empty on the original row', async ({ page }) => {
  await expect(modal(page).getByText('Add Team', { exact: true })).toBeVisible();
  await expect(modal(page).getByText('Add Related task', { exact: true })).toBeVisible();
  await closeRowDetailWithEscape(page);
});

When('I reload the grid and reopen the {string} template', async ({ page }, name: string) => {
  await syncTemplates(page);
  await page.reload();
  await expect(DatabaseGridSelectors.grid(page)).toBeVisible({ timeout: 30000 });
  await editTemplate(page, name);
});

Then('the template still has {string} and a relation to This row', async ({ page }, value: string) => {
  await expect(editor(page).getByText(value, { exact: true })).toBeVisible();
  await expect(editor(page).locator('[data-template-token="@this_page"]')).toHaveText('This row');
  await closeEditor(page);
});

Then('only the new row has {string} and a link to itself', async ({ page }, value: string) => {
  const { rowIds } = await getCurrentDatabaseInfo(page);
  const team = await getFieldIdByName(page, 'Team');
  const related = await getFieldIdByName(page, 'Related task');
  const created = rowIds[rowIds.length - 1];

  await expect(page.getByTestId(`grid-cell-${created}-${team}`)).toHaveText(value);
  await expect(page.getByTestId(`grid-cell-${created}-${related}`)).toContainText('Project review');
  await expect.poll(() => getRelationCellRowIdsDirect(page, related, created)).toEqual([created]);
  await expect(page.getByTestId(`grid-cell-${rowIds[0]}-${team}`)).toHaveText('');
  expect(await getRelationCellRowIdsDirect(page, related, rowIds[0])).toEqual([]);
});

When(
  'I type {string} into a new text property and close with {string} without leaving the field',
  async ({ page }, value: string, dismissal: string) => {
    const draft = await editTemplate(page, 'Weekly review');

    await draft.getByTestId('template-new-property').click();
    const input = page.getByTestId('property-name-input');

    await input.fill('Team');
    await input.press('Enter');
    const property = templateProperty(draft, 'Team');

    await property.getByText('Empty', { exact: true }).click();
    await page.keyboard.type(value);
    await expect(property.locator('textarea:visible')).toBeFocused();
    if (dismissal === 'backdrop') await page.mouse.click(10, 10);
    else await page.keyboard.press('Escape');
    await expect(draft).toHaveCount(0);
  }
);

Then('the reopened template has {string} in its Team property', async ({ page }, value: string) => {
  await expect(templateProperty(editor(page), 'Team').getByText(value, { exact: true })).toBeVisible();
  await closeEditor(page);
});
