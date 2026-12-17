import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

import { expect, type APIRequestContext, type Page, type Request, type TestInfo } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { ViewLayout } from '../../../src/application/types';
import { AuthorType, type ChatMessage } from '../../../src/components/chat/types/request';
import { signInWithPasswordViaUi } from '../../support/auth-flow-helpers';
import { expectChatMessageBoxText } from '../../support/chat-message-box';
import { apiGet, apiPatch, apiPost } from '../../support/dashboard-shared-helpers';
import { createFixtureGrid, readFixtureFolder } from '../../support/page-context-fixture';
import { readDocumentTextBlock } from '../../support/page-context-manifest';
import {
  createStarterActor, createStarterView, createStarterWorkspace, expectPendingSourceQuestion, expectSharedStarterHistory, getRecordedRequests,
  idForModel, readRecordedPrompt, selectFixtureChatModel, sendSharedQuestion, sourceReferenceReply, waitForSharedStarterQuestions,
} from '../../support/page-starter-questions';
import { shareFixturePage } from '../../support/rooted-page-context';
import { ChatSelectors } from '../../support/selectors';
import { reportsUncheckedTask } from '../../support/unchecked-task-answer';

const { Before, Given, When, Then } = createBdd();
const task = 'Transfer the cobalt barge to North Pier before noon';
const dispatchQuestion = 'Which Dispatch tasks are due for the cobalt barge transfer?';
const employees = ['Alex Chen', 'Priya Shah', 'Mateo Diaz'];
// Local inference may finish before the first NDJSON event is flushed. Cloud's default
// upstream deadline is six minutes, and the normal AI request deadline is five minutes.
const answerTimeoutMs = 6 * 60_000;

Before({ tags: '@page-starter-live' }, async ({ page, $testInfo }) => {
  $testInfo.setTimeout($testInfo.timeout + answerTimeoutMs);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
});

Before({ tags: '@page-source-boundary' }, async ({ $testInfo }) => {
  // These cases open the suggested database in a second tab and wait for its live grid.
  $testInfo.setTimeout($testInfo.timeout + 30_000);
});

