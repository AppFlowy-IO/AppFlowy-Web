import { expect, type BrowserContext, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { YjsDatabaseKey } from '../../../src/application/types';
import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { databaseBlocks } from '../../support/duplicate-test-helpers';
import { typeTextIntoCell } from '../../support/field-type-helpers';
import {
  createNamedGridDatabase,
  createRelationViaCreationDialog,
  createOneWayRelationField,
  createRollupCountFieldDirect,
  createTwoWayRelationFields,
  getCurrentDatabaseInfo,
  getRelationCellRowIdsDirect,
  getRelationTypeOption,
  openGridDatabaseByPageId,
  type DatabaseFixtureInfo,
} from '../../support/relation-test-helpers';
import { closeRowDetailWithEscape, openRowDetailByRowId, typeInRowDocument } from '../../support/row-detail-helpers';
import { createRowAndGetId, editTemplate, selectTemplate } from '../../support/row-template-helpers';
import {
  closeEditor,
  modal,
  openMenu,
  templateKeys,
  templateProperty,
  withTemplatePeer,
} from '../../support/row-template-repeat';
import { DatabaseGridSelectors, DatabaseViewSelectors, RowDetailSelectors } from '../../support/selectors';
import { generateRandomEmail, setupPageErrorHandling } from '../../support/test-config';

import type { DatabaseTestWindow } from '../../../src/components/database/database-test-context';

const { Given, Then, When } = createBdd();
const projectsName = 'Template Relation Projects';
const relationFieldName = 'Linked Project';
const rollupFieldName = 'Project Count';

interface RowTemplateFixture {
  relationFieldId: string;
  rollupFieldId: string;
  reciprocal?: {
    projects: DatabaseFixtureInfo;
    fieldId: string;
    login: Awaited<ReturnType<BrowserContext['storageState']>>;
  };
}

const fixtures = new WeakMap<Page, RowTemplateFixture>();

function fixture(page: Page): RowTemplateFixture {
  const value = fixtures.get(page);

  if (!value) throw new Error('Row template fixture was not prepared for this page.');

  return value;
}

function templateEditor(page: Page) {
  return page.getByTestId('database-template-editor');
}

Given('the RowTemplate test app is initialized', async ({ page }) => {
  setupPageErrorHandling(page);
  await page.setViewportSize({ height: 900, width: 1440 });
});

When('the RowTemplate user signs in anonymously', async ({ page, request }) => {
  await signInAndWaitForApp(page, request, generateRandomEmail());
});

Then('the RowTemplate user sees the home page with get started page', async ({ page }) => {
  await expect(page).toHaveURL(/\/app/, { timeout: 30_000 });
  await expect(page.locator('[data-testid="inline-add-page"], [data-testid="new-page-button"]').first()).toBeVisible({
    timeout: 20_000,
  });
});

async function prepareGrids(page: Page) {
  const projects = await createNamedGridDatabase(page, projectsName, ['Alpha', 'Beta']);
  const tasks = await createNamedGridDatabase(page, 'Template Relation Tasks', ['Task seed'], {
    protectedIds: [projects.databaseId],
  });

  expect(tasks.databaseId).not.toBe(projects.databaseId);
  return projects;
}

async function prepareRollup(page: Page, relationFieldId: string, reciprocal?: RowTemplateFixture['reciprocal']) {
  const rollupFieldId = await createRollupCountFieldDirect(page, {
    fieldName: rollupFieldName,
    relationFieldId,
  });

  fixtures.set(page, { relationFieldId, rollupFieldId, reciprocal });
}

When('the user prepares relation and rollup grids for row templates', async ({ page }) => {
  const projects = await prepareGrids(page);
  const relationFieldId = await createOneWayRelationField(page, {
    fieldName: relationFieldName,
    relatedDatabaseId: projects.databaseId,
  });

  await prepareRollup(page, relationFieldId);
});

When('the user prepares two-way relation and rollup grids for row templates', async ({ page }) => {
  // Capture the login before either grid exists so the peer has to load both from Cloud.
  const login = await page.context().storageState({ indexedDB: true });
  const projects = await prepareGrids(page);
  const { sourceFieldId, reciprocalFieldId } = await createTwoWayRelationFields(page, {
    sourceFieldName: relationFieldName,
    relatedDatabaseId: projects.databaseId,
    relatedViewId: projects.viewId,
    reciprocalFieldName: 'Tasks',
  });

  await prepareRollup(page, sourceFieldId, { projects, fieldId: reciprocalFieldId, login });
});

When(
  'the user creates a row template named {string} with a relation default to {string}',
  async ({ page }, templateName: string, targetRowName: string) => {
    await page.getByTestId('database-template-menu-trigger').click();
    await expect(page.getByTestId('database-template-menu')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('database-template-create').click();

    const editor = templateEditor(page);

    await expect(editor).toBeVisible({ timeout: 20_000 });

    const title = editor.getByTestId('row-title-input');

    await expect(title).toBeVisible({ timeout: 10_000 });
    await title.fill(templateName);

    await templateProperty(editor, relationFieldName).getByText('Empty', { exact: true }).click();

    const unlinkedLabel = page.getByText('Link another row', { exact: true });

    await expect(unlinkedLabel).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('template-mention-@this_page')).toHaveCount(0);
    await page.getByText(targetRowName, { exact: true }).last().click();
  }
);

Then('the template editor shows {string}', async ({ page }, text: string) => {
  await expect(page.getByText(text, { exact: true })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
});

Then('the template editor lists the read-only rollup property', async ({ page }) => {
  const editor = templateEditor(page);

  await expect(editor.getByText(rollupFieldName, { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(templateProperty(editor, rollupFieldName).getByText('Empty', { exact: true })).toHaveCount(0);
});

When('the user closes the row template editor dialog', async ({ page }) => {
  await closeEditor(page);
});

When('the user creates a row from the row template named {string}', async ({ page }, templateName: string) => {
  await page.getByTestId('database-template-menu-trigger').click();
  const list = page.getByTestId('database-template-list');

  await expect(list).toBeVisible({ timeout: 10_000 });
  await list.getByText(templateName, { exact: true }).click();

  // Creating from a template opens the new row's detail modal.
  await expect(RowDetailSelectors.modal(page).last()).toBeVisible({ timeout: 20_000 });
  await closeRowDetailWithEscape(page);
  await expect(DatabaseGridSelectors.grid(page)).toBeVisible({ timeout: 15_000 });
});

Then(
  'the newest grid row links {string} with rollup count {string}',
  async ({ page }, targetRowName: string, rollupCount: string) => {
    const { relationFieldId, rollupFieldId } = fixture(page);
    const relationCell = page.locator(`[data-testid^="grid-cell-"][data-testid$="-${relationFieldId}"]`).last();

    await expect(relationCell).toContainText(targetRowName, { timeout: 20_000 });

    const rollupCell = page.locator(`[data-testid^="rollup-cell-"][data-testid$="-${rollupFieldId}"]`).last();

    await expect(rollupCell).toHaveText(rollupCount, { timeout: 20_000 });
  }
);

When('I add a linked view of Projects to the task template', async ({ page }) => {
  await typeInRowDocument(page, '/');
  await page.getByTestId('slash-menu-linkedGrid').click();
  const picker = page.locator('.MuiPopover-paper').last();

  await picker.getByText(projectsName, { exact: false }).first().click();
  const grid = databaseBlocks(templateEditor(page));

  await expect(grid).toContainText('Alpha');
  await expect(grid).toContainText('Beta');
});

Then('Cloud adds a single task named {string}', async ({ page }, title: string) => {
  await expect(DatabaseGridSelectors.dataRows(page).filter({ hasText: title })).toHaveCount(1, { timeout: 65000 });
});

async function verifyLinkedProjects(page: Page, projects: DatabaseFixtureInfo) {
  const grid = databaseBlocks(RowDetailSelectors.modal(page).last());
  const rows = grid.locator(DatabaseGridSelectors.dataRows(page));

  await expect(grid).toHaveCount(1);
  await expect(rows).toHaveCount(projects.rowIds.length);
  expect(await rows.evaluateAll((items) => items.map((item) => item.dataset.testid))).toEqual(
    projects.rowIds.map((rowId) => `grid-row-${rowId}`)
  );
  await expect(rows.nth(0)).toContainText('Alpha');
  await expect(rows.nth(1)).toContainText('Beta');
  const tab = grid.locator(DatabaseViewSelectors.viewTab(page));
  const viewId = (await tab.getAttribute('data-testid'))?.replace(/^view-tab-/, '');

  if (!viewId) throw new Error('Missing linked Projects view');
  expect(viewId).not.toBe(projects.viewId);
  await closeRowDetailWithEscape(page);

  // A copied grid can have matching labels. The new view must be registered
  // as an embedded view in the original database.
  const original = await openGridDatabaseByPageId(page, projects.pageId);

  expect(original.databaseId).toBe(projects.databaseId);
  const embedded = await page.evaluate(
    ({ section, key, views, embedded, viewId }) => {
      const doc = (window as DatabaseTestWindow).__TEST_DATABASE_CONTEXT__?.databaseDoc;

      return doc?.getMap(section).get(key)?.get(views)?.get(viewId)?.get(embedded);
    },
    { ...templateKeys, views: YjsDatabaseKey.views, embedded: YjsDatabaseKey.embedded, viewId }
  );

  expect(embedded).toBe(true);
}

Then(
  'another session sees {string} linked to Alpha in both grids with a rollup of one',
  async ({ browser, page, $testInfo }, title: string) => {
    const { relationFieldId, rollupFieldId, reciprocal } = fixture(page);

    if (!reciprocal) throw new Error('Missing two-way relation');
    const { projects, fieldId, login } = reciprocal;
    const [alpha, beta] = projects.rowIds;

    await withTemplatePeer(
      page,
      browser,
      $testInfo,
      async (peer) => {
        const task = DatabaseGridSelectors.dataRows(peer).filter({ hasText: title });

        await expect(task).toHaveCount(1, { timeout: 30000 });
        const id = (await task.getAttribute('data-testid'))?.replace(/^grid-row-/, '');

        if (!id) throw new Error('The generated task has no row ID');
        await expect(task.getByTestId(`grid-cell-${id}-${relationFieldId}`)).toContainText('Alpha');
        await expect(task.getByTestId(`rollup-cell-${id}-${rollupFieldId}`)).toHaveText('1');
        expect(await getRelationCellRowIdsDirect(peer, relationFieldId, id)).toEqual([alpha]);

        await openRowDetailByRowId(peer, id);
        await verifyLinkedProjects(peer, projects);
        await expect(peer.getByTestId(`grid-cell-${alpha}-${fieldId}`)).toContainText(title);
        expect(await getRelationCellRowIdsDirect(peer, fieldId, alpha)).toEqual([id]);
        expect(await getRelationCellRowIdsDirect(peer, fieldId, beta)).toEqual([]);
      },
      login
    );
  }
);

interface SelfRelation {
  grid: DatabaseFixtureInfo;
  fieldIds: string[];
  created: Map<string, string>;
}

const selfRelations = new WeakMap<Page, SelfRelation>();

function tasks(page: Page) {
  const state = selfRelations.get(page);

  if (!state) throw new Error('Missing Tasks grid');
  return state;
}

When('I create a Tasks grid with a two-way relation to itself', async ({ page }) => {
  const grid = await createNamedGridDatabase(page, 'Tasks', ['Planning', 'Research']);
  const fieldId = await createRelationViaCreationDialog(page, {
    fieldName: 'Related task',
    relatedDatabaseId: grid.databaseId,
    relatedDatabaseName: 'Tasks',
    reciprocalFieldName: 'Linked from',
  });
  const { reciprocal_field_id: inverse } = await getRelationTypeOption(page, fieldId);

  if (!inverse || inverse === fieldId) throw new Error('Missing reciprocal task field');
  selfRelations.set(page, { grid, fieldIds: [fieldId, inverse], created: new Map() });
});

When('I set the {string} template to relate to This row', async ({ page }, title: string) => {
  const editor = templateEditor(page);

  await openMenu(page);
  await page.getByTestId('database-template-create').click();
  await editor.getByTestId('row-title-input').fill(title);
  await templateProperty(editor, 'Related task').getByText('Empty', { exact: true }).click();
  const choice = page.getByTestId('template-mention-@this_page');

  await expect(choice).toHaveText('This row');
  await choice.click();
  await expect(editor.locator('[data-template-token="@this_page"]')).toHaveText('This row');
  await closeEditor(page);
});

Then('the template still relates to This row when reopened', async ({ page }) => {
  const editor = await editTemplate(page, 'Weekly review');
  const property = editor.getByTestId('template-variable-field-' + tasks(page).fieldIds[0]);
  const trigger = property.getByRole('button', { name: 'Related task · When duplicated' });

  await expect(property).toHaveText('This row');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.press('Enter');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const selected = page.getByTestId('template-mention-@this_page');

  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(selected.locator('[data-slot="dropdown-menu-tick"]')).toBeVisible();
  const fixedValue = page.getByTestId('template-use-saved-value');

  await expect(fixedValue).toHaveAccessibleName('Use a fixed value');
  await expect(fixedValue).toHaveAttribute('aria-pressed', 'false');
  await fixedValue.click();
  await expect(property).toHaveText('Empty');
  await property.click();
  await page.getByTestId('template-mention-@this_page').click();
  await closeEditor(page);
});

When('I create a task named {string} from {string}', async ({ page }, name: string, template: string) => {
  const state = tasks(page);
  const rowId = await createRowAndGetId(page, () => selectTemplate(page, template));
  const { rowIds } = await getCurrentDatabaseInfo(page);

  await typeTextIntoCell(page, state.grid.primaryFieldId, rowIds.indexOf(rowId), name);
  state.created.set(rowId, name);
});

async function expectSelfLink(page: Page, rowId: string, title: string) {
  for (const field of tasks(page).fieldIds) {
    // Distinct UUIDs prove the picker did not save a draft or a previous copy.
    await expect.poll(() => getRelationCellRowIdsDirect(page, field, rowId), { timeout: 20000 }).toEqual([rowId]);
    await expect(page.getByTestId(`grid-cell-${rowId}-${field}`)).toContainText(title, { timeout: 20000 });
  }
}

async function expectCreatedTasks(page: Page) {
  const { created } = tasks(page);

  expect(created.size).toBe(2);
  for (const [id, title] of created) await expectSelfLink(page, id, title);
}

Then('each new task links to itself in both directions', async ({ page }) => {
  await expectCreatedTasks(page);
});

When('I apply the template properties to an existing task', async ({ page }) => {
  await openRowDetailByRowId(page, tasks(page).grid.rowIds[0]);
  await modal(page).getByTestId('apply-template').click();
  const dialog = page.getByRole('dialog', { name: 'Apply template', exact: true });
  const apply = dialog.getByTestId('confirm-apply-template');

  await expect(apply).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Apply saved properties', exact: true }).check();
  await expect(dialog.getByRole('button', { name: 'Replace content' })).toHaveCount(0);
  await expect(apply).toHaveAccessibleName('Apply');
  await apply.click();
  await expect(page.getByTestId('confirm-apply-template')).toHaveCount(0);
  await closeRowDetailWithEscape(page);
});

Then('the existing task links to itself in both directions', async ({ page }) => {
  await expectSelfLink(page, tasks(page).grid.rowIds[0], 'Weekly review');
});

Then('both created tasks still link to themselves after reload', async ({ page }) => {
  await page.reload();
  await expect(DatabaseGridSelectors.grid(page)).toBeVisible({ timeout: 30000 });
  await expectCreatedTasks(page);
});

Then('the scheduled task links to itself in both directions', async ({ page }) => {
  const { rowIds } = await getCurrentDatabaseInfo(page);
  const created = rowIds.filter((id) => !tasks(page).grid.rowIds.includes(id));

  expect(created).toHaveLength(1);
  await expectSelfLink(page, created[0], 'Weekly review');
});
