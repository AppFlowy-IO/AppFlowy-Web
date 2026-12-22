import { expect, test } from '@playwright/test';

import { signInWithPasswordViaUi } from '../../support/auth-flow-helpers';
import { browserAccessToken } from '../../support/dashboard-shared-helpers';
import { databaseBlocks, deletePageByExactText, editorForView } from '../../support/duplicate-test-helpers';
import {
  addFilterByFieldName,
  changeSelectFilterCondition,
  SelectFilterCondition,
  selectFilterOption,
} from '../../support/filter-test-helpers';
import { checklistItem, closedIssue, milestoneTitle, openIssue, readFixtureFolder, seedPageContextSources } from '../../support/page-context-fixture';
import { ensurePageExpandedByViewId } from '../../support/page-utils';
import { TrashSelectors } from '../../support/selectors';
import { installRuntimeTestConfig } from '../../support/test-config';

test.use({ video: 'off', trace: 'off' });

test('Page A keeps its external filtered database when a child is trashed and restored', async ({
  context,
  page,
  request,
  baseURL,
}, testInfo) => {
  test.setTimeout(240_000);
  await installRuntimeTestConfig(context);
  const email = process.env.APPFLOWY_PAGE_CONTEXT_EMAIL;
  const password = process.env.APPFLOWY_PAGE_CONTEXT_PASSWORD;

  test.skip(
    !email && !password,
    'Set APPFLOWY_PAGE_CONTEXT_EMAIL and APPFLOWY_PAGE_CONTEXT_PASSWORD for this retained workspace fixture'
  );
  if (!email || !password) throw new Error('Set both APPFLOWY_PAGE_CONTEXT_EMAIL and APPFLOWY_PAGE_CONTEXT_PASSWORD');
  await signInWithPasswordViaUi(page, email, password, 0, '/app/trash');
  const token = await browserAccessToken(page);
  const fixture = await seedPageContextSources(request, token);
  const { workspace, root, meeting, checklist, milestones, external, mountedTab, space } = fixture;
  const url = (id: string) => new URL(`/app/${workspace}/${id}`, baseURL).href;
  const folder = (id: string) => readFixtureFolder(request, token, workspace, id);
  const direct = async (id: string) => (await folder(id)).children.map((child) => child.view_id).sort();
  const manifest = { ...fixture, rootURL: url(root), meetingURL: url(meeting), externalURL: url(external) };

  await testInfo.attach('page-context-fixture', {
    body: JSON.stringify(manifest, null, 2),
    contentType: 'application/json',
  });
  console.info(
    `Workspace: ${fixture.workspaceName}\nPage A: ${url(root)}\nB's embedded view: ${url(
      meeting
    )}\nExternal database: ${url(external)}`
  );
  expect(await direct(root)).toEqual([meeting, checklist, milestones].sort());
  expect((await folder(external)).parent_view_id).toBe(space);
  expect((await folder(mountedTab)).parent_view_id).toBe(meeting);

  await page.goto(url(checklist));
  const todo = editorForView(page, checklist)
    .locator('[data-block-type="todo_list"]')
    .filter({ hasText: checklistItem });

  await expect(todo).toBeVisible();
  await expect(todo.locator('.checked')).toHaveCount(0);
  await page.goto(url(milestones));
  await expect(page.getByTestId('database-grid')).toContainText(milestoneTitle);
  await page.goto(url(meeting));
  const grid = databaseBlocks(editorForView(page, meeting)).getByTestId('database-grid');

  await expect(grid).toContainText(openIssue);
  await expect(grid).toContainText(closedIssue);
  await addFilterByFieldName(page, 'Issue status');
  await changeSelectFilterCondition(page, SelectFilterCondition.OptionIs);
  await selectFilterOption(page, 'Open');
  await page.keyboard.press('Escape');
  await expect(grid).toContainText(openIssue);
  await expect(grid).not.toContainText(closedIssue);

  await page.goto(url(root));
  await expect(editorForView(page, root)).toContainText('Release work for the lighthouse.');
  await ensurePageExpandedByViewId(page, root);
  await expect(page.getByTestId(`page-${checklist}`)).toBeVisible();
  const trashPath = `/api/workspace/${workspace}/page-view/${checklist}/move-to-trash`;
  const firstFolderRead = page
    .waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === trashPath)
    .then(async (res) => {
      expect(res.ok()).toBe(true);
      expect((await res.json()).code).toBe(0);
      const start = performance.now();
      const children = await direct(root);

      console.info(`First Folder read after trash acknowledgment took ${(performance.now() - start).toFixed(1)} ms`);
      return children;
    });
  const [afterTrash] = await Promise.all([firstFolderRead, deletePageByExactText(page, 'C · Launch checklist')]);

  expect(afterTrash).toEqual([meeting, milestones].sort());

  await page.goto(url(meeting));
  await expect(grid).toContainText(openIssue);
  await expect(grid).not.toContainText(closedIssue);
  await page.goto(url(external));
  const sourceGrid = page.getByTestId('database-grid');

  await expect(sourceGrid).toContainText(openIssue);
  await expect(sourceGrid).toContainText(closedIssue);

  await TrashSelectors.sidebarTrashButton(page).click();
  const deleted = TrashSelectors.rows(page).filter({ hasText: 'C · Launch checklist' });

  await expect(deleted).toHaveCount(1);
  await deleted.getByTestId('trash-restore-button').click();
  await expect(deleted).toHaveCount(0);
  expect(await direct(root)).toEqual([meeting, checklist, milestones].sort());
  await page.goto(url(root));
  await ensurePageExpandedByViewId(page, root);
  await expect(page.getByTestId(`page-${checklist}`)).toBeVisible();
});