Before({ tags: '@page-starter-questions and @reduced-motion' }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

async function createDispatch(request: APIRequestContext) {
  const owner = await createStarterActor(request);
  const reader = await createStarterActor(request);
  const { id: workspace, space } = await createStarterWorkspace(request, owner.token);
  const parent = await createStarterView(request, owner.token, workspace, space, ViewLayout.Document, 'Page ABC');
  const marker = `Beacon-${randomUUID().slice(0, 8)}`;
  const briefing = `The harbor radio code is ${marker}.`;
  const document = await createStarterView(request, owner.token, workspace, parent, ViewLayout.Document, 'Radio briefing', briefing);
  const grid = await createFixtureGrid(request, owner.token, workspace, parent, 'Dispatch tasks');
  const databasePath = `/api/workspace/${workspace}/database/${grid.database}`;
  const fields = await apiGet<{ id: string; name: string; field_type: string; is_primary: boolean }[]>(
    request, owner.token, databasePath + '/fields'
  );
  const name = fields.find((field) => field.is_primary);
  const done = fields.find((field) => field.name === 'Done' && field.field_type === 'Checkbox');

  if (!name || !done) throw new Error('The task grid needs a primary field and a Done checkbox');
  const row = await apiPost<string>(request, owner.token, databasePath + '/row', {
    cells: { [name.id]: task, [done.id]: false }, parse_link_as_link_preview: false,
  });

  await expect.poll(() => apiGet<{ id: string; cells: Record<string, unknown> }[]>(
    request, owner.token, databasePath + `/row/detail?with_doc=false&ids=${row}`
  ), { timeout: 30_000, message: 'The newly created dispatch row should be readable' })
    .toMatchObject([{ id: row, cells: { Name: task, Done: false } }]);
  const rows = await apiGet<{ id: string }[]>(request, owner.token, `/api/workspace/${workspace}/database/${grid.database}/row`);
  const folder = await readFixtureFolder(request, owner.token, workspace, parent);

  expect(rows.map((r) => r.id)).toEqual([...grid.initialRowIds, row]);
  expect(folder.children.map((v) => v.view_id).sort()).toEqual([document, grid.container].sort());
  await shareFixturePage(request, owner.token, workspace, parent, reader.email);
  return { owner, reader, workspace, space, parent, marker, briefing, document, grid, row };
}

type Dispatch = Awaited<ReturnType<typeof createDispatch>>;
type Scenario = Dispatch & {
  opened?: { chat: string; questions: string[]; selected: string };
  answer?: Awaited<ReturnType<typeof sendSharedQuestion>>;
  employees?: {
    grid: Awaited<ReturnType<typeof createFixtureGrid>>;
    nameField: string;
    saved: { source_mode: string; rag_ids: string[] };
  };
  namesTurn?: { question: string; answer: Awaited<ReturnType<typeof sendSharedQuestion>> };
  departments?: Awaited<ReturnType<typeof createFixtureGrid>>;
  sourceQuestion?: string;
  discoveryQuestion?: string;
};

const scenarios = new WeakMap<Page, Scenario>();

function scenario(page: Page) {
  const state = scenarios.get(page);

  if (!state) throw new Error('Page ABC has not been created');
  return state;
}

function openedChat(state: Scenario) {
  if (!state.opened) throw new Error('The new chat has not requested its starter questions');
  return state.opened;
}

function answerReceived(state: Scenario) {
  if (!state.answer) throw new Error('The new chat has not answered the selected question');
  return state.answer;
}

function recorder() {
  return new URL('/requests', process.env.APPFLOWY_E2E_MODEL_RECORDER_URL);
}

async function attachAnswer(testInfo: TestInfo, state: Scenario, provider: Record<string, unknown> = {}) {
  const { chat, questions, selected } = openedChat(state);
  const { citations, finalText } = answerReceived(state);
  const proof = testInfo.outputPath('page-abc-chat.json');

  await writeFile(proof, JSON.stringify({
    email: state.owner.email, workspace: state.workspace, parent: state.parent, chat, document: state.document,
    grid: state.grid, row: state.row, questions, selected, ...provider, answer: finalText, citations,
  }, null, 2));
  await testInfo.attach('page-abc-chat', { path: proof, contentType: 'application/json' });
}

Given('Page ABC has a radio briefing and a dispatch database with a cobalt barge task', async ({ page, request }) => {
  scenarios.set(page, await createDispatch(request));
});

When('I create and open a chat under Page ABC', async ({ page, request, $testInfo }) => {
  const state = scenario(page);
  const { owner, workspace, parent, document, grid } = state;
  const chat = await createStarterView(request, owner.token, workspace, parent, ViewLayout.AIChat, 'Dispatch chat');
  const folder = await readFixtureFolder(request, owner.token, workspace, parent);

  expect(folder.children.map((v) => v.view_id).sort()).toEqual([document, grid.container, chat].sort());
  await signInWithPasswordViaUi(page, owner.email, owner.password, 0, '/app/trash');
  const [response] = await Promise.all([
    waitForSharedStarterQuestions(page, workspace, chat, parent),
    page.goto(`/app/${workspace}/${chat}`),
  ]);

  expect(new URL(response.url()).searchParams.get('page_context_id')).toBe(parent);
  expect(new URL(response.url()).searchParams.get('shared')).toBe('true');
  expect(response.status()).toBe(200);
  const body = await response.json();

  expect(body).toMatchObject({ code: 0, data: { shared: true, questions: expect.any(Array) } });
  const questions: string[] = body.data.questions;
  const selected = questions.find((question) => /cobalt barge/i.test(question));

  expect(selected).toBeDefined();
  state.opened = { chat, questions, selected: selected! };
  await $testInfo.attach('page-abc-fixture', {
    body: JSON.stringify({ account: owner.email, chatUrl: page.url(), workspace, parent, chat }, null, 2),
    contentType: 'application/json',
  });

  await selectFixtureChatModel(page, request, owner.token, workspace, chat);
});

Then('its sources are the direct briefing and dispatch database', async ({ page, request }) => {
  const state = scenario(page);
  const path = `/api/chat/${state.workspace}/${openedChat(state).chat}/settings`;
  const settings = await apiGet<{ source_mode: string; rag_ids: string[] }>(request, state.owner.token, path);

  expect(settings.source_mode).toBe('inherited_parent');
  expect([...settings.rag_ids].sort()).toEqual([state.document, state.grid.container].sort());
  await expect(page.getByTestId('chat-input-related-views')).toHaveText('2');
});

Given('a nested briefing also contains a harbor radio code', async ({ page, request }) => {
  const state = scenario(page);

  await createStarterView(request, state.owner.token, state.workspace, state.document, ViewLayout.Document,
    'Nested radio briefing', 'The harbor radio code is Beacon-deadbeef.');
});

Then('the answer cites the direct briefing and stays within the inherited sources', async ({ page }) => {
  const state = scenario(page);
  const { finalText, citations } = answerReceived(state);

  expect(finalText).toContain(state.marker);
  expect(finalText).not.toContain('Beacon-deadbeef');
  expect(citations).toContainEqual(expect.objectContaining({ view_id: state.document }));
  expect(citations.every((source) => source.view_id === state.document || source.view_id === state.grid.tab)).toBe(true);
  await expect(page.getByTestId('chat-input-related-views')).toHaveText('2');
});

async function chooseWorkspaceSources(page: Page, request: APIRequestContext, state: Scenario) {
  const path = `/api/chat/${state.workspace}/${openedChat(state).chat}/settings`;

  await apiPost(request, state.owner.token, path, { source_mode: 'workspace', full_workspace: true, rag_ids: [] });
  await page.reload();
  await expect(page.getByTestId('chat-input-related-views')).toHaveText('All');
}

Then('the chat offers questions about the radio code and the cobalt barge task', async ({ page }) => {
  const state = scenario(page);
  const { questions, selected } = openedChat(state);

  expect(questions).toHaveLength(2);
  expect(questions).toContainEqual(expect.stringMatching(/radio code/i));
  expect(selected).not.toMatch(/radio code/i);
  for (const question of questions) {
    await expect(page.getByRole('button', { name: question, exact: true })).toBeVisible();
  }
});

Then('the starter questions fade in together', async ({ page }) => {
  const starters = page.getByTestId('chat-starter-questions');

  await expect(starters).toHaveCSS('animation-name', 'enter');
  await expect(starters).toHaveCSS('animation-duration', '0.2s');
});

Then('the starter questions appear without animation', async ({ page }) => {
  await expect(page.getByTestId('chat-starter-questions')).toHaveCSS('animation-name', 'none');
});

Then('the shared chat composer has no private question controls', async ({ page }) => {
  await expect(page.getByTestId('chat-input-send')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask privately' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Saved private exchanges' })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Save this exchange privately' })).toHaveCount(0);
});

Given('the AI has not received any context from opening this chat', async ({ page, request }) => {
  expect(await getRecordedRequests(request, recorder(), scenario(page).marker)).toHaveLength(0);
});

When('I select the suggested question about the cobalt barge task', async ({ page }) => {
  const state = scenario(page);
  const { chat, selected } = openedChat(state);

  state.answer = await sendSharedQuestion(page, state.workspace, chat, selected, answerTimeoutMs, state.parent);
});

