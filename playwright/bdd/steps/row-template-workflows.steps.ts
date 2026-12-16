import { readFileSync } from 'node:fs';

import { expect, type BrowserContext, type Page, type Locator } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { YjsEditorKey, type YDatabaseRow } from '../../../src/application/types';
import { waitForGridReady } from '../../support/database-ui-helpers';
import { databaseBlocks, insertInlineGridViaSlash } from '../../support/duplicate-test-helpers';
import { createNamedGridDatabase, getCurrentDatabaseInfo } from '../../support/relation-test-helpers';
import { closeRowDetailWithEscape, openRowDetail, typeInRowDocument } from '../../support/row-detail-helpers';
import {
  addDatabaseView,
  editTemplate,
  expectDatabaseBlockViews,
  openTemplateActions,
  openTemplateMenu,
} from '../../support/row-template-helpers';
import {
  action,
  body,
  chooseTemplateOption,
  closeEditor,
  createNestedTemplate,
  dynamicFields,
  frequency,
  modal,
  openMenu,
  projection,
  repeat,
  repeatLayout,
  saveRepeat,
  scheduleUrl,
  setDynamicFields,
  syncTemplates,
  templateKeys,
  withTemplatePeer,
} from '../../support/row-template-repeat';
import { DatabaseGridSelectors } from '../../support/selectors';

import type { DatabaseTestWindow } from '../../../src/components/database/database-test-context';

const { Given, When, Then } = createBdd();

Given(
  'I have a grid with a template called {string} containing {string}',
  async ({ page }, name: string, text: string) => {
    await createNamedGridDatabase(page, 'Editorial planning', ['Original page']);
    await openMenu(page);
    await page.getByTestId('database-template-create').click();
    const editor = page.getByTestId('database-template-editor');

    await expect(editor.getByTestId('row-title-input')).toBeVisible({ timeout: 20000 });
    await editor.getByTestId('row-title-input').fill(name);
    await typeInRowDocument(page, text);
    await expect(editor.getByTestId('editor-content')).toContainText(text);
    await closeEditor(page);
  }
);

const suggestions = (page: Page) => modal(page).getByTestId('blank-page-templates');

When('I open a page with a title and an empty body', async ({ page }) => {
  await openRowDetail(page);
  const choices = suggestions(page);

  await expect(choices.getByText('Choose a template', { exact: true })).toBeVisible();
  await expect(choices.getByRole('button', { name: 'Apply Weekly review' })).toHaveCSS('height', '32px');
  await expect(choices.getByTestId('blank-page-new-template')).toBeInViewport({ ratio: 1 });
  await expect(body(page)).toBeVisible();
});

When('I choose {string} from the suggestions on the page', async ({ page }, name: string) => {
  await suggestions(page)
    .getByRole('button', { name: 'Apply ' + name, exact: true })
    .click();
  await expect(page.getByTestId('apply-template-source')).toHaveCount(0);
});

Then('the template suggestions disappear', async ({ page }) => {
  await expect(suggestions(page)).toHaveCount(0);
  await expect(modal(page).getByTestId('apply-template')).toBeVisible();
});

When('I write my own notes instead of choosing a template', async ({ page }) => {
  await typeInRowDocument(page, 'My own notes');
  await expect(body(page)).toContainText('My own notes');
});

