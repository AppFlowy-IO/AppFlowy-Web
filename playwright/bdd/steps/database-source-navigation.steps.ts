import { expect, type Locator, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { ViewLayout } from '../../../src/application/types';
import { MessageType } from '../../../src/components/chat/types/request';
import { signInWithPasswordViaUi } from '../../support/auth-flow-helpers';
import { expectChatMessageBoxText } from '../../support/chat-message-box';
import { apiGet, apiPost } from '../../support/dashboard-shared-helpers';
import { seedPageContextSources, setIssueFilter } from '../../support/page-context-fixture';
import { createStarterActor, createStarterView } from '../../support/page-starter-questions';
import { ChatSelectors } from '../../support/selectors';

const { Given, When, Then } = createBdd();
const reportTitle = 'Inspect the harbor signal box';
const otherReport = 'Check the harbor tide gauge';
const releasePlan = 'A · Release plan';
const draft = 'What should we do next?';
const answers = new WeakMap<Page, {
  chatPath: string; viewName: string; row: string; closedRow: string; titleField: string; embedded: boolean;
}>();

function answer(page: Page) {
  const state = answers.get(page);

  if (!state) throw new Error('Missing database citation fixture');
  return state;
}

function sourceChip(page: Page) {
  return page.locator('#messages-scroller').getByRole('button', { name: 'Harbor issues', exact: true });
}

function citedRow(page: Page, label: string, otherView = false) {
  const linked = answer(page).embedded !== otherView;

  return page.getByRole('menuitem', { name: `${linked ? 'Open issues' : 'Harbor issues'} · ${label}`, exact: true });
}

function releasePlanChip(page: Page) {
  return page.locator('#messages-scroller').getByRole('button', { name: 'Release plan', exact: true });
}

function pageTitle(page: Page) {
  return page.getByTestId('chat-source-panel').getByTestId('page-title-input');
}

function rowTitle(page: Page) {
  return page.getByTestId('chat-source-panel').getByTestId('row-title-input');
}

/** Types as soon as a source's title is on screen, the way a reader continues a question. */
async function typeIntoOpenedSource(page: Page, title: Locator, name: string) {
  await expect(title).toHaveText(name);
  await expect(page.getByTestId('chat-source-panel')).toBeFocused();
  await page.keyboard.type('Typed by mistake');
}

async function expectEscapeReturnsTo(page: Page, source: Locator) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('chat-source-panel')).toHaveCount(0);
  await expect(source).toBeFocused();
  await expectChatMessageBoxText(page, draft);
}