Given('a shared Employees database sits beside Page ABC and the chat has zero selected pages', async ({ page, request }) => {
  const state = scenario(page);
  const { owner, reader, workspace, space } = state;
  const grid = await createFixtureGrid(request, owner.token, workspace, space, 'Employees', 'Grid');
  const directory = await readFixtureFolder(request, owner.token, workspace, grid.container);

  expect(directory.name).toBe('Employees');
  expect(directory.children).toEqual(expect.arrayContaining([expect.objectContaining({ view_id: grid.tab, name: 'Grid' })]));
  const path = `/api/workspace/${workspace}/database/${grid.database}`;
  const fields = await apiGet<{ id: string; is_primary: boolean }[]>(request, owner.token, path + '/fields');
  const name = fields.find((field) => field.is_primary);

  if (!name) throw new Error('The Employees database has no primary field');
  for (const [i, id] of grid.initialRowIds.entries()) {
    await apiPatch(request, owner.token, path + '/row/' + id, { cells: { [name.id]: employees[i] } });
  }

  await expect.poll(async () => {
    const details = await apiGet<{ cells: { Name: string } }[]>(
      request, owner.token, path + '/row/detail?with_doc=false&ids=' + grid.initialRowIds.join(','),
    );

    return details.map((row) => row.cells.Name).sort();
  }, { timeout: 30_000, message: 'The Employees view should contain the saved names' }).toEqual([...employees].sort());
  await shareFixturePage(request, owner.token, workspace, grid.container, reader.email);
  await chooseWorkspaceSources(page, request, state);
  const saved = await apiGet<{ source_mode: string; rag_ids: string[] }>(
    request, owner.token, `/api/chat/${workspace}/${openedChat(state).chat}/settings`
  );

  expect(saved.source_mode).toBe('workspace');
  await expect(page.getByTestId('chat-input-related-views')).toHaveText('All');
  state.employees = { grid, nameField: name.id, saved };
});

Given('Employees and 5000_employees both appear in workspace title search', async ({ page, request }) => {
  const { workspace, space, owner, employees: fixture } = scenario(page);

  if (!fixture) throw new Error('The Employees database has not been created');
  const numbered = await createFixtureGrid(request, owner.token, workspace, space, '5000_employees');
  const params = new URLSearchParams({ query: 'empplyees', mode: 'keyword', score: '0', 'search_fields[0]': 'title' });

  await expect.poll(async () => {
    const hits = await apiGet<{ object_id: string }[]>(request, owner.token, `/api/search/${workspace}?${params}`);

    return [fixture.grid.container, numbered.container].every((id) => hits.some((hit) => hit.object_id === id));
  }, { timeout: 30_000, message: 'Employees should be available in workspace title search' }).toBe(true);
});

When('I type the database question {string}', async ({ page }, question: string) => {
  const state = scenario(page);

  state.answer = await sendSharedQuestion(page, state.workspace, openedChat(state).chat, question, answerTimeoutMs);
});

Given('the Employees rows have searchable status values', async ({ page, request }) => {
  const { owner, workspace, employees: roster } = scenario(page);

  if (!roster) throw new Error('The employee directory was not created');
  const path = `/api/workspace/${workspace}/database/${roster.grid.database}`;
  const status = await apiPost<string>(request, owner.token, path + '/fields', { name: 'Lifecycle', field_type: 0 });

  for (const [i, row] of roster.grid.initialRowIds.entries()) {
    await apiPatch(request, owner.token, path + '/row/' + row, { cells: { [status]: i === 0 ? 'On leave' : 'Onboarding' } });
  }

  await expect.poll(async () => {
    const rows = await apiGet<{ cells: { Lifecycle?: string } }[]>(
      request, owner.token, path + '/row/detail?with_doc=false&ids=' + roster.grid.initialRowIds.join(','),
    );

    return rows.map((row) => row.cells.Lifecycle).sort();
  }, { timeout: 30_000, message: 'The Employees view should contain the saved statuses' }).toEqual(['On leave', 'Onboarding', 'Onboarding']);

  const query = new URLSearchParams({ query: 'Employees', mode: 'keyword', score: '0', 'search_fields[0]': 'title' });

  await expect.poll(async () => {
    const hits = await apiGet<{ object_id: string }[]>(request, owner.token, `/api/search/${workspace}?${query}`);

    return hits.some((hit) => hit.object_id === roster.grid.container);
  }, { timeout: 30_000, message: 'Workspace search should find the Employees directory' }).toBe(true);
});

Then('the saved summary shows a current employee status and cites Employees', async ({ page }) => {
  const state = scenario(page);
  const { answerId, finalText, citations } = answerReceived(state);

  if (!state.employees) throw new Error('The employee directory was not created');
  expect(finalText).toMatch(/on leave|onboarding/i);
  expect(citations).toContainEqual(expect.objectContaining({ database_id: state.employees.grid.database }));
  await page.reload();
  const reply = page.locator(`[data-message-id="${answerId}"]`);

  await expect(reply.locator('[data-slate-editor="true"]')).toContainText(/on leave|onboarding/i);
  await expect(reply.getByRole('button', { name: 'Employees', exact: true })).toBeVisible();
  await expect(reply.getByTestId('chat-source-failure')).toHaveCount(0);
});

Given('a shared Departments database has annual budgets and zero pages are selected', async ({ page, request }) => {
  const state = scenario(page);
  const { owner, workspace, reader, space } = state;
  const grid = await createFixtureGrid(request, owner.token, workspace, space, 'Departments', 'Grid');
  const path = `/api/workspace/${workspace}/database/${grid.database}`;
  const field = await apiPost<string>(request, owner.token, path + '/fields', {
    name: 'Annual Budget', field_type: 1, type_option_data: { format: 1, symbol: '$', scale: 0, name: 'Number' },
  });
  const target = await apiPost<string>(request, owner.token, path + '/fields', {
    name: 'Headcount Target', field_type: 1,
  });

  for (const [i, value] of ['1200.10', '-0.03'].entries()) {
    await apiPatch(request, owner.token, path + '/row/' + grid.initialRowIds[i], {
      cells: { [field]: value, [target]: ['74', '63'][i] },
    });
  }

  await shareFixturePage(request, owner.token, workspace, grid.container, reader.email);
  if (!state.employees) await chooseWorkspaceSources(page, request, state);
  await expect(page.getByTestId('chat-input-related-views')).toHaveText('All');
  state.departments = grid;
});