When('I add {string} to the new content', async ({ page }, text: string) => {
  await body(page).getByText('Priorities', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type(text);
  await expect(body(page)).toContainText(text);
  await closeRowDetailWithEscape(page);
});

When('I duplicate {string} and rename the copy to {string}', async ({ page }, original: string, name: string) => {
  await openTemplateActions(page, original);
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  const editor = await editTemplate(page, original + ' (Copy)');

  await expect(editor.getByTestId('database-template-editor-banner')).toContainText('Editorial planning');
  await expect(editor.getByTestId('row-title-input')).toHaveValue(original + ' (Copy)');
  await expect(editor.getByTestId('editor-content')).toContainText('Priorities');
  await editor.getByTestId('row-title-input').fill(name);
  await closeEditor(page);
});

When('I rename the template to {string}', async ({ page }, name: string) => {
  const editor = await editTemplate(page, 'Weekly review');

  await editor.getByTestId('row-title-input').fill(name);
  await closeEditor(page);
});

Then('keyboard focus reveals the full template name until I move to its actions', async ({ page }) => {
  await page.getByTestId('database-template-menu-trigger').press('ArrowDown');
  const row = page.getByTestId('database-template-list').getByRole('menuitem').first();

  await expect(row).toBeFocused();
  const name = await row.innerText();
  const hint = page.getByRole('tooltip');

  await expect(hint).toHaveText(name);
  await expect(hint.locator('..')).toHaveCSS('word-break', 'normal');
  await expect(hint.locator('..')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Actions for ' + name })).toBeFocused();
  await expect(hint).toBeHidden();
});

When('I delete the {string} template from its menu', async ({ page }, name: string) => {
  await openTemplateActions(page, name);
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete template?' });

  await expect(dialog).toContainText(name);
  await expect(dialog.getByRole('heading')).toHaveCSS('font-size', '16px');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  const viewport = page.viewportSize();
  const confirm = dialog.getByRole('button', { name: 'Delete', exact: true });

  if (viewport) {
    await page.setViewportSize({ width: 320, height: 460 });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await page.setViewportSize(viewport);
  }

  await confirm.click();
  await expect(page.getByTestId('database-template-delete-dialog')).toBeHidden();
  const menu = await openTemplateMenu(page);

  await expect(menu.getByText(name, { exact: true })).toHaveCount(0);
  await expect(menu.getByText('Weekly review', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
});

Then('the original template still contains only {string}', async ({ page }, text: string) => {
  const editor = await editTemplate(page, 'Weekly review');

  await expect(editor.getByTestId('editor-content')).toHaveText(text);
  await closeEditor(page);
});

const applyDialog = (page: Page) => page.getByRole('dialog', { name: 'Apply template', exact: true });
const replaceWarning = (page: Page) => page.getByRole('alertdialog', { name: 'Replace this page’s content?' });
const propertiesWarning = 'Saved properties include the title. Matching values on this row will be overwritten.';

async function openApplyDialog(page: Page) {
  await modal(page).getByTestId('apply-template').click();
  const dialog = applyDialog(page);

  await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();
  return dialog;
}

async function appendTemplate(page: Page) {
  const dialog = await openApplyDialog(page);
  const append = dialog.getByTestId('confirm-apply-template');

  await expect(append).toHaveAccessibleName('Append content');
  await expect(dialog.getByRole('button', { name: 'Replace content' })).toBeEnabled();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await expect(dialog.getByRole('radio')).toHaveCount(0);
  const actions = [
    dialog.getByRole('button', { name: 'Replace content' }),
    dialog.getByRole('button', { name: 'Cancel' }),
    append,
  ];
  const viewport = page.viewportSize();

  if (viewport && viewport.width >= 640) {
    // Measure the whole row in one frame while the dialog is animating.
    const bounds = await actions[0]
      .or(actions[1])
      .or(actions[2])
      .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().toJSON()));

    expect(bounds).toHaveLength(3);
    expect(bounds[1].y).toBe(bounds[0].y);
    expect(bounds[2].y).toBe(bounds[0].y);
    expect(bounds[0].right).toBeLessThan(bounds[1].left);
    expect(bounds[1].right).toBeLessThan(bounds[2].left);
  }

  await append.click();
}

When('I open an existing row and insert the template content', async ({ page }) => {
  await openRowDetail(page);
  const dialog = await openApplyDialog(page);
  const insert = dialog.getByTestId('confirm-apply-template');

  await expect(insert).toHaveAccessibleName('Insert content');
  await expect(dialog.getByRole('button', { name: 'Replace content' })).toHaveCount(0);
  await insert.click();
});

Then('the page contains {string} and retains its title', async ({ page }, text: string) => {
  await expect(body(page)).toContainText(text);
  await expect(modal(page).getByTestId('row-title-input')).toHaveText('Original page');
});

When('I append the template to the same page', async ({ page }) => {
  await appendTemplate(page);
});

Then('I see two copies of the template content', async ({ page }) => {
  await expect(body(page).getByText('Priorities', { exact: true })).toHaveCount(2);
});

When('I choose to replace the page and include the template properties', async ({ page }) => {
  const dialog = await openApplyDialog(page);
  const properties = dialog.getByRole('checkbox', { name: 'Apply saved properties', exact: true });

  await expect(properties).not.toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Apply icon and cover', exact: true })).not.toBeChecked();
  await expect(dialog.getByText(propertiesWarning)).toHaveCount(0);
  await properties.check();
  await expect(dialog.getByText(propertiesWarning)).toBeVisible();
  await expect(properties).toHaveAccessibleDescription(propertiesWarning);
  await dialog.getByRole('button', { name: 'Replace content' }).press('Enter');
});

When('I cancel replacement with the keyboard', async ({ page }) => {
  const warning = replaceWarning(page);

  await expect(warning.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(warning.getByRole('button', { name: 'Close' })).toBeVisible();
  await page.keyboard.press('Enter');
});

Then('focus returns to Replace content with my page and choices intact', async ({ page }) => {
  const dialog = applyDialog(page);

  await expect(dialog.getByRole('button', { name: 'Replace content' })).toBeFocused();
  await expect(dialog.getByRole('checkbox', { name: 'Apply saved properties', exact: true })).toBeChecked();
  await expect(dialog.getByText(propertiesWarning)).toBeVisible();
  await expect(body(page).getByText('Priorities', { exact: true })).toHaveCount(2);
  await expect(modal(page).getByTestId('row-title-input')).toHaveText('Original page');
});

When('I press Replace content again', async ({ page }) => {
  await page.keyboard.press('Enter');
});

Then('the existing blocks remain until I confirm replacement', async ({ page }) => {
  await expect(replaceWarning(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(body(page).getByText('Priorities', { exact: true })).toHaveCount(2);
});

When('I confirm replacement', async ({ page }) => {
  await replaceWarning(page).getByRole('button', { name: 'Replace content', exact: true }).click();
});

Then('the page has one copy of the content and the template title', async ({ page }) => {
  await expect(body(page).getByText('Priorities', { exact: true })).toHaveCount(1);
  await expect(modal(page).getByTestId('row-title-input')).toHaveText('Weekly review');
});

When('I use the keyboard to turn on text mentions in the title', async ({ page }) => {
  await action(page, 'edit');
  const title = page.getByTestId('database-template-editor').getByTestId('row-title-input');

  await title.fill('Planning @');
  const list = page.getByRole('listbox', { name: 'When duplicated' });

  await expect(list).toBeVisible();
  await page.keyboard.press('ArrowDown');
  const active = list.getByRole('option', { selected: true });

  await expect(active).toContainText('Now');
  await expect(title).toHaveAttribute('aria-activedescendant', (await active.getAttribute('id'))!);
  await page.keyboard.press('Tab');
  const preference = page.getByRole('checkbox', { name: 'Resolve text mentions when duplicated' });

  await expect(preference).toBeFocused();
  await expect(preference).not.toBeChecked();
  await page.keyboard.press('Space');
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('Planning ');
  await page.keyboard.type('notes');
  await expect(title).toHaveValue('Planning notes');
  await closeEditor(page);
});

Then('the preference stays on after reopening and Escape leaves my title intact', async ({ page }) => {
  await action(page, 'edit');
  const title = page.getByTestId('database-template-editor').getByTestId('row-title-input');

  await expect(title).toHaveValue('Planning notes');
  await title.press('End');
  await page.keyboard.type(' @');
  const preference = page.getByRole('checkbox', { name: 'Resolve text mentions when duplicated' });

  await expect(preference).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(preference).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(preference).toHaveCount(0);
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('Planning notes @');
  await closeEditor(page);
});

When('I dismiss the @ menu after typing a date in the template title', async ({ page }) => {
  await action(page, 'edit');
  const title = page.getByTestId('database-template-editor').getByTestId('row-title-input');

  await title.fill('Literal @today');
  await expect(page.getByTestId('template-mention-@today')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('template-mention-@today')).toHaveCount(0);
  await expect(title).toBeFocused();
  await closeEditor(page);
});

Then('the new title keeps the literal date token', async ({ page }) => {
  await expect(modal(page).getByTestId('row-title-input')).toHaveText('Literal @today');
});

When('I use @ in the template title and page to insert the date and creator', async ({ page }) => {
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');

  await expect(editor.getByTestId('template-variables')).toHaveCount(0);
  const title = editor.getByTestId('row-title-input');

  await title.fill('Planning ');
  await page.keyboard.type('@tod');
  await expect(page.getByTestId('template-mention-@today')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(title).toHaveValue('Planning @today');
  await editor.getByTestId('editor-content').getByText('Priorities').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(editor.getByTestId('editor-content').getByText('Priorities', { exact: true })).toBeVisible();
  await page.keyboard.type('@');
  await page.getByTestId('template-mention-@today').click();
  await expect(editor.locator('.mention')).toContainText('@today');
  await page.keyboard.type(' @me');
  await expect(page.getByTestId('template-mention-@me')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(editor.locator('.mention').last()).toContainText('@me');
  await expect(editor.getByTestId('editor-content').getByText('Priorities', { exact: true })).toBeVisible();
  await closeEditor(page);
});

When('I set it as the default for this view', async ({ page }) => {
  await action(page, 'view-default');
  await openMenu(page);
  await expect(page.getByTestId('database-template-list')).toContainText('View default');
  await page.keyboard.press('Escape');
});

When('I create a row with the main New button', async ({ page }) => {
  await page.getByTestId('database-new-row-button').click();
  await expect(modal(page)).toBeVisible({ timeout: 20000 });
});

Then("the new row shows today's date and resolved date and creator mentions", async ({ page }) => {
  const today = await page.evaluate(() => new Date().toLocaleDateString('sv-SE'));

  await expect(modal(page).getByTestId('row-title-input')).toHaveText('Planning ' + today);
  const mentions = body(page).locator('.mention');

  await expect(mentions).toHaveCount(2);
  await expect(mentions.last()).not.toContainText('@me');
  await expect(mentions.last()).not.toBeEmpty();
  const mention = mentions.first();

  await expect(mention).toBeVisible();
  await expect(mention).not.toContainText('@today');
  await expect(mention).not.toBeEmpty();
});

When('I open Repeat in a narrow window in dark mode', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-dark-mode', 'true');
  await action(page, 'repeat');
  await expect(frequency(page)).toBeEnabled();
  await page.setViewportSize({ width: 360, height: 800 });
});

Then('the controls stay in place across presets, custom edits and validation', async ({ page }) => {
  const dialog = repeat(page);
  const interval = dialog.getByRole('spinbutton');
  const start = dialog.getByTestId('template-repeat-start');
  const unit = dialog.getByTestId('template-repeat-custom-unit');
  const layout = await repeatLayout(page);

  await expect(start).toBeDisabled();
  await frequency(page).press('Enter');
  const current = page.getByRole('menuitemradio', { checked: true });

  await expect(current).toHaveText('Does not repeat');
  await expect(current).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(frequency(page)).toBeFocused();
  await expect(frequency(page)).not.toHaveCSS('box-shadow', 'none');
  await frequency(page).press('ArrowDown');
  await expect(current).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('menuitemradio')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(frequency(page)).toHaveAttribute('data-value', '');
  for (const choice of ['daily', 'weekly', 'monthly', 'yearly']) {
    await chooseTemplateOption(frequency(page), choice);
    await expect(unit).toBeDisabled();
    await expect(unit).toHaveAttribute('data-value', choice);
    await expect(interval).toBeDisabled();
    await expect(start).toBeEnabled();
    expect(await repeatLayout(page)).toEqual(layout);
  }

  await chooseTemplateOption(frequency(page), 'custom');
  await chooseTemplateOption(unit, 'monthly');
  await start.clear();
  await expect(start).toHaveAttribute('aria-invalid', 'true');
  expect(await repeatLayout(page)).toEqual(layout);
  await start.fill('2099-03-04T16:00');
  await interval.fill('2');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  expect(await repeatLayout(page)).toEqual(layout);
});

Then('I can still reach Save and Cancel in a short window', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 460 });
  const dialog = repeat(page);
  const save = dialog.getByRole('button', { name: 'Save' });
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  const zone = dialog.getByTestId('template-repeat-zone');

  await expect(save).toBeInViewport({ ratio: 1 });
  const position = await save.boundingBox();

  const outline = await zone.evaluate((field) => getComputedStyle(field).outlineColor);

  await zone.click();
  await zone.fill('Invalid');
  await expect(zone).toBeFocused();
  await expect(zone).toHaveAttribute('aria-invalid', 'true');
  await expect(zone).toHaveCSS('outline-color', outline);
  const { border, ring } = await zone.evaluate((field) => {
    const style = getComputedStyle(field);

    return { border: style.borderColor, ring: style.boxShadow };
  });

  expect(ring).toContain(border);
  await expect(save).toBeDisabled();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  expect(await save.boundingBox()).toEqual(position);
  await zone.fill('UTC');
  await expect(save).toBeEnabled();
  expect(await save.boundingBox()).toEqual(position);
  await cancel.click();
  await expect(dialog).toBeHidden();
});

When('I schedule the template every two weeks in Paris', async ({ page }) => {
  await action(page, 'repeat');
  await expect(frequency(page)).toBeEnabled();
  const layout = await repeatLayout(page);

  await chooseTemplateOption(frequency(page), 'weekly');
  expect(await repeatLayout(page)).toEqual(layout);
  await chooseTemplateOption(frequency(page), 'custom');
  await chooseTemplateOption(page.getByTestId('template-repeat-custom-unit'), 'weekly');
  expect(await repeatLayout(page)).toEqual(layout);
  const dialog = repeat(page);
  const interval = dialog.getByRole('spinbutton');
  const zone = dialog.getByTestId('template-repeat-zone');

  await interval.clear();
  expect(await repeatLayout(page)).toEqual(layout);
  await interval.pressSequentially('366');
  await zone.fill('Not/AZone');
  await expect(interval).toHaveAccessibleDescription('Enter a whole number from 1 to 365.');
  await expect(zone).toHaveAccessibleDescription('Select a time zone such as Europe/Paris.');
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(await repeatLayout(page)).toEqual(layout);
  await interval.fill('2');
  await page.getByTestId('template-repeat-start').fill('2099-02-03T09:30');
  await page.getByTestId('template-repeat-zone').fill('Europe/Paris');
  expect(await repeatLayout(page)).toEqual(layout);
  await saveRepeat(page);
});

Then('reopening Repeat shows the saved rule', async ({ page }) => {
  await action(page, 'repeat');
  await expect(frequency(page)).toHaveAttribute('data-value', 'custom');
  await expect(page.getByTestId('template-repeat-custom-unit')).toHaveAttribute('data-value', 'weekly');
  await expect(repeat(page).getByRole('spinbutton')).toHaveValue('2');
  await expect(page.getByTestId('template-repeat-start')).toHaveValue('2099-02-03T09:30');
  await expect(page.getByTestId('template-repeat-zone')).toHaveValue('Europe/Paris');
});

When('I turn off Repeat', async ({ page }) => {
  await expect(frequency(page)).toBeEnabled();
  const layout = await repeatLayout(page);

  await chooseTemplateOption(frequency(page), '');
  expect(await repeatLayout(page)).toEqual(layout);
  await saveRepeat(page);
});

Then('the schedule is cleared', async ({ page }) => {
  await action(page, 'repeat');
  await expect(frequency(page)).toBeEnabled();
  await expect(frequency(page)).toHaveAttribute('data-value', '');
});

When('I set the same template as both the database and view default', async ({ page }) => {
  await action(page, 'default');
  await action(page, 'view-default');
});

Then('keyboard focus distinguishes row creation from template settings', async ({ page }) => {
  await page.getByTestId('database-template-menu-trigger').press('ArrowDown');
  const menu = page.getByTestId('database-template-menu');
  const row = menu.getByTestId('database-template-list').getByRole('menuitem').first();
  const actions = menu.getByRole('menuitem', { name: 'Actions for Weekly review' });

  const title = row.getByText('Weekly review', { exact: true });
  const databaseDefault = row.getByText('Database default', { exact: true });
  const viewDefault = row.getByText('View default', { exact: true });

  await expect(menu).toHaveCSS('opacity', '1');
  await expect(title).toBeVisible();
  await expect(databaseDefault).toHaveCSS('font-size', '12px');
  await expect(viewDefault).toHaveCSS('font-size', '12px');
  await expect(row).toBeFocused();
  await expect(row).toHaveCSS('box-shadow', /inset.*2px|2px.*inset/);
  await page.keyboard.press('ArrowDown');
  await expect(actions).toBeFocused();
  await expect(actions).toHaveCSS('box-shadow', /inset.*2px|2px.*inset/);
  await page.keyboard.press('ArrowRight');
  const submenu = page.getByRole('menu', { name: 'Actions for Weekly review' });

  await expect(submenu.getByRole('menuitem', { name: 'Repeat', exact: true })).toBeFocused();
  // Radix focuses Repeat before the submenu finishes animating over the parent.
  // Verify the final layout without moving the pointer and stealing focus.
  await expect(submenu).toHaveCSS('opacity', '1');
  for (const label of [title, databaseDefault, viewDefault]) {
    const uncovered = await label.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();

      return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });

    expect(uncovered).toBe(true);
  }

  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Use database default', exact: true })).toBeFocused();
  await expect(page.getByRole('menuitem', { name: 'Clear database default' })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(actions).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByTestId('database-template-empty-row')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByTestId('database-template-empty-default')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

Then('I can start blank in this view without losing the database default', async ({ page }) => {
  await openMenu(page);
  await page.getByTestId('database-template-empty-default').click();
  await openMenu(page);
  await expect(page.getByTestId('database-template-empty-row')).toContainText('View default');
  await expect(page.getByTestId('database-template-list')).toContainText('Database default');
  await page.getByTestId('database-template-empty-default').click();
  await openMenu(page);
  await expect(page.getByTestId('database-template-menu')).not.toContainText('View default');
  await expect(page.getByTestId('database-template-list')).toContainText('Database default');
});

When('I insert a date and then move to another paragraph to insert the creator', async ({ page }) => {
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');
  const doc = editor.getByTestId('editor-content');

  await doc.getByText('Priorities').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Assigned to');
  for (const [text, token] of [
    ['Priorities', '@today'],
    ['Assigned to', '@me'],
  ]) {
    await doc.getByText(text).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' @');
    await page.getByTestId('template-mention-' + token).click();
    const paragraph = doc.getByText(text).locator('xpath=ancestor::*[@data-block-id][1]');

    await expect(paragraph.locator('.mention')).toHaveText([token]);
  }

  await editor.getByTestId('database-template-editor-close').click();
  await expect(editor).toHaveCount(0);
});

Then('each paragraph keeps its own mention after reopening', async ({ page }) => {
  await action(page, 'edit');
  const doc = page.getByTestId('database-template-editor').getByTestId('editor-content');

  for (const [text, token] of [
    ['Priorities', '@today'],
    ['Assigned to', '@me'],
  ]) {
    const paragraph = doc.getByText(text).locator('xpath=ancestor::*[@data-block-id][1]');

    await expect(paragraph.locator('.mention')).toHaveText([token]);
  }
});

Given('this server has no template schedule endpoint', async ({ page }) => {
  await page.route(scheduleUrl, (route) => route.fulfill({ status: 404, body: '' }));
});

When('I open Repeat for the template', async ({ page }) => {
  await action(page, 'repeat');
});

Then('I see that Repeat needs a newer server', async ({ page }) => {
  await expect(repeat(page).getByRole('alert')).toContainText('does not support repeating templates');
  await expect(repeat(page).getByRole('button', { name: 'Retry' })).toHaveCount(0);
  await repeat(page).getByRole('button', { name: 'Cancel' }).click();
});

Then('I can still create a row from the template', async ({ page }) => {
  await openMenu(page);
  await page.getByTestId('database-template-list').getByText('Weekly review').click();
  await expect(body(page)).toContainText('Priorities', { timeout: 20000 });
});

When('I schedule the template to run this minute', async ({ page }) => {
  await action(page, 'repeat');
  await chooseTemplateOption(frequency(page), 'weekly');
  await page.getByTestId('template-repeat-zone').fill('UTC');
  // Allow the save to cross a minute boundary without missing the first tick.
  const start = new Date(Date.now() + 15000).toISOString().slice(0, 16);

  await page.getByTestId('template-repeat-start').fill(start);
  await saveRepeat(page);
});

Then('Cloud creates exactly one new row with the saved template title and body', async ({ page }) => {
  const generated = DatabaseGridSelectors.dataRows(page).filter({ hasText: 'Weekly review' });

  await expect(generated).toHaveCount(1, { timeout: 65000 });
  await generated.hover();
  await generated.getByTestId('row-expand-button').click();
  await expect(body(page)).toContainText('Priorities', { timeout: 15000 });
  await closeRowDetailWithEscape(page);
  await expect(generated).toHaveCount(1);
});

const childRequests = new WeakMap<Page, string[]>();
const childStart = new WeakMap<Page, string>();

When('I add a new inline grid to the template', async ({ page }) => {
  const { databaseId } = await getCurrentDatabaseInfo(page);

  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');
  const content = editor.getByTestId('editor-content');

  await content.getByText('Priorities').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  const id = await editor.locator('[id^="editor-"][data-slate-editor="true"]').first().getAttribute('id');

  if (!id) throw new Error('Template editor not mounted');
  await insertInlineGridViaSlash(page, id.slice(7));
  await expect(databaseBlocks(editor)).toHaveCount(1);
  originalGrid.set(page, await inlineDatabaseId(editor));
  const requests: string[] = [];

  childRequests.set(page, requests);
  page.on('request', (request) => {
    // Creating a child checks the parent's rule. The draft itself must never
    // read or publish a live child rule until a real copy exists.
    if (!request.url().endsWith('/schedule')) return;
    if (request.method() === 'GET' && request.url().includes('/database/' + databaseId + '/')) return;
    requests.push(request.method());
  });
});

async function scheduleNested(page: Page, name: string, viewDefault: boolean) {
  await createNestedTemplate(page, name);
  if (viewDefault) await action(page, 'view-default', true);
  await action(page, 'repeat', true);
  await expect(
    repeat(page).getByText('Use up to three template levels. A daily template can’t contain another template.')
  ).toBeVisible();
  await chooseTemplateOption(frequency(page), 'monthly');
  await page.getByTestId('template-repeat-zone').fill('UTC');
  // Activation happens when the parent copy commits. Leave time for that
  // write to cross a minute boundary on the test server.
  const start = new Date(Date.now() + (viewDefault ? 55000 : 30000)).toISOString().slice(0, 16);

  childStart.set(page, start);
  await page.getByTestId('template-repeat-start').fill(start);
  await repeat(page).getByRole('button', { name: 'Save' }).click();
  await expect(repeat(page)).toBeHidden({ timeout: 25000 });
  await closeEditor(page);
}

When('I set a monthly repeat for a nested template named {string}', async ({ page }, name: string) => {
  await scheduleNested(page, name, false);
});

When('I set the monthly template {string} as the nested view default', async ({ page }, name: string) => {
  await scheduleNested(page, name, true);
});

Then('the original template has no live child schedule', async ({ page }) => {
  expect(childRequests.get(page)).toEqual([]);
});

When('I create a real row from the parent template', async ({ page }) => {
  await openMenu(page);
  await page.getByTestId('database-template-list').getByText('Weekly review').click();
  await expect(databaseBlocks(modal(page))).toHaveCount(1, { timeout: 30000 });
});

async function openChildRepeat(page: Page, name: string) {
  await databaseBlocks(modal(page)).getByTestId('database-template-menu-trigger').click();
  const row = page
    .getByTestId('database-template-list')
    .locator('[data-testid^="database-template-row-"]')
    .filter({ hasText: name });

  await row.locator('[data-testid^="database-template-actions-"]').click();
  await page.locator('[data-testid^="database-template-repeat-"]').click();
}

When('I open the scheduled parent row', async ({ page }) => {
  const parent = DatabaseGridSelectors.dataRows(page).filter({ hasText: 'Weekly review' });

  await expect(parent).toHaveCount(1, { timeout: 65000 });
  await parent.hover();
  await parent.getByTestId('row-expand-button').click();
  await expect(databaseBlocks(modal(page))).toHaveCount(1, { timeout: 30000 });
});

Then('the scheduled copy keeps {string} as its view default with a monthly rule', async ({ page }, name: string) => {
  await databaseBlocks(modal(page)).getByTestId('database-template-menu-trigger').click();
  const item = page
    .getByTestId('database-template-list')
    .locator('[data-testid^="database-template-row-"]')
    .filter({ hasText: name });

  await expect(item).toContainText('View default');
  await page.keyboard.press('Escape');
  await openChildRepeat(page, name);
  await expect(frequency(page)).toHaveAttribute('data-value', 'monthly');
  await expect(page.getByTestId('template-repeat-start')).toHaveValue(childStart.get(page)!);
  await repeat(page).getByRole('button', { name: 'Cancel' }).click();
});

When('I return to the parent database', async ({ page }) => {
  await closeRowDetailWithEscape(page);
});

Then('the copied grid has a monthly Cloud rule for {string}', async ({ page }, name: string) => {
  await openChildRepeat(page, name);
  await expect(frequency(page)).toHaveAttribute('data-value', 'monthly');
  await expect(page.getByTestId('template-repeat-start')).toHaveValue(childStart.get(page)!);
  expect(childRequests.get(page)).toEqual(['GET']);
  await repeat(page).getByRole('button', { name: 'Cancel' }).click();
});

Then('all original rows in the copied grid finish loading', async ({ page }) => {
  const grid = databaseBlocks(modal(page));

  // The scheduled fourth row may have arrived by the time the rule is read.
  const rows = grid.locator('[data-testid^="grid-row-"]:not([data-testid="grid-row-undefined"])');

  // The grid can remount while syncing. Look for real cells, since a missing
  // loading indicator could also mean that no rows are mounted.
  for (let i = 0; i < 3; i++) {
    await expect(rows.nth(i).locator('[data-testid^="checkbox-cell-"]')).toBeVisible({ timeout: 20000 });
  }

  await expect(grid.locator('[data-testid^="primary-cell-loading-"]')).toHaveCount(0, { timeout: 20000 });
});

Then('Cloud creates one {string} row inside the copied grid', async ({ page }, name: string) => {
  const grid = databaseBlocks(modal(page));

  expect(await inlineDatabaseId(modal(page))).not.toBe(originalGrid.get(page));
  await expect(grid.locator('[data-testid^="grid-row-"]').filter({ hasText: name })).toHaveCount(1, { timeout: 65000 });
  await openChildRepeat(page, name);
  await chooseTemplateOption(frequency(page), '');
  await saveRepeat(page);
});

const originalGrid = new WeakMap<Page, string>();

async function inlineDatabaseId(container: Locator) {
  const id = await container
    .locator('[id^="editor-"][data-slate-editor="true"]')
    .first()
    .evaluate((element) => {
      type TestEditor = { children: { type: string; data?: { database_id?: string } }[] };
      const editors = (window as Window & { __TEST_EDITORS__?: Record<string, TestEditor> }).__TEST_EDITORS__;

      return editors?.[element.id.slice(7)]?.children.find((node) => node.type === 'grid')?.data?.database_id;
    });

  if (!id) throw new Error('Missing inline database identity');
  return id;
}

When('I append the grid template to a page that already has notes', async ({ page }) => {
  await openRowDetail(page);
  await typeInRowDocument(page, 'Keep this note');
  await expect(body(page)).toContainText('Keep this note');
  await appendTemplate(page);
});

Then('a new inline database appears below my original notes', async ({ page }) => {
  await expect(page.getByTestId('confirm-apply-template')).toHaveCount(0, { timeout: 30000 });
  await expect(databaseBlocks(modal(page))).toHaveCount(1, { timeout: 30000 });
  await expect(body(page).first()).toContainText('Keep this note');
  await expect(databaseBlocks(modal(page)).getByText('Name', { exact: true })).toBeVisible();
  expect(await inlineDatabaseId(modal(page))).not.toBe(originalGrid.get(page));
});

When('I set a date property to now and a person property to the creator', async ({ page }) => {
  await setDynamicFields(page);
  await openMenu(page);
  await page.getByTestId('database-template-list').getByText('Weekly review').click();
  await expect(body(page)).toContainText('Priorities', { timeout: 20000 });
  await closeRowDetailWithEscape(page);
});

Then('the new row has a creation time and a creator without any variable markers', async ({ page }) => {
  const row = DatabaseGridSelectors.dataRows(page).filter({ hasText: 'Weekly review' });
  const rowId = (await row.getAttribute('data-testid'))?.replace('grid-row-', '');
  const fields = dynamicFields.get(page);

  if (!rowId || !fields) throw new Error('Missing generated row or dynamic fields');
  const values = await page.evaluate(
    async ({ rowId, fields, section, key }) => {
      const context = (window as DatabaseTestWindow).__TEST_DATABASE_CONTEXT__;
      const doc = context?.rowMap?.[rowId] ?? (await context?.ensureRow?.(rowId));
      const data = doc?.getMap(section).get(key) as YDatabaseRow;
      const { cells } = data.toJSON() as { cells: Record<string, { data: unknown; include_time?: boolean }> };
      const date = cells[fields.date];

      return { time: Number(date?.data), includeTime: date?.include_time, person: cells[fields.person]?.data };
    },
    { rowId, fields, section: YjsEditorKey.data_section, key: YjsEditorKey.database_row } as const
  );

  expect(values.includeTime).toBe(true);
  expect(Math.abs(values.time - Date.now() / 1000)).toBeLessThan(90);
  expect(JSON.parse(String(values.person))).toEqual([expect.stringMatching(/^[a-f0-9-]{36}$/i)]);
});

const privateRequests = new WeakMap<Page, string[]>();
const peerLogin = new WeakMap<Page, Awaited<ReturnType<BrowserContext['storageState']>>>();

Given('another session can open this database', async ({ page }) => {
  // Save sign-in before inserting the grid. The new grid must reach the
  // other session through collaboration, even if sign-in uses IndexedDB.
  peerLogin.set(page, await page.context().storageState({ indexedDB: true }));
  const requests: string[] = [];

  privateRequests.set(page, requests);
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;

    if (req.method() === 'POST' && /\/(v2\/page-view\/|v2\/database\/[^/]+\/row\/|row-document)/.test(path))
      requests.push(path);
  });
  await watchDraftCells(page);
});

async function watchDraftCells(page: Page) {
  await page.evaluate(() => {
    const indicator = '[data-testid^="primary-cell-loading-"]';

    new MutationObserver((records) => {
      for (const record of records)
        for (const el of record.addedNodes) {
          if (
            el instanceof Element &&
            (el.matches(indicator) || el.querySelector(indicator)) &&
            (el.closest('[data-testid="database-template-editor"]') ||
              (record.target as Element).closest?.('[data-testid="database-template-editor"]'))
          ) {
            document.body.dataset.draftSpinner = 'seen';
          }
        }
    }).observe(document.body, { subtree: true, childList: true });
  });
}

async function editDraftCell(page: Page, index: number, name: string) {
  const grid = databaseBlocks(page.getByTestId('database-template-editor'));
  const row = grid.locator('[data-testid^="grid-row-"]:not([data-testid="grid-row-undefined"])').nth(index);

  await row.locator('[data-testid^="grid-cell-"]').first().click();
  const text = DatabaseGridSelectors.textCellEditor(grid);

  await expect(text).toBeVisible();
  await text.pressSequentially(name);
  await text.press('Enter');
  await expect(row).toContainText(name);
}

When('I edit a cell and add a row in the draft grid', async ({ page }) => {
  const grid = databaseBlocks(page.getByTestId('database-template-editor'));

  await expect(grid.locator('[data-testid^="grid-row-"]:not([data-testid="grid-row-undefined"])')).toHaveCount(3);
  await editDraftCell(page, 0, 'First task');
  await grid.getByTestId('grid-new-row').click();
  await expect(grid.locator('[data-testid^="grid-row-"]:not([data-testid="grid-row-undefined"])')).toHaveCount(4);
});

When('I add a Board tab to the private template grid', async ({ page }) => {
  const grid = databaseBlocks(page.getByTestId('database-template-editor'));

  await addDatabaseView(page, grid, 'Board');
  await expectDatabaseBlockViews(grid, 2);
});

Then('all draft rows appear immediately without creating live resources', async ({ page }) => {
  await closeEditor(page);
  await syncTemplates(page);
  expect(privateRequests.get(page)).toEqual([]);
  expect(await page.evaluate(() => document.body.dataset.draftSpinner)).toBeUndefined();
  const meta = await projection(page);

  if (!meta) throw new Error('Missing template projection');
  const [template] = JSON.parse(meta);
  const [snapshot] = template.embedded_databases;

  expect(snapshot.source_database_id).toBe(originalGrid.get(page));
  expect(JSON.parse(snapshot.raw_data).rows).toHaveLength(4);
});

When('the other session edits the saved template grid', async ({ page, browser, $testInfo }) => {
  await withTemplatePeer(
    page,
    browser,
    $testInfo,
    async (peer) => {
      await action(peer, 'edit');
      const editor = peer.getByTestId('database-template-editor');

      await expect(databaseBlocks(editor)).toContainText('First task', { timeout: 30000 });
      expect(await inlineDatabaseId(editor)).toBe(originalGrid.get(page));
      await expectDatabaseBlockViews(databaseBlocks(editor), 2);
      await editDraftCell(peer, 1, 'Second task');
      await closeEditor(peer);
      await syncTemplates(peer);
    },
    peerLogin.get(page)
  );
});

Then('the original session sees the same grid with both changes', async ({ page }) => {
  await expect.poll(() => projection(page), { timeout: 30000 }).toContain('Second task');
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');

  await expect(databaseBlocks(editor)).toContainText('First task');
  await expect(databaseBlocks(editor)).toContainText('Second task');
  await expectDatabaseBlockViews(databaseBlocks(editor), 2);
  await expect(
    databaseBlocks(editor).locator('[data-testid^="grid-row-"]:not([data-testid="grid-row-undefined"])')
  ).toHaveCount(4);
  expect(await inlineDatabaseId(editor)).toBe(originalGrid.get(page));
  await closeEditor(page);
  expect(await page.evaluate(() => document.body.dataset.draftSpinner)).toBeUndefined();
  expect(privateRequests.get(page)).toEqual([]);
});

Given('the database receives the template saved by Desktop', async ({ page }) => {
  // Exercise the compatibility projection written by older desktop clients.
  // The fixture contains an actual Rust DatabaseSnapshot and Flutter DocumentDataPB.
  const projection = readFileSync(
    'src/application/database-yjs/template/__tests__/fixtures/desktop_owned_grid.json',
    'utf8'
  );
  const [template] = JSON.parse(projection);

  originalGrid.set(page, template.embedded_databases[0].source_database_id);
  await page.evaluate(
    ({ projection, section, key, metas, templates }) => {
      const context = (window as DatabaseTestWindow).__TEST_DATABASE_CONTEXT__;
      const database = context?.databaseDoc.getMap(section).get(key);

      if (!database) throw new Error('Missing current database');
      // Each run creates a different parent grid. Rebind only its title
      // field. All document bytes and embedded IDs come from Desktop.
      const metadata = database.get(metas);
      const [existing] = JSON.parse(String(metadata.get(templates)));
      const [record] = JSON.parse(projection);

      record.default_cells[0].field_id = existing.default_cells[0].field_id;
      metadata.set(templates, JSON.stringify([record]));
    },
    {
      projection,
      ...templateKeys,
    } as const
  );
});

When('I edit the Desktop grid in the Web template editor', async ({ page }) => {
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');

  await expect(editor.getByTestId('row-title-input')).toHaveText('Weekly review');
  await expect(databaseBlocks(editor)).toContainText('Desktop task');
  await editDraftCell(page, 1, 'Web task');
  await closeEditor(page);
  await syncTemplates(page);
});

Then('reopening the template keeps the Desktop and Web cells in the same grid', async ({ page }) => {
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');

  await expect(databaseBlocks(editor)).toContainText('First task');
  await expect(databaseBlocks(editor)).toContainText('Desktop task');
  await expect(databaseBlocks(editor)).toContainText('Web task');
  expect(await inlineDatabaseId(editor)).toBe(originalGrid.get(page));
  await closeEditor(page);
});

When(
  'I replace {string} with {string} in the Desktop template body',
  async ({ page }, original: string, text: string) => {
    await action(page, 'edit');
    const editor = page.getByTestId('database-template-editor');
    const paragraph = editor.getByTestId('editor-content').locator('[data-block-type="paragraph"]').first();

    // Both the Web background and the Flutter archive say "Priorities". Only
    // the archive has this grid and stores the paragraph as an inline delta.
    await expect(databaseBlocks(editor)).toContainText('Desktop task');
    await paragraph.getByText(original, { exact: true }).click();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+End');
    await page.keyboard.type(text);
    await expect(paragraph).toHaveText(text);
    await closeEditor(page);
    await syncTemplates(page);
  }
);

Then('reloading Web shows {string} with the original Desktop grid', async ({ page }, text: string) => {
  await page.reload();
  await waitForGridReady(page);
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');

  await expect(editor.getByTestId('editor-content').locator('[data-block-type="paragraph"]').first()).toHaveText(text);
  await expect(databaseBlocks(editor)).toContainText('Desktop task');
  expect(await inlineDatabaseId(editor)).toBe(originalGrid.get(page));
  await closeEditor(page);
});

Then('the new row contains {string} and a copy of the Desktop grid', async ({ page }, text: string) => {
  await expect(body(page).first().getByText(text, { exact: true })).toBeVisible();
  await expect(databaseBlocks(modal(page))).toContainText('Desktop task');
  expect(await inlineDatabaseId(modal(page))).not.toBe(originalGrid.get(page));
});

When('I link the current database to the template', async ({ page }) => {
  await watchDraftCells(page);
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');

  await editor.getByTestId('editor-content').getByText('Priorities').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  await page.getByTestId('slash-menu-linkedGrid').click();
  const picker = page.locator('.MuiPopover-paper').last();

  await picker.getByText('Editorial planning', { exact: false }).first().click();
  await expect(databaseBlocks(editor)).toHaveCount(1);
  originalGrid.set(page, await inlineDatabaseId(editor));
});

Then('the linked draft shows the original page without copying its rows', async ({ page }) => {
  const editor = page.getByTestId('database-template-editor');

  await expect(databaseBlocks(editor)).toContainText('Original page', { timeout: 15000 });
  await closeEditor(page);
  const [template] = JSON.parse(String(await projection(page)));
  const [link] = template.embedded_databases;

  expect(link.is_linked).toBe(true);
  expect(link.permission_source_view_id).toBeTruthy();
  expect(JSON.parse(link.raw_data).rows).toEqual([]);
});

When('I rename the original page and reopen the template', async ({ page }) => {
  await DatabaseGridSelectors.firstCell(page).click();
  const title = DatabaseGridSelectors.textCellEditor(page);

  await title.clear();
  await title.pressSequentially('Renamed page');
  await title.press('Enter');
  await expect(DatabaseGridSelectors.firstCell(page)).toContainText('Renamed page');
  await action(page, 'edit');
});

Then('the linked grid shows the new title using the same source', async ({ page }) => {
  const editor = page.getByTestId('database-template-editor');

  await expect(databaseBlocks(editor)).toContainText('Renamed page', { timeout: 15000 });
  expect(await inlineDatabaseId(editor)).toBe(originalGrid.get(page));
  await closeEditor(page);
  expect(await page.evaluate(() => document.body.dataset.draftSpinner)).toBeUndefined();
});

When('the other session changes the selected template while I confirm', async ({ page, browser, $testInfo }) => {
  await expect(replaceWarning(page)).toBeVisible();
  await withTemplatePeer(
    page,
    browser,
    $testInfo,
    async (peer) => {
      if (await modal(peer).isVisible()) await closeRowDetailWithEscape(peer);
      const draft = await editTemplate(peer, 'Weekly review');

      await draft.getByTestId('row-title-input').fill('Changed on another device');
      await draft.getByText('Priorities', { exact: true }).click();
      await peer.keyboard.press('End');
      await peer.keyboard.type(' from a collaborator');
      await closeEditor(peer);
      await syncTemplates(peer);
    },
    peerLogin.get(page)
  );
  await expect.poll(() => projection(page), { timeout: 30000 }).toContain('Changed on another device');
});

Then('Apply warns me about the change and keeps my notes and title', async ({ page }) => {
  await expect(applyDialog(page).getByRole('alert')).toContainText('The page or template changed');
  await applyDialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(body(page)).toHaveText('My own notes');
  await expect(modal(page).getByTestId('row-title-input')).toHaveText('Original page');
});

When('I add a second empty paragraph', async ({ page }) => {
  const paragraphs = body(page).locator('[data-block-type="paragraph"]');

  await paragraphs.first().click();
  await page.keyboard.press('Enter');
  await expect(paragraphs).toHaveCount(2);
  await expect(suggestions(page)).toHaveCount(0);
});

Then('the two original paragraphs precede the appended template', async ({ page }) => {
  const paragraphs = body(page).locator('[data-block-type="paragraph"]');

  await expect(paragraphs).toHaveCount(3);
  await expect(paragraphs.last()).toContainText('Priorities');
});

When('I schedule the template daily for a future date', async ({ page }) => {
  await action(page, 'repeat');
  await chooseTemplateOption(frequency(page), 'daily');
  await page.getByTestId('template-repeat-zone').fill('UTC');
  await page.getByTestId('template-repeat-start').fill('2099-01-01T09:00');
  await saveRepeat(page);
});

When("I try to create a template in the daily template's grid", async ({ page }) => {
  await page.getByTestId('database-template-editor').getByTestId('database-template-menu-trigger').click();
  await page.getByTestId('database-template-create').click();
});

Then('the nesting warning appears and the grid still has no child template', async ({ page }) => {
  await expect(page.getByText(/A daily template can’t contain another template/).first()).toBeVisible();
  const parent = page.getByTestId('database-template-editor');

  await expect(parent).toHaveCount(1);
  await parent.getByTestId('database-template-menu-trigger').click();
  await expect(page.getByTestId('database-template-menu')).toBeVisible();
  await expect(page.getByTestId('database-template-list')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await closeEditor(page);
});

Then('the Daily schedule is unchanged after closing the editor', async ({ page }) => {
  await syncTemplates(page);
  await action(page, 'repeat');
  await expect(frequency(page)).toHaveAttribute('data-value', 'daily');
  await expect(page.getByTestId('template-repeat-start')).toHaveValue('2099-01-01T09:00');
});
