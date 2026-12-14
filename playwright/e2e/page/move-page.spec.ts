import { expect, test, type Page } from '@playwright/test';

import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { expandSpaceByName } from '../../support/page/flows';
import { PageSelectors, SpaceSelectors } from '../../support/selectors';
import { generateRandomEmail } from '../../support/test-config';

const spaceName = 'General';
const sourceText = 'The original document is still here.';

async function createDocument(page: Page, name: string, body?: string) {
  await page.getByTestId('new-page-button').click();
  const location = page.getByTestId('new-page-modal');

  await location.getByRole('button', { name: spaceName, exact: true }).click();
  await location.getByRole('button', { name: 'Add', exact: true }).click();

  const preview = page.getByRole('dialog').filter({ has: page.getByTestId('view-modal-close') });
  const editor = preview.getByTestId('editor-content');

  await expect(editor).toHaveAttribute('id', /^editor-.+/, { timeout: 30_000 });
  const id = (await editor.getAttribute('id'))!.slice('editor-'.length);
  const title = preview.getByTestId('page-title-input');

  await title.click();
  await title.pressSequentially(name);
  await editor.locator('[data-block-type="paragraph"]').first().click();
  if (body) {
    await page.keyboard.type(body);
    await expect(editor).toContainText(body);
  }

  await preview.getByTestId('view-modal-close').click();
  await expect(preview).toBeHidden();
  await expect(page.getByTestId(`page-${id}`).getByTestId('page-name')).toHaveText(name);
  return id;
}

function movePicker(page: Page) {
  return page.getByRole('dialog').filter({ has: page.getByPlaceholder('Move page to') });
}

async function confirmMove(page: Page, sourceId: string, parentId: string) {
  const [reply] = await Promise.all([
    page.waitForResponse(
      (response) => response.request().method() === 'POST' && response.url().endsWith(`/page-view/${sourceId}/move`)
    ),
    movePicker(page).getByRole('button', { name: 'Move', exact: true }).click(),
  ]);

  expect(reply.request().postDataJSON().new_parent_view_id).toBe(parentId);
  expect(reply.ok()).toBe(true);
  expect((await reply.json()).code).toBe(0);
  await expect(movePicker(page)).toBeHidden();
}

test('an expanded destination keeps the moved page when a sibling is created', async ({ page, request }) => {
  await signInAndWaitForApp(page, request, generateRandomEmail());
  await expandSpaceByName(page, spaceName);
  const space = SpaceSelectors.itemByName(page, spaceName);
  const spaceRow = space.locator(':scope > [data-expanded]').filter({ has: page.getByTestId('space-name') });
  const spaceId = (await spaceRow.getAttribute('data-testid'))!.slice('space-'.length);
  const sourceId = await createDocument(page, 'Minutes', sourceText);
  const destinationId = await createDocument(page, 'Archive');
  const destination = page.getByTestId(`page-${destinationId}`);
  const source = page.getByTestId(`page-${sourceId}`);
  const nestedSource = PageSelectors.itemByViewId(page, destinationId).getByTestId(`page-${sourceId}`);

  await destination.getByTestId('page-name').click();
  await source.hover();
  await source.getByTestId('page-more-actions').click();
  await page.getByTestId('more-page-move-to').click();
  const picker = movePicker(page);

  await picker.getByTestId(`space-${spaceId}`).getByTestId('space-name').click();
  await picker.getByTestId(`page-${destinationId}`).getByTestId('page-name').click();
  await confirmMove(page, sourceId, destinationId);
  await expect(nestedSource.getByTestId('page-name')).toHaveText('Minutes');

  // The workspace outline already returned the child. A failed optional
  // depth-one read must not make that row disappear when a sibling opens.
  const subtreeRequest = (url: URL) =>
    url.pathname.endsWith(`/view/${destinationId}`) && url.searchParams.get('depth') === '1';

  await page.route(subtreeRequest, (route) => route.abort('timedout'));
  await destination.getByTestId('outline-toggle-expand').click();
  await expect(nestedSource.getByTestId('page-name')).toBeVisible();
  await createDocument(page, 'Another project');
  await expect(destination.getByTestId('outline-toggle-collapse')).toBeVisible();
  await expect(nestedSource.getByTestId('page-name')).toBeVisible();
  await page.unroute(subtreeRequest);
  await nestedSource.getByTestId('page-name').click();
  await expect(page.locator(`#editor-${sourceId}`)).toContainText(sourceText);

  await page.reload();
  await expect(page.getByTestId('breadcrumb-navigation')).toContainText('Archive');
  await expect(page.locator(`#editor-${sourceId}`)).toContainText(sourceText);
});

test('search finds a page by its own name and Move sends only the newly selected destination', async ({
  page,
  request,
}) => {
  await signInAndWaitForApp(page, request, generateRandomEmail());
  await expandSpaceByName(page, spaceName);
  const sourceId = await createDocument(page, 'Meeting minutes', sourceText);
  const destinationName = 'Research archive';
  const destinationId = await createDocument(page, destinationName);

  await page.getByTestId(`page-${sourceId}`).getByTestId('page-name').click();
  await expect(page.locator(`#editor-${sourceId}`)).toContainText(sourceText);
  await page.locator('.appflowy-top-bar').getByTestId('page-more-actions').click();
  await page.getByTestId('more-page-move-to').click();

  const picker = movePicker(page);
  const move = picker.getByRole('button', { name: 'Move', exact: true });
  const search = picker.getByPlaceholder('Move page to');
  const destination = picker.getByText(destinationName, { exact: true });

  await picker.getByText(spaceName, { exact: true }).click();
  await expect(move).toBeEnabled();
  await search.pressSequentially('research ARCHIVE');
  await expect(destination).toBeVisible();
  await expect(move).toBeDisabled();
  await destination.click();
  await expect(move).toBeEnabled();
  await search.press('End');
  await search.pressSequentially(' missing');
  await expect(destination).toHaveCount(0);
  await expect(move).toBeDisabled();

  await search.fill('');
  await destination.click();
  await expect(move).toBeEnabled();
  await picker.getByRole('button', { name: spaceName, exact: true, expanded: true }).click();
  await expect(destination).toHaveCount(0);
  await expect(move).toBeDisabled();
  await picker.getByRole('button', { name: spaceName, exact: true, expanded: false }).click();
  await expect(destination).toBeVisible();
  await expect(move).toBeDisabled();

  await search.fill(destinationName);
  await expect(move).toBeDisabled();
  await destination.click();
  await confirmMove(page, sourceId, destinationId);
  await page.reload();
  await expect(page.getByTestId('breadcrumb-navigation')).toContainText(destinationName);
  await expect(page.locator(`#editor-${sourceId}`)).toContainText(sourceText);
});