Then('the Departments answer is {string} and cites the database', async ({ page }, expected: string) => {
  const state = scenario(page);
  const { answerId, citations } = answerReceived(state);

  if (!state.departments) throw new Error('Departments was not created');
  expect(citations).toEqual([expect.objectContaining({
    view_id: state.departments.tab, database_id: state.departments.database,
  })]);
  const reply = page.locator(`[data-message-id="${answerId}"]`);

  await expect(reply.locator('[data-slate-editor="true"]')).toHaveText(expected);
  await expect(reply.getByRole('button', { name: 'Departments', exact: true })).toBeVisible();
});

Then('the budget answer and its source are still visible after reload', async ({ page }) => {
  const { answerId } = answerReceived(scenario(page));

  await page.reload();
  const reply = page.locator(`[data-message-id="${answerId}"]`);

  await expect(reply.locator('[data-slate-editor="true"]')).toHaveText('$1,200.07');
  await expect(reply.getByRole('button', { name: 'Departments', exact: true })).toBeVisible();
  await expect(page.getByTestId('chat-input-related-views')).toHaveText('All');
});

Then('the chat gives the verified roster count with one database source', async ({ page }) => {
  const state = scenario(page);
  const { answerId, finalText, citations } = answerReceived(state);

  if (!state.employees) throw new Error('The employee directory was not created');
  expect(finalText.trim()).toBe('3');
  expect(citations).toEqual([expect.objectContaining({
    source_kind: 'database_view_count', view_id: state.employees.grid.tab, database_id: state.employees.grid.database,
  })]);
  const reply = page.locator(`[data-message-id="${answerId}"]`);

  await expect(reply.locator('[data-slate-editor="true"]')).toHaveText('3');
  await expect(reply.getByRole('button', { name: '1 source found', exact: true })).toBeVisible();
  await expect(reply.getByRole('button', { name: 'Employees', exact: true })).toBeVisible();
});

Then('the chat asks which database to count with no sources or retry action', async ({ page }) => {
  const { answerId, finalText, citations } = answerReceived(scenario(page));

  expect(finalText).toBe('Which database should I count? Send me its name.');
  expect(citations).toEqual([]);
  await page.reload();
  const reply = page.locator(`[data-message-id="${answerId}"]`);

  await expect(reply.getByText(finalText, { exact: true })).toBeVisible();
  await expect(reply.getByRole('button', { name: /sources? found|retry/i })).toHaveCount(0);
  await expect(page.getByText('Workspace access information is out of sync.', { exact: false })).toHaveCount(0);
});

Then('the answer gives the exact headcount and cites the Employees database with zero pages still selected', async ({ page, request, $testInfo }) => {
  const state = scenario(page);
  const { finalText, citations, questionId, answerId } = answerReceived(state);

  if (!state.employees) throw new Error('The employee directory was not created');
  const { grid, nameField, saved } = state.employees;
  const proof = $testInfo.outputPath('employee-headcount.json');

  await writeFile(proof, JSON.stringify({
    account: state.owner.email, chatUrl: page.url(), questionId, answerId,
    databaseId: grid.database, viewId: grid.tab, answer: finalText, citations,
  }, null, 2));
  await $testInfo.attach('employee-headcount', { path: proof, contentType: 'application/json' });
  expect(finalText.trim()).toBe('3');
  expect(citations).toEqual([expect.objectContaining({
    source_kind: 'database_view_count', view_id: grid.tab, database_id: grid.database,
  })]);
  const reply = page.locator(`[data-message-id="${answerId}"]`);
  const expectCountWithSource = async () => {
    await expect(reply.locator('[data-slate-editor="true"]')).toHaveText('3');
    await expect(reply.getByRole('button', { name: '1 source found', exact: true })).toBeVisible();
    await expect(reply.getByRole('button', { name: 'Employees', exact: true })).toHaveCount(1);
    await expect(reply.getByRole('log')).toHaveCount(0);
    await expect(reply.getByText('Answer activity', { exact: true })).toHaveCount(0);
  };

  await expectCountWithSource();
  await expect(page.getByTestId('chat-input-related-views')).toHaveText('All');
  const after = await apiGet<{ source_mode: string; rag_ids: string[] }>(
    request, state.owner.token, `/api/chat/${state.workspace}/${openedChat(state).chat}/settings`
  );

  expect(after).toMatchObject({ source_mode: saved.source_mode, rag_ids: saved.rag_ids });
  const screenshot = $testInfo.outputPath('employee-headcount.png');

  await page.screenshot({ path: screenshot });
  await $testInfo.attach('employee-headcount-chat', { path: screenshot, contentType: 'image/png' });

  await page.reload();
  await expectCountWithSource();
  await openEmployeesSource(page, answerId, grid, nameField);
  const rosterScreenshot = $testInfo.outputPath('employee-directory.png');

  await page.getByTestId('database-grid').first().screenshot({ path: rosterScreenshot });
  await $testInfo.attach('employee-directory', { path: rosterScreenshot, contentType: 'image/png' });
});