Given('a saved chat answer cites the {string} database view and rows through two views', async ({ page, request }, source: string) => {
  const { token, email, password } = await createStarterActor(request);
  const f = await seedPageContextSources(request, token);
  const embedded = source === 'embedded';
  const view = embedded ? f.mountedTab : f.externalTab;
  const viewName = embedded ? 'Open issues' : 'Harbor issues';
  const rowsPath = `/api/workspace/${f.workspace}/database/${f.externalDatabase}/row`;
  const addRow = (title: string, status: string) =>
    apiPost<string>(request, token, rowsPath, {
      cells: { [f.titleField]: title, [f.statusField]: [status] }, parse_link_as_link_preview: false,
    });
  const row = await addRow(reportTitle, 'issue-open');
  const otherRow = await addRow(otherReport, 'issue-open');
  const closedRow = await addRow('Archive the old signal box', 'issue-closed');

  // The saved answer cites existing rows. Creation can return before the database publishes membership.
  await expect.poll(async () => {
    const rows = await apiGet<{ id: string }[]>(request, token, rowsPath);

    return rows.map(({ id }) => id);
  }, { timeout: 30_000, message: 'The database should list the fixture rows before they are cited' })
    .toEqual(expect.arrayContaining([row, otherRow, closedRow]));

  // The same database has two projections. Only the embedded view filters out the closed issue.
  await setIssueFilter(request, token, f, 'issue-open');
  const chat = await createStarterView(request, token, f.workspace, f.root, ViewLayout.AIChat, 'Issue review');
  const messages = `/api/chat/${f.workspace}/${chat}/message`;
  const question = await apiPost<{ message_id: number }>(request, token, messages + '/question', {
    content: 'Which issue needs attention?', message_type: MessageType.User,
  });
  const target = { source: 'appflowy', database_id: f.externalDatabase, database_view_id: view };

  // Store a deterministic answer through the chat API so reopening it exercises actual saved metadata.
  const saved = await apiPost<{ meta_data: { citation_id: string }[] }>(request, token, messages + '/answer', {
    question_message_id: question.message_id,
    content: 'The navigation reports are open. [Q1] [R1,R2,R3] [M1]',
    metadata: [
      { ...target, id: view, name: 'database_view_count', citation_id: 'Q1' },
      { ...target, id: row, name: 'database_row', database_row_id: row, citation_id: 'R1' },
      { ...target, database_view_id: embedded ? f.externalTab : f.mountedTab,
        id: row, name: 'database_row', database_row_id: row, citation_id: 'R2' },
      { ...target, database_view_id: embedded ? f.externalTab : f.mountedTab,
        id: otherRow, name: 'database_row', database_row_id: otherRow, title: otherReport, citation_id: 'R3' },
      { id: f.root, source: 'appflowy', name: 'document', title: 'Release plan', citation_id: 'M1' },
    ],
  });

  expect(saved.meta_data.map((citation) => citation.citation_id)).toEqual(['Q1', 'R1', 'R2', 'R3', 'M1']);
  const chatPath = `/app/${f.workspace}/${chat}`;

  answers.set(page, { chatPath, viewName, row, closedRow, titleField: f.titleField, embedded });
  await signInWithPasswordViaUi(page, email, password, 0, '/app/trash');
  await page.goto(chatPath);
  await expect(page.getByRole('button', { name: '2 sources found', exact: true })).toBeVisible();
  await expect(sourceChip(page)).toHaveCount(1);
  await expect(sourceChip(page)).toBeVisible();
  await expect(sourceChip(page).getByTestId('source-icon-database')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Release plan', exact: true }).getByTestId('source-icon-document')).toBeVisible();
  await ChatSelectors.messageBox(page).fill(draft);
});

When('I select the cited tab from that answer\'s database source', async ({ page }) => {
  await sourceChip(page).click();
  await expect(page.getByRole('menuitem')).toHaveCount(4);
  await expect(citedRow(page, 'Row R1')).toBeVisible();
  await expect(citedRow(page, 'Row R2', true)).toBeVisible();
  await page.getByRole('menuitem', { name: answer(page).viewName, exact: true }).click();
});

Then('the cited database displays the report row in the intended view', async ({ page }) => {
  const { row, titleField, closedRow, embedded } = answer(page);
  const panel = page.getByTestId('chat-source-panel');
  const title = panel.getByTestId(`grid-cell-${row}-${titleField}`);

  await expect(title).toBeVisible();
  await expect(title).toContainText(reportTitle);
  expect(new URL(page.url()).pathname).toBe(answer(page).chatPath);
  const closed = panel.getByTestId(`grid-cell-${closedRow}-${titleField}`);

  if (embedded) await expect(closed).toHaveCount(0);
  else await expect(closed).toBeVisible();
});

When('I return to the answer and select the cited report row', async ({ page }) => {
  await page.getByTestId('chat-source-panel').getByTestId('view-modal-close').click();
  await expectChatMessageBoxText(page, draft);
  await sourceChip(page).click();
  await citedRow(page, 'Row R1').click();
});

Then('the open row shows the report title', async ({ page }) => {
  const title = page.getByTestId('chat-source-panel').getByTestId('row-title-input');

  await expect(title).toBeVisible();
  await expect(title).toHaveText(reportTitle);
  expect(new URL(page.url()).pathname).toBe(answer(page).chatPath);
});

When('I open the row cited through the other view from the same source', async ({ page }) => {
  await page.getByTestId('chat-source-panel').getByTestId('view-modal-close').click();
  await sourceChip(page).click();
  await citedRow(page, otherReport, true).click();
});

Then('the side panel shows that row in the current conversation', async ({ page }) => {
  await expect(page.getByTestId('chat-source-panel').getByTestId('row-title-input')).toHaveText(otherReport);
  expect(new URL(page.url()).pathname).toBe(answer(page).chatPath);
});

When('I switch from the cited row to the release plan source', async ({ page }) => {
  await releasePlanChip(page).click();
});

Then('the side panel shows the cited document and closing it preserves my draft', async ({ page }) => {
  const panel = page.getByTestId('chat-source-panel');

  await expect(panel.getByText('Release work for the lighthouse.', { exact: true })).toBeVisible();
  await expect(panel.getByTestId('row-title-input')).toHaveCount(0);
  await panel.getByTestId('view-modal-close').click();
  await expect(panel).toHaveCount(0);
  await expectChatMessageBoxText(page, draft);
  expect(new URL(page.url()).pathname).toBe(answer(page).chatPath);
});

When('I open the release plan source and type', async ({ page }) => {
  await releasePlanChip(page).click();
  await typeIntoOpenedSource(page, pageTitle(page), releasePlan);
});

Then('the release plan keeps its name', async ({ page }) => {
  await expect(pageTitle(page)).toHaveText(releasePlan);
});

Then('Escape closes the panel and returns me to the release plan source', async ({ page }) => {
  await expectEscapeReturnsTo(page, releasePlanChip(page));
});

When('I open the report row from the database source and type', async ({ page }) => {
  await sourceChip(page).click();
  await citedRow(page, 'Row R1').click();
  await typeIntoOpenedSource(page, rowTitle(page), reportTitle);
});

Then('the report row keeps its name', async ({ page }) => {
  await expect(rowTitle(page)).toHaveText(reportTitle);
});

Then('Escape closes the panel and returns me to the database source', async ({ page }) => {
  await expectEscapeReturnsTo(page, sourceChip(page));
});