async function openEmployeesSource(page: Page, answerId: number, grid: Dispatch['grid'], nameField: string) {
  const directory = page.locator(`[data-message-id="${answerId}"]`).getByRole('button', { name: 'Employees', exact: true });
  const groupsRows = (await directory.getAttribute('aria-haspopup')) === 'menu';

  await directory.click();
  if (groupsRows) await page.getByRole('menuitem', { name: 'View database', exact: true }).click();
  const roster = page.getByTestId('chat-source-panel').getByTestId('database-grid').first();

  await expect(roster).toHaveAttribute('data-row-count', String(employees.length), { timeout: 30_000 });
  for (const [i, row] of grid.initialRowIds.entries()) {
    await expect(roster.getByTestId(`grid-cell-${row}-${nameField}`)).toContainText(employees[i]);
  }
}

When('I return to the chat and ask {string}', async ({ page }, question: string) => {
  const state = scenario(page);
  const { chat } = openedChat(state);

  await expect(page).toHaveURL(new URL(`/app/${state.workspace}/${chat}`, page.url()).href);
  await page.getByTestId('chat-source-panel').getByTestId('view-modal-close').click();
  await expect(page.locator(`[data-message-id="${answerReceived(state).answerId}"] [data-slate-editor]`)).toHaveText('3');
  const questionPosts: Request[] = [];
  const recordQuestion = (request: Request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === `/api/chat/${state.workspace}/${chat}/message/question`) {
      questionPosts.push(request);
    }
  };

  page.on('request', recordQuestion);
  try {
    state.namesTurn = { question, answer: await sendSharedQuestion(page, state.workspace, chat, question, answerTimeoutMs) };
  } finally {
    page.off('request', recordQuestion);
  }

  expect(questionPosts.map((entry) => entry.postDataJSON().content)).toEqual([question]);
});

Then('the single saved follow-up names each employee and its database link opens those rows', async ({ page, request, $testInfo }) => {
  const state = scenario(page);

  if (!state.employees || !state.namesTurn) throw new Error('The employee names follow-up has not been answered');
  const { grid, nameField } = state.employees;
  const { question, answer } = state.namesTurn;
  const { questionId, answerId, finalText, citations } = answer;
  const { chat } = openedChat(state);
  const transcript = page.locator('#messages-scroller');
  const reply = transcript.locator(`[data-message-id="${answerId}"]`);
  const expectNames = async () => {
    await expect(transcript.getByText(question, { exact: true })).toHaveCount(1);
    for (const name of employees) await expect(reply.locator('[data-slate-editor]')).toContainText(name);
    await expect(reply.getByRole('button', { name: '1 source found', exact: true })).toBeVisible();
    await expect(reply.getByRole('button', { name: 'Employees', exact: true })).toHaveCount(1);
    await expect(reply.getByRole('log')).toHaveCount(0);
  };

  await $testInfo.attach('employee-names', {
    body: JSON.stringify({ questionId, answerId, finalText, citations }, null, 2),
    contentType: 'application/json',
  });
  expect(finalText.trim().split('\n').sort()).toEqual(employees.map((name) => `- ${name}`).sort());
  expect(citations).toEqual([expect.objectContaining({
    source_kind: 'database_field_values', database_id: grid.database, view_id: grid.tab,
  })]);
  await expectNames();
  const { messages } = await apiGet<{ messages: ChatMessage[] }>(
    request, state.reader.token, `/api/chat/${state.workspace}/${chat}/message`
  );

  expect(messages).toHaveLength(4);
  expect(messages.filter((message) => message.content === question)).toMatchObject([
    { message_id: questionId, author: { author_type: AuthorType.Human } },
  ]);
  expect(messages.find((message) => message.message_id === answerId)).toMatchObject({
    author: { author_type: AuthorType.AI }, content: finalText, meta_data: expect.arrayContaining(citations),
  });

  await page.reload();
  await expectNames();
  await expect(page.getByTestId('chat-input-related-views')).toHaveText('All');
  await page.screenshot({ path: $testInfo.outputPath('employee-names-answer.png') });
  await openEmployeesSource(page, answerId, grid, nameField);
  await page.screenshot({ path: $testInfo.outputPath('employee-names-source.png') });
});

Then('the conversation shows my selected question exactly once as a user message', async ({ page }) => {
  const { questions, selected } = openedChat(scenario(page));
  const conversation = page.locator('#messages-scroller');
  const sent = conversation.locator('[data-message-id]').getByText(selected, { exact: true });

  await expect(sent).toHaveCount(1);
  await expect(sent).toBeVisible();
  for (const question of questions) {
    await expect(conversation.getByRole('button', { name: question, exact: true })).toHaveCount(0);
  }
});

Then('the answer cites the task row and reports it unfinished without exposing internal field IDs', async ({ page, request, $testInfo }) => {
  const state = scenario(page);
  const { finalText, citations } = answerReceived(state);
  const rows = citations.filter((c) => c.source_kind === 'database_row');

  expect(rows).toMatchObject([{ database_id: state.grid.database, view_id: state.grid.tab, database_row_id: state.row }]);
  expect(citations.some((c) => c.source_kind === 'database_view_count')).toBe(false);
  expect(finalText).toContain(`[${rows[0].citation_id}]`);
  const fields = await apiGet<{ id: string; name: string }[]>(
    request, state.owner.token, `/api/workspace/${state.workspace}/database/${state.grid.database}/fields`
  );

  await attachAnswer($testInfo, state, { fields });
  expect(fields.map((field) => field.name)).toEqual(expect.arrayContaining(['Name', 'Done']));
  for (const { id } of fields) {
    expect(finalText.toLowerCase()).not.toContain(id.toLowerCase());
  }

  expect(finalText).toMatch(/\b(?:barge|north pier|noon|midday)\b/i);
  expect(reportsUncheckedTask(finalText), finalText).toBe(true);
  const reply = page.locator(`#messages-scroller [data-message-id="${answerReceived(state).answerId}"]`);

  const answerText = reply.locator('[data-slate-editor="true"]');

  await expect(answerText).toBeVisible();
  await expect(answerText).toContainText(/\b(?:barge|north pier|noon|midday)\b/i, { useInnerText: true });
  await expect(reply.getByRole('button', { name: /dispatch tasks|database.row|grid/i })).toBeVisible();
  if (process.env.PLAYWRIGHT_VIDEO === 'on') {
    await page.screenshot({ path: $testInfo.outputPath('shared-starter-answer.png') });
  }
});

Then('the answer includes the radio code and the task with a citation for each', async ({ page }) => {
  const state = scenario(page);
  const { finalText, citations } = answerReceived(state);
  const document = citations.find((c) => c.source_kind === 'document' && c.view_id === state.document);
  const row = citations.find((c) => c.source_kind === 'database_row' && c.database_row_id === state.row);

  expect(document).toMatchObject({ block_id: expect.any(String) });
  expect(row).toMatchObject({ database_id: state.grid.database, view_id: state.grid.tab });
  expect(finalText).toContain(state.briefing);
  expect(finalText).toContain(task);
  const reply = page.locator(`#messages-scroller [data-message-id="${answerReceived(state).answerId}"]`);

  await expect(reply).toContainText(state.briefing);
  await expect(reply).toContainText(task);
  for (const source of [document!, row!]) {
    expect(finalText).toContain(`[${source.citation_id}]`);
  }

  await expect(reply.getByRole('button', { name: /radio briefing|document/i })).toBeVisible();
  await expect(reply.getByRole('button', { name: /dispatch tasks|database.row|grid/i })).toBeVisible();
});

Then('another reader opens the chat and sees the saved user message and answer', async ({ browser, page, request, $testInfo }) => {
  const state = scenario(page);
  const { workspace, reader } = state;
  const { chat, selected } = openedChat(state);
  const turn = answerReceived(state);

  await expectSharedStarterHistory(request, reader.token, workspace, chat, selected, turn);
  const size = { width: 1440, height: 900 };
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: size,
    ...(process.env.PLAYWRIGHT_VIDEO === 'on' && { recordVideo: { dir: $testInfo.outputPath('reader-video'), size } }),
  });
  const readerPage = await context.newPage();

  try {
    await signInWithPasswordViaUi(readerPage, reader.email, reader.password, 0, `/app/${workspace}/${chat}`);
    const transcript = readerPage.locator('#messages-scroller');

    await expect(transcript.locator(`[data-message-id="${turn.questionId}"]`).getByText(selected, { exact: true })).toBeVisible();
    const reply = transcript.locator(`[data-message-id="${turn.answerId}"]`);

    await expect(reply).toContainText(/\b(?:barge|north pier|noon|midday)\b/i);
    await expect(reply).not.toContainText(/database[_＿]row/);
    await expect(transcript.locator('[data-message-id]')).toHaveCount(2);
    await expect(readerPage.getByText('Request failed with status code 403', { exact: true })).toHaveCount(0, { timeout: 500 });
  } finally {
    await context.close();
    const video = readerPage.video();

    if (video) await $testInfo.attach('shared-reader', { path: await video.path(), contentType: 'video/webm' });
  }
});

Then('the AI received the briefing and only the selected database row', async ({ page, request, $testInfo }) => {
  const state = scenario(page);
  const { selected } = openedChat(state);
  const { citations } = answerReceived(state);
  const recorded = await getRecordedRequests(request, recorder(), state.marker);
  const prompt = readRecordedPrompt(recorded);

  expect(prompt.question).toBe(selected);
  expect(prompt.evidence.sources.map((s) => s.kind).sort()).toEqual(['database_row', 'document']);
  expect(prompt.evidence.row_query).toBeUndefined();
  const document = prompt.evidence.sources.find((s) => s.kind === 'document')!;
  const row = prompt.evidence.sources.find((s) => s.kind === 'database_row')!;

  expect(document).toMatchObject({ page: idForModel(state.document), text: state.briefing });
  expect(row).toMatchObject({ page: idForModel(state.grid.tab), row: idForModel(state.row) });
  const serialized = JSON.stringify(prompt);

  for (const blankRowId of state.grid.initialRowIds) {
    expect(serialized).not.toContain(idForModel(blankRowId));
  }

  // Read the generated field IDs from the database API independently of the captured model request.
  const fields = await apiGet<{ id: string; name: string }[]>(request, state.owner.token,
    `/api/workspace/${state.workspace}/database/${state.grid.database}/fields`);
  const expected: Record<string, string | boolean | null> = { Name: task, Done: false, Type: null };

  expect(fields.map((field) => field.name).sort()).toEqual(Object.keys(expected).sort());
  for (const field of fields) expect(serialized).not.toContain(field.id);
  expect(JSON.parse(row.text)).toEqual(expected);
  const { blockId } = await readDocumentTextBlock(
    request, state.owner.token, state.workspace, state.document, 'paragraph', state.briefing,
  );

  expect(citations).toEqual(expect.arrayContaining([
    expect.objectContaining({ citation_id: document.alias, block_id: blockId, view_id: state.document }),
    expect.objectContaining({
      citation_id: row.alias, database_row_id: state.row, view_id: state.grid.tab,
      field_ids: expect.arrayContaining(fields.map((field) => field.id)),
    }),
  ]));
  await attachAnswer($testInfo, state, { providerSources: prompt.evidence.sources, providerCalls: recorded.length });
});

function dispatchLinkQuestion(page: Page, state: Scenario) {
  const link = new URL(`/app/${state.workspace}/${state.grid.container}?v=${state.grid.tab}`, page.url());

  return `Which task is recorded in ${link.href}?`;
}

Given("the radio briefing is the chat's only selected source", async ({ page, request }) => {
  const state = scenario(page);
  const { chat } = openedChat(state);

  await apiPost(request, state.owner.token, `/api/chat/${state.workspace}/${chat}/settings`, {
    source_mode: 'selected', full_workspace: false, rag_ids: [state.document],
  });
  await page.reload();
  await expect(page.getByTestId('chat-input-related-views')).toHaveText('1');
});

async function previewQuestion(
  page: Page, state: Scenario, question: string,
  expected: { confirm: false; view_ids: string[]; question?: string }, expectedIds = [state.grid.tab]
) {
  const endpoint = `/api/chat/${state.workspace}/${openedChat(state).chat}/source-references`;

  state.sourceQuestion = question;
  state.discoveryQuestion = expected.question;
  // While Cloud is busy, the chat sends a question without offering sources. Wait until this
  // read-only check has an answer before the one real send.
  await expect(async () => {
    await apiPost(page.request, state.owner.token, endpoint, expected);
  }).toPass({ timeout: 30_000 });
  await ChatSelectors.messageBox(page).fill(question);
  const [preview] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === endpoint),
    page.getByTestId('chat-input-send').click(),
  ]);

  expect(new URL(preview.url()).searchParams.get('interaction_version')).toBe('1');
  expect(preview.request().postDataJSON()).toEqual(expected);
  expect(preview.status()).toBe(200);
  const result = await preview.json();

  expect(result.code).toBe(0);
  expect(result.data.references.map((ref: { view_id: string }) => ref.view_id).sort()).toEqual([...expectedIds].sort());
  await expectPendingSourceQuestion(page, question);
}

When('I ask about a link to the dispatch database', async ({ page }) => {
  const state = scenario(page);

  await previewQuestion(page, state, dispatchLinkQuestion(page, state), { confirm: false, view_ids: [state.grid.tab] });
});

Given('the workspace wiki finds the dispatch database', async ({ request, page }) => {
  const state = scenario(page);

  // This new folder and its index can advance separately. Wait for consecutive read-only
  // previews to agree before exercising the single real send.
  const endpoint = `/api/chat/${state.workspace}/${openedChat(state).chat}/source-references`;

  let consecutiveMatches = 0;

  await expect.poll(async () => {
    const result = await apiPost<{ references: { view_id: string }[] }>(request, state.owner.token, endpoint, {
      confirm: false, view_ids: [], question: dispatchQuestion,
    });

    const matches = result.references.length === 1 && result.references[0].view_id === state.grid.tab;

    consecutiveMatches = matches ? consecutiveMatches + 1 : 0;
    return consecutiveMatches;
  }, { timeout: 30_000, intervals: [500, 1_000] }).toBe(2);
});

When('I ask about Dispatch tasks in plain language', async ({ page }) => {
  const state = scenario(page);

  await previewQuestion(page, state, dispatchQuestion, { confirm: false, view_ids: [], question: dispatchQuestion });
});

Then('the chat asks to add the dispatch database before sending my question', async ({ page, request }) => {
  const state = scenario(page);
  const { chat } = openedChat(state);

  const reply = sourceReferenceReply(page);

  await expect(reply.getByRole('checkbox', { name: 'Dispatch tasks', exact: true })).toBeChecked();
  const link = reply.getByRole('link', { name: 'Dispatch tasks', exact: true });
  const [sourcePage] = await Promise.all([page.waitForEvent('popup'), link.click()]);

  try {
    await expect(sourcePage.getByTestId('database-grid').first()).toBeVisible({ timeout: 30_000 });
    await expect(sourcePage.getByText(task, { exact: true }).first()).toBeVisible();
  } finally {
    await sourcePage.close();
  }

  await expectPendingSourceQuestion(page, state.sourceQuestion!);
  const { messages } = await apiGet<{ messages: unknown[] }>(
    request, state.owner.token, `/api/chat/${state.workspace}/${chat}/message`
  );

  expect(messages).toHaveLength(0);
});

When('I edit the pending question and send the revised draft again', async ({ page }) => {
  await sourceReferenceReply(page).getByRole('button', { name: 'Edit message', exact: true }).click();
  await expect(page.getByTestId('chat-pending-turn')).toHaveCount(0);
  const state = scenario(page);
  const question = dispatchLinkQuestion(page, state);

  await expectChatMessageBoxText(page, question);
  const revised = question.replace('Which task', 'Which unfinished task');

  await previewQuestion(page, state, revised, { confirm: false, view_ids: [state.grid.tab] });
  await expect(sourceReferenceReply(page)).toContainText('Dispatch tasks');
});

When('I send a question with links to Dispatch tasks and a second document', async ({ page, request }) => {
  const state = scenario(page);
  const tides = await createStarterView(request, state.owner.token, state.workspace, state.parent,
    ViewLayout.Document, 'Tide log', 'The next high tide is at noon.');
  const documentUrl = new URL(`/app/${state.workspace}/${tides}`, page.url());
  const dbUrl = new URL(`/app/${state.workspace}/${state.grid.container}?v=${state.grid.tab}`, page.url());
  const question = `Which task in ${dbUrl.href} is due before the high tide in ${documentUrl.href}?`;
  const ids = [state.grid.tab, tides];

  await previewQuestion(page, state, question, { confirm: false, view_ids: ids }, ids);
});

When('I select only the Dispatch tasks database in the reply', async ({ page }) => {
  const reply = sourceReferenceReply(page);
  const add = reply.getByRole('button', { name: 'Add and send' });
  const database = reply.getByRole('checkbox', { name: 'Dispatch tasks', exact: true });
  const tides = reply.getByRole('checkbox', { name: 'Tide log', exact: true });
  const databaseRow = reply.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Dispatch tasks', exact: true }) });
  const checkedIcon = databaseRow.getByTestId('checkbox-checked-icon');
  const iconSize = await page.evaluate(() => `${parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.25}px`);

  await expect(reply.getByRole('checkbox')).toHaveCount(2);
  await expect(checkedIcon).toBeVisible();
  await expect(checkedIcon).toHaveCSS('width', iconSize);
  await expect(checkedIcon).toHaveCSS('height', iconSize);
  await expect(database).toHaveCSS('opacity', '0');
  await expect(database).toBeChecked();
  await expect(tides).toBeChecked();
  await expect(reply).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(database).toBeFocused();
  await tides.uncheck();
  await database.focus();
  await page.keyboard.press('Space');
  await expect(database).not.toBeChecked();
  await expect(databaseRow.getByTestId('checkbox-unchecked-icon')).toBeVisible();
  await expect(database).toBeFocused();
  await expect(add).toBeDisabled();
  await page.keyboard.press('Space');
  await expect(database).toBeChecked();
  await expect(databaseRow.getByTestId('checkbox-checked-icon')).toBeVisible();
  await expect(add).toBeEnabled();
  await expect(tides).not.toBeChecked();
  await page.keyboard.press('Tab');
  await expect(reply.getByRole('link', { name: 'Dispatch tasks', exact: true })).toBeFocused();
});

// A future contract is simulated on this response only. Authorization, chat settings and
// the eventual question use the public Cloud API and are checked again as a second reader.
const futureSourceText = 'The dispatch database may help with this question.';

When('I send a linked question and the server returns a future interaction type', async ({ page }) => {
  const state = scenario(page);
  const endpoint = `/api/chat/${state.workspace}/${openedChat(state).chat}/source-references`;
  const question = dispatchLinkQuestion(page, state);

  await page.route((url) => url.pathname === endpoint, async (route) => {
    const upstream = await route.fetch();
    const body = await upstream.json();

    expect(route.request().postDataJSON()).toEqual({ confirm: false, view_ids: [state.grid.tab] });
    expect(new URL(route.request().url()).searchParams.get('interaction_version')).toBe('1');
    expect(body).toMatchObject({ code: 0, data: { references: [{ view_id: state.grid.tab }] } });
    await route.fulfill({ response: upstream, json: { ...body, data: {
      ...body.data, message: { content: futureSourceText, interaction: { version: 24, kind: 'pending_review' } },
    } } });
  });
  state.sourceQuestion = question;
  await ChatSelectors.messageBox(page).fill(question);
  await page.getByTestId('chat-input-send').click();
});

Then('the chat shows its fallback as text and waits for my decision', async ({ page, request, $testInfo }) => {
  const state = scenario(page);
  const reply = sourceReferenceReply(page);

  await expect(reply.getByText(futureSourceText, { exact: true })).toBeVisible();
  await expect(reply.getByRole('checkbox')).toHaveCount(0);
  await expect(reply.getByRole('link')).toHaveCount(0);
  await expect(reply.getByRole('button', { name: 'Add and send' })).toHaveCount(0);
  await expect(page.locator('#messages-scroller').getByTestId('chat-pending-turn')
    .getByText(state.sourceQuestion!, { exact: true })).toBeVisible();
  const { messages } = await apiGet<{ messages: unknown[] }>(request, state.reader.token,
    `/api/chat/${state.workspace}/${openedChat(state).chat}/message`);

  expect(messages).toHaveLength(0);
  if (process.env.PLAYWRIGHT_VIDEO === 'on') {
    await page.screenshot({ path: $testInfo.outputPath('future-source-fallback.png') });
  }
});

When('I choose to add the database and send my question', async ({ page }) => {
  const state = scenario(page);
  const path = `/api/chat/${state.workspace}/${openedChat(state).chat}`;
  const posted = (route: string) => page.waitForResponse((res) =>
    res.request().method() === 'POST' && new URL(res.url()).pathname === path + route
  );
  const [confirmation, question] = await Promise.all([
    posted('/source-references'), posted('/message/question'),
    sourceReferenceReply(page).getByRole('button', { name: 'Add and send' }).click(),
  ]);

  expect(confirmation.request().postDataJSON()).toEqual({
    confirm: true, view_ids: [state.grid.tab],
    ...(state.discoveryQuestion && { discovery_question: state.discoveryQuestion }),
  });
  expect(await confirmation.json()).toMatchObject({ code: 0 });
  expect(await question.json()).toMatchObject({ code: 0, data: { content: state.sourceQuestion } });
});

When('I choose to send with the current sources', async ({ page }) => {
  const state = scenario(page);
  const endpoint = `/api/chat/${state.workspace}/${openedChat(state).chat}/message/question`;
  const [submitted] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === endpoint),
    sourceReferenceReply(page).getByRole('button', { name: 'Send with current sources' }).click(),
  ]);

  expect(await submitted.json()).toMatchObject({ code: 0, data: { content: state.sourceQuestion } });
});

Then('the other reader sees {string} in the chat sources and the original question exactly once', async (
  { page, request }, selection: string
) => {
  const state = scenario(page);
  const path = `/api/chat/${state.workspace}/${openedChat(state).chat}`;
  const saved = await apiGet<{ source_mode: string; rag_ids: string[] }>(request, state.reader.token, path + '/settings');
  const { messages } = await apiGet<{ messages: ChatMessage[] }>(request, state.reader.token, path + '/message');

  expect(['only the briefing', 'the briefing and database']).toContain(selection);
  expect(saved.source_mode).toBe('selected');
  const expected = selection === 'only the briefing' ? [state.document] : [state.document, state.grid.tab];

  expect(saved.rag_ids.sort()).toEqual(expected.sort());
  expect(messages.filter(({ author }) => author.author_type === AuthorType.Human).map(({ content }) => content))
    .toEqual([state.sourceQuestion]);
  await expect(page.getByTestId('chat-pending-turn')).toHaveCount(0);
  await expect(page.locator('#messages-scroller [data-message-id]').getByText(state.sourceQuestion!, { exact: true })).toHaveCount(1);
});
