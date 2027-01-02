import { createRequire } from 'node:module';

import { expect, type Page } from '@playwright/test';
import { createBdd, type DataTable } from 'playwright-bdd';

import { ViewLayout } from '../../../src/application/types';
import { AuthorType, type ChatMessage, type ChatMessageMetadata, OutputContent, OutputLayout, StreamType } from '../../../src/components/chat/types/request';
import { signInWithPasswordViaUi } from '../../support/auth-flow-helpers';
import { expectChatMessageBoxText } from '../../support/chat-message-box';
import { emitChatFrame, expectStreamRequests, installChatProgressStream } from '../../support/chat-progress-stream';
import { apiGet, apiPost } from '../../support/dashboard-shared-helpers';
import { createStarterActor, createStarterView, createStarterWorkspace } from '../../support/page-starter-questions';
import { ChatSelectors } from '../../support/selectors';

import type ErrorCatalog from '../../../src/application/errors/shared-error-catalog.json';

const { After, Given, When, Then } = createBdd();
const errorCatalog = createRequire(import.meta.url)('../../../src/application/errors/shared-error-catalog.json') as typeof ErrorCatalog;
const explanation = 'A large language model learns patterns from text to generate language.';
const followup = 'How does a language model learn from text?';
const trainingAnswer = 'During training it predicts the next token and adjusts its weights when the prediction is wrong.';
const unavailable = 'I cannot verify a current NVIDIA stock price without a live quote.';
const quote = 'The test feed reported USD 42.17 at 14:30 UTC on 12 January 2026.';
const verifyPrice = "How can I verify NVIDIA's stock price?";
const instructions = 'Look up NVDA on its listing exchange and check the last trade timestamp.';
const quoteUrl = 'https://quotes.example.test/nvda';
const states = new WeakMap<Page, { path: string; chatUrl: string; parentViewPath: string; token: string; document: string; questionId?: number; followupQuestionId?: number; missingQuote?: boolean }>();

function state(page: Page) {
  const value = states.get(page);

  if (!value) throw new Error('Missing workspace chat');
  return value;
}

After({ tags: '@public-chat-context' }, async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

Given('a workspace chat has no selected pages and an unrelated LLM experiment document', async ({ page, request }) => {
  const owner = await createStarterActor(request);
  const { id, space } = await createStarterWorkspace(request, owner.token);
  const doc = await createStarterView(request, owner.token, id, space, ViewLayout.Document, 'LLM Iteration Lab',
    'Experiment v1 used clear instructions; v2 changed their order.');
  const chat = await createStarterView(request, owner.token, id, space, ViewLayout.AIChat, 'General questions');
  const path = `/api/chat/${id}/${chat}`;
  const chatUrl = `/app/${id}/${chat}`;

  await apiPost(request, owner.token, path + '/settings', { rag_ids: [], full_workspace: true, web_search_enabled: false });
  const settings = () => apiGet<{ rag_ids: string[]; metadata: { tool_config?: { web_search_enabled?: boolean } } }>(
    request, owner.token, path + '/settings'
  );
  const history = () => apiGet<{ messages: ChatMessage[] }>(request, owner.token, path + '/message');

  expect((await settings()).rag_ids).toEqual([]);
  states.set(page, { path, chatUrl, parentViewPath: `/api/workspace/${id}/view/${space}`, token: owner.token, document: doc });
  // Only inference output is controlled. Resolve its input from the real saved question and search setting.
  await page.route((url) => url.pathname === path + '/answer/stream', async (route) => {
    const questionId = route.request().postDataJSON().question_id;
    const saved = (await history()).messages.find((message) => message.message_id === questionId);

    expect(saved?.author.author_type).toBe(AuthorType.Human);
    const searchEnabled = (await settings()).metadata?.tool_config?.web_search_enabled === true;
    const source: ChatMessageMetadata = {
      id: doc, source: 'appflowy', name: 'LLM Iteration Lab', citation_id: 'M4', cited: false,
    };
    const replies: Record<string, string> = { 'what is llm': explanation, [followup]: trainingAnswer, [verifyPrice]: instructions };
    let text = replies[saved?.content ?? ''] ?? unavailable;
    const sources = [source];

    if (searchEnabled && !state(page).missingQuote && saved?.content === 'help me check the stock price of nvida') {
      text = quote + ' [W1]';
      sources.push({ id: quoteUrl, source: 'web', name: 'NVIDIA quote', citation_id: 'W1', cited: true });
    }

    await route.fulfill({
      contentType: 'application/x-ndjson',
      body: [JSON.stringify({ [StreamType.TEXT]: text }), JSON.stringify({ [StreamType.META_DATA]: sources })].join('\n'),
    });
  });
  await page.route((url) => url.pathname.startsWith(path + '/') && url.pathname.endsWith('/related_question'), async (route) => {
    const url = new URL(route.request().url());
    const questionId = Number(url.pathname.split('/').slice(-2)[0]);
    const question = (await history()).messages.find((message) => message.message_id === questionId);
    const suggested = question?.content === 'what is llm' ? followup :
      (state(page).missingQuote && question?.content === 'help me check the stock price of nvida' ? verifyPrice : undefined);
    const items = suggested ? [{ content: suggested }] : [];

    state(page).followupQuestionId = questionId;
    expect(url.searchParams.get('interaction_version')).toBe('1');
    const message = suggested ? { content: suggested, interaction: { version: 1, kind: 'quick_replies' } } : undefined;

    await route.fulfill({ json: { code: 0, data: { message_id: questionId, items, message } } });
  });
  await signInWithPasswordViaUi(page, owner.email, owner.password, 0, chatUrl);
  await expect(page.getByTestId('chat-input-send')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('chat-input-web-search-toggle')).toHaveAttribute('aria-pressed', 'false');
});

When('I enable web search in the composer', async ({ page }) => {
  const globe = page.getByTestId('chat-input-web-search-toggle');
  const [response] = await Promise.all([
    page.waitForResponse((res) => new URL(res.url()).pathname === state(page).path + '/settings' && res.request().method() === 'POST'),
    globe.click(),
  ]);

  expect(response.request().postDataJSON()).toEqual({ web_search_enabled: true });
  expect((await response.json()).code).toBe(0);
  await expect(globe).toHaveAttribute('aria-pressed', 'true');
});

When('I ask {string} in the workspace chat', async ({ page }, question: string) => {
  const current = state(page);

  await ChatSelectors.messageBox(page).fill(question);
  const [persisted, answered] = await Promise.all([
    page.waitForResponse((res) => new URL(res.url()).pathname === current.path + '/message/question'),
    page.waitForResponse((res) => new URL(res.url()).pathname === current.path + '/message/answer'),
    page.getByTestId('chat-input-send').click(),
  ]);
  const { code, data } = await persisted.json();

  expect(code).toBe(0);
  expect(data.content).toBe(question);
  expect((await answered.json()).code).toBe(0);
  current.questionId = data.message_id;
});

When('the question service returns HTTP 503 as I send {string}', async ({ page }, question: string) => {
  const path = state(page).path + '/message/question';

  await page.route((url) => url.pathname === path, (route) => route.fulfill({
    status: 503, contentType: 'text/plain', body: 'Service Unavailable',
  }), { times: 1 });
  await ChatSelectors.messageBox(page).fill(question);
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === path),
    page.getByTestId('chat-input-send').click(),
  ]);

  expect(response.status()).toBe(503);
});

Then('my draft is intact with a readable send error and the chat has no saved question', async ({ page, request }) => {
  const { path, token } = state(page);

  await expect(page.getByText('Chat is temporarily unavailable. Try sending your message again.', { exact: true })).toBeVisible();
  await expectChatMessageBoxText(page, 'what is llm');
  await expect(page.locator('#messages-scroller [data-message-id]')).toHaveCount(0);
  await expect(page.getByText(/Request failed with status code 503/i)).toHaveCount(0);
  expect((await apiGet<{ messages: ChatMessage[] }>(request, token, path + '/message')).messages).toHaveLength(0);
});

When('I resend the same draft', async ({ page }) => {
  const { path } = state(page);
  const [answer] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === path + '/message/answer'),
    page.getByTestId('chat-input-send').click(),
  ]);

  expect((await answer.json()).code).toBe(0);
});

Then('the chat saves one question and its answer', async ({ page, request }) => {
  const { path, token } = state(page);
  const { messages } = await apiGet<{ messages: ChatMessage[] }>(request, token, path + '/message');

  expect(messages).toHaveLength(2);
  expect(messages).toEqual(expect.arrayContaining([
    expect.objectContaining({ content: 'what is llm', author: expect.objectContaining({ author_type: AuthorType.Human }) }),
    expect.objectContaining({ content: explanation, author: expect.objectContaining({ author_type: AuthorType.AI }) }),
  ]));
  await expectChatMessageBoxText(page, '');
  await expect(page.locator('#messages-scroller').getByText(explanation, { exact: true })).toBeVisible();
});

Given('the parent source picker cannot load its page tree', async ({ page }) => {
  const { parentViewPath } = state(page);
  const isPickerTree = (url: URL) => url.pathname === parentViewPath && url.searchParams.get('depth') === '50';

  await page.route(isPickerTree, (route) => route.fulfill({ status: 503, json: { code: 1057, message: 'Folder view is busy' } }));
  await Promise.all([
    page.waitForResponse((response) => response.status() === 503 && isPickerTree(new URL(response.url()))),
    page.reload(),
  ]);

  await expect(page.getByTestId('chat-input-related-views')).toHaveText('All');
});

Then('the answer appears with zero selected pages', async ({ page }) => {
  await expect(page.locator('#messages-scroller').getByText(explanation, { exact: true })).toBeVisible();
  await expect(page.getByTestId('chat-input-related-views')).toHaveText('All');
});

Given('the public search cannot verify the price', async ({ page }) => {
  state(page).missingQuote = true;
});

async function chooseFollowup(page: Page, previousAnswer: string, question: string, expectedAnswer: string) {
  const current = state(page);
  const messages = page.locator('#messages-scroller');

  await expect(messages.getByText(previousAnswer, { exact: true })).toBeVisible();
  await expect.poll(() => current.followupQuestionId).toBe(current.questionId);
  const action = messages.getByRole('button', { name: question, exact: true });

  await expect(action).toBeVisible();
  const [submitted] = await Promise.all([
    page.waitForResponse((res) => new URL(res.url()).pathname === current.path + '/message/question'),
    action.click(),
  ]);

  const { data } = await submitted.json();

  expect(data.author.author_type).toBe(AuthorType.Human);
  expect(data.content).toBe(question);
  expect(data.message_id).not.toBe(current.questionId);
  await expect(messages.getByText(expectedAnswer, { exact: true })).toBeVisible();
}

Then('I can send the suggested follow-up about how language models learn', async ({ page }) => {
  await chooseFollowup(page, explanation, followup, trainingAnswer);
});

Then('I can choose the suggested question about verifying the price', async ({ page }) => {
  await chooseFollowup(page, unavailable, verifyPrice, instructions);
  await expect(page.getByTestId('chat-input-web-search-toggle')).toHaveAttribute('aria-pressed', 'true');
});

async function expectUncitedAnswer(page: Page) {
  const messages = page.locator('#messages-scroller');

  await expect(messages.getByText(unavailable, { exact: true })).toBeVisible();
  await expect(messages.getByRole('button', { name: 'LLM Iteration Lab' })).toHaveCount(0);
  await expect(messages.getByRole('button', { name: /sources? found/i })).toHaveCount(0);
}

Then('the answer explains the live quote is unavailable and shows no unused source chips', async ({ page }) => {
  await expectUncitedAnswer(page);
});

Then('reopening the chat still hides the unused sources', async ({ page }) => {
  await page.reload();
  await expectUncitedAnswer(page);
});

async function expectCitedQuote(page: Page) {
  const messages = page.locator('#messages-scroller');

  await expect(messages.getByText(quote, { exact: false }).first()).toBeVisible();
  await expect(messages.getByRole('link', { name: 'NVIDIA quote', exact: true }).last()).toHaveAttribute('href', quoteUrl);
  await expect(messages.getByRole('button', { name: 'LLM Iteration Lab' })).toHaveCount(0);
}

Then('the answer shows the dated test quote and links to its web source', async ({ page }) => {
  await expectCitedQuote(page);
});

Then('reopening the chat still links to the same web source', async ({ page }) => {
  await page.reload();
  await expectCitedQuote(page);
});

Given('the experiment document is selected for this chat', async ({ page, request }) => {
  const current = state(page);

  await apiPost(request, current.token, current.path + '/settings', {
    source_mode: 'selected', full_workspace: false, rag_ids: [current.document],
  });
  await page.reload();
  await expect(page.getByTestId('chat-input-send')).toBeVisible();
});

async function sendWithControlledStream(page: Page, question: string, previous: number[] = []) {
  const current = state(page);

  if (!previous.length) await installChatProgressStream(page, current.path);
  await ChatSelectors.messageBox(page).fill(question);
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === current.path + '/message/question');

  await page.getByTestId('chat-input-send').click();
  current.questionId = (await (await saved).json()).data.message_id;
  await expectStreamRequests(page, [...previous, current.questionId!]);
}

When('I send a question with a controlled answer stream', async ({ page }) => {
  await sendWithControlledStream(page, 'Please check my question.');
});

When('I ask for an employee status summary with the default layout', async ({ page }) => {
  await sendWithControlledStream(page, 'Summarize my employees status');
  expect(await page.evaluate(() => window.testChatProgress?.formats)).toEqual([
    { output_layout: OutputLayout.Flex, output_content: OutputContent.TEXT },
  ]);
});

When('I choose these layouts for successive questions', async ({ page, request }, table: DataTable) => {
  const toolbar = page.getByTestId('chat-format-group');
  const layouts: Record<string, [OutputLayout, string]> = {
    Paragraph: [OutputLayout.Paragraph, 'All teams have checked in.'],
    'Bullet list': [OutputLayout.BulletList, '- Harbor pilot'],
    'Numbered list': [OutputLayout.NumberedList, '1. Set up your account'],
    Table: [OutputLayout.SimpleTable, '| Department | Staff |\n| --- | --- |\n| Support | 4 |'],
  };
  const current = state(page);
  const sent: number[] = [];

  for (const { layout, question } of table.hashes()) {
    const button = toolbar.getByRole('button', { name: layout, exact: true });
    const [expected, markdown] = layouts[layout];

    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await sendWithControlledStream(page, question, sent);
    sent.push(current.questionId!);
    expect(await page.evaluate(() => window.testChatProgress?.formats.at(-1))).toEqual({
      output_layout: expected, output_content: OutputContent.TEXT,
    });
    const { messages } = await apiGet<{ messages: ChatMessage[] }>(request, current.token, current.path + '/message');

    expect(messages.find((message) => message.message_id === current.questionId)?.content).toBe(question);
    const saved = page.waitForResponse((r) => new URL(r.url()).pathname === current.path + '/message/answer');

    await emitChatFrame(page, { [StreamType.TEXT]: markdown }, true);
    await saved;
    await expect(page.getByRole('button', { name: 'Stop generating' })).toHaveCount(0);
  }
});

Then('all four answers reopen in the requested layouts', async ({ page }) => {
  await page.reload();
  const messages = page.locator('#messages-scroller');

  await expect(messages.locator('[data-block-type="paragraph"]').getByText('All teams have checked in.', { exact: true })).toBeVisible();
  await expect(messages.locator('[data-block-type="bulleted_list"]')).toHaveText('Harbor pilot');
  await expect(messages.locator('[data-block-type="numbered_list"]')).toHaveText(/^1\.\s*Set up your account$/);
  await expect(messages.getByRole('table').getByRole('row').last().getByRole('cell')).toHaveText(['Support', '4']);
});

When('the server starts a status summary with a table', async ({ page }) => {
  await emitChatFrame(page, { [StreamType.TEXT]: '## Employee status\n\nOf **12 sampled employees**, 3 are active.\n\n| Status | Sample |\n' });
  await emitChatFrame(page, { [StreamType.TEXT]: '| --- | --- |\n| Active | 3 |\n| Inactive | 9 |' });
});

async function expectEmployeeSummary(page: Page) {
  const messages = page.locator('#messages-scroller');

  await expect(messages.locator('[data-block-type="heading"][data-level="2"]')).toHaveText('Employee status');
  await expect(messages.locator('strong')).toHaveText('12 sampled employees');
  await expect(messages.getByRole('row')).toHaveCount(3);
  await expect(messages.getByRole('table').getByRole('row').nth(1).getByRole('cell')).toHaveText(['Active', '3']);
}

Then('the editor shows the status heading and table while the answer is streaming', async ({ page }) => {
  await expectEmployeeSummary(page);
  await expect(page.getByRole('button', { name: 'Stop generating' })).toBeVisible();
});

When('the server finishes the summary with a next-step checklist', async ({ page }) => {
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === state(page).path + '/message/answer');

  await emitChatFrame(page, { [StreamType.TEXT]: '\n\n- [ ] Review inactive records' }, true);
  expect((await (await saved).json()).code).toBe(0);
});

Then('the saved summary preserves the status table and checklist after reopening', async ({ page }) => {
  await page.reload();
  await expectEmployeeSummary(page);
  await expect(page.locator('#messages-scroller [data-block-type="todo_list"][data-checked="false"]')).toHaveText('Review inactive records');
});

When('the server answers with a choice of next steps', async ({ page }, table: DataTable) => {
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === state(page).path + '/message/answer');
  const steps = table.raw().map(([step]) => `- [ ] ${step}`);

  await emitChatFrame(page, { [StreamType.TEXT]: ['Next steps — pick one:', ...steps, '', 'Which would you like?'].join('\n') }, true);
  expect((await (await saved).json()).code).toBe(0);
});

When('I tick {string} in the answer', async ({ page }, step: string) => {
  const messages = page.locator('#messages-scroller');

  await messages.getByRole('checkbox', { name: step, exact: true }).check();
  await expect(messages.getByRole('button', { name: 'Send selected', exact: true })).toBeInViewport({ ratio: 1 });
});

Then('ticking has not sent a question', async ({ page, request }) => {
  const { path, token, questionId } = state(page);
  const { messages } = await apiGet<{ messages: ChatMessage[] }>(request, token, path + '/message');
  const questions = messages.filter(({ author }) => author.author_type === AuthorType.Human);

  expect(questions.map(({ message_id }) => message_id)).toEqual([questionId]);
});

When('I send what I ticked', async ({ page }) => {
  const current = state(page);
  const messages = page.locator('#messages-scroller');
  const [saved] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === current.path + '/message/question'),
    messages.getByRole('button', { name: 'Send selected', exact: true }).click(),
  ]);

  current.questionId = (await saved.json()).data.message_id;
  await expect(messages.getByRole('checkbox', { checked: true })).toHaveCount(0);
  // A reopened chat is answered without a controlled stream.
  if (await page.evaluate(() => Boolean(window.testChatProgress))) {
    await expect.poll(() => page.evaluate(() => window.testChatProgress!.requests.at(-1))).toBe(current.questionId);
  }
});

Then('it is saved and shown as my question', async ({ page, request }, question: string) => {
  const { path, token, questionId } = state(page);
  const { messages } = await apiGet<{ messages: ChatMessage[] }>(request, token, path + '/message');

  expect(messages.find(({ message_id }) => message_id === questionId)?.content).toBe(question);
  // innerText has the line breaks that the reader sees.
  await expect.poll(() => page.locator(`[data-message-id="${questionId}"]`).innerText()).toContain(question);
});

When('I reopen the chat and tick every next step with the keyboard', async ({ page }) => {
  const steps = page.locator('#messages-scroller').getByRole('checkbox');

  await page.reload();
  await expect(steps).toHaveCount(2);
  for (const step of await steps.all()) {
    await step.focus();
    await page.keyboard.press('Space');
    await expect(step).toBeChecked();
  }
});

Then('the chat waits without claiming it read or indexed any pages', async ({ page }) => {
  const progress = page.locator('#messages-scroller').getByRole('log');

  await expect(progress).toBeVisible();
  await expect(progress).not.toContainText(/reading pages|search update/i);
});

When('the server reports {string}', async ({ page }, status: string) => {
  await emitChatFrame(page, { [StreamType.PROGRESS]: status });
  await expect(page.locator('#messages-scroller').getByRole('log').getByText(status, { exact: true })).toBeVisible();
});

Then('the chat shows the reported steps and never promises an index completion', async ({ page, $testInfo }) => {
  const progress = page.locator('#messages-scroller').getByRole('log');

  await expect(progress).toContainText('Reading pages for your question');
  await expect(progress).not.toContainText(/completed|finished|indexing now/i);
  await emitChatFrame(page, { [StreamType.PROGRESS]: 'Private wiki: unpublished page title' });
  await expect(progress).not.toContainText('unpublished page title');
  await $testInfo.attach('active-source-lookup', { body: await page.screenshot(), contentType: 'image/png' });
});

Then('quote verification and workspace index updates have not been reported', async ({ page }) => {
  await expect(page.locator('#messages-scroller').getByRole('log')).not.toContainText(/verifying public quote|search update/i);
});

When('the server answers {string}', async ({ page }, text: string) => {
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === state(page).path + '/message/answer');

  // Let the recorder capture the pending stream before this controlled provider finishes it.
  if (process.env.PLAYWRIGHT_VIDEO === 'on') await page.waitForTimeout(900);
  await emitChatFrame(page, { [StreamType.TEXT]: text }, true);
  expect((await (await saved).json()).code).toBe(0);
});

const lookupSteps = [
  'Reading pages for your question', 'Search update queued', 'Listing attached documents',
  'Searching workspace documents', 'Searching the web', 'Fetching web page',
];

When('the server streams several lookup steps and begins writing the answer', async ({ page }) => {
  await page.evaluate(({ steps, progress, text }) => {
    const stream = window.testChatProgress!;

    for (const step of steps) stream.emit({ [progress]: step }, false);
    stream.emit({ [text]: 'The experiment ' }, false);
  }, { steps: lookupSteps, progress: StreamType.PROGRESS, text: StreamType.TEXT });
});

Then('the partial answer and all reported lookup steps are visible while the stream is open', async ({ page, $testInfo }) => {
  const messages = page.locator('#messages-scroller');

  await expect(messages.getByText('The experiment', { exact: true })).toBeVisible();
  await expect(messages.getByRole('log').getByRole('listitem')).toHaveText(lookupSteps);
  await expect(messages.getByRole('log').getByText('Reading pages for your question')).toBeVisible();
  if (process.env.PLAYWRIGHT_VIDEO === 'on') await page.screenshot({ path: $testInfo.outputPath('active-lookup.png') });
});

async function expectNoAnswerActivity(page: Page) {
  const messages = page.locator('#messages-scroller');

  await expect(messages.getByRole('log')).toHaveCount(0);
  await expect(messages.getByText('Answer activity', { exact: true })).toHaveCount(0);
  await expect(messages.getByText('Reading pages for your question', { exact: true })).toHaveCount(0);
}

When('I stop generating the answer', async ({ page }) => {
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === state(page).path + '/message/answer');

  await page.getByRole('button', { name: 'Stop generating' }).click();
  await expectNoAnswerActivity(page);
  expect((await (await saved).json()).code).toBe(0);
});

Then('the saved answer {string} is visible after reopening without progress labels', async ({ page, $testInfo }, answer: string) => {
  const messages = page.locator('#messages-scroller');

  await expect(messages.getByText(answer, { exact: true })).toBeVisible();
  await expectNoAnswerActivity(page);
  if (process.env.PLAYWRIGHT_VIDEO === 'on') await page.screenshot({ path: $testInfo.outputPath('finished-answer.png') });
  await page.reload();
  await expect(messages).toBeVisible({ timeout: 30_000 });
  await expect(messages.getByText(answer, { exact: true })).toBeVisible();
  await expectNoAnswerActivity(page);
  await expect(messages.getByText('Please check my question.', { exact: true })).toHaveCount(1);
});

When('the server returns the chat source error {string}', async ({ page }, reason: keyof typeof errorCatalog.reasons) => {
  const message = errorCatalog.reasons[reason];

  expect(message).toBeTruthy();
  await emitChatFrame(page, {
    code: -5, message, user_error: { schema_version: 1, reason, locale: 'en', message },
  }, true);
});

Then('the conversation offers Retry and explains {string}', async ({ page }, explanation: string) => {
  const error = page.locator('#messages-scroller').getByTestId('chat-source-failure');

  await expect(error.getByRole('status')).toContainText(explanation);
  await expect(page.locator('#messages-scroller').getByRole('alert')).toHaveCount(0);
  await expect(error.getByRole('button', { name: 'Retry' })).toBeEnabled();
  await expectNoAnswerActivity(page);
});

When('I retry that same saved question', async ({ page }) => {
  const id = state(page).questionId!;

  await page.getByTestId('chat-source-failure').getByRole('button', { name: 'Retry' }).click();
  await expectStreamRequests(page, [id, id]);
});

When('I reopen the chat and retry my unanswered question', async ({ page }) => {
  const current = state(page);
  const messages = page.locator('#messages-scroller');
  const retry = messages.getByRole('button', { name: 'Retry answer', exact: true });

  await page.reload();
  await expect(retry).toBeVisible();
  await expect(messages.getByText('No answer was saved for this question.', { exact: true })).toBeVisible();
  await expect(messages.getByRole('alert')).toHaveCount(0);
  await expect(messages.getByTestId('chat-source-failure')).toHaveCount(0);
  await expect(messages.getByText('Answer activity', { exact: true })).toHaveCount(0);
  await installChatProgressStream(page, current.path);
  await retry.click();
  await expectStreamRequests(page, [current.questionId!]);
  await expect(retry).toHaveCount(0);
  await expect(messages.getByText('No answer was saved for this question.', { exact: true })).toHaveCount(0);
});

Given("the server includes the recorded sync failure in the question's history", async ({ page }) => {
  const { path, questionId } = state(page);

  // Keep the public reason catalog at the same revision as the controlled stream and marker.
  await page.route((url) => url.pathname.endsWith('/api/error-messages'), (route) => route.fulfill({
    json: { code: 0, data: {
      schema_version: 1, locale: 'en', codes: {},
      reasons: { CHAT_WORKSPACE_SYNC_REQUIRED: errorCatalog.reasons.CHAT_WORKSPACE_SYNC_REQUIRED },
    } },
  }));
  // The controlled inference stream does not hit Cloud. Overlay only its new public marker on
  // the real persisted question, retaining the marker even after success to exercise older data.
  await page.route((url) => url.pathname === path + '/message', async (route) => {
    const response = await route.fetch();
    const json = await response.json() as { data: { messages: ChatMessage[] } };
    const question = json.data.messages.find((m) => m.message_id === questionId);

    if (question) question.author.meta = {
      ...question.author.meta, answer_failure: { reason: 'CHAT_WORKSPACE_SYNC_REQUIRED', activity: ['reading_pages'] },
    };
    await route.fulfill({ response, json });
  });
});

When("I reopen the chat and retry from the assistant's saved failure", async ({ page, $testInfo }) => {
  const { path, questionId } = state(page);
  const failure = page.getByTestId('chat-source-failure');

  await page.reload();
  await expect(failure).toContainText('Workspace access information is out of sync.');
  await expect(page.getByRole('button', { name: 'Retry answer', exact: true })).toHaveCount(0);
  await expectNoAnswerActivity(page);
  if (process.env.PLAYWRIGHT_VIDEO === 'on') await page.screenshot({ path: $testInfo.outputPath('saved-failure.png') });
  await installChatProgressStream(page, path);
  const retry = failure.getByRole('button', { name: 'Retry', exact: true });

  await retry.focus();
  await page.keyboard.press('Enter');
  await expectStreamRequests(page, [questionId!]);
  await expect(failure).toHaveCount(0);
});

Then('the reopened conversation has no unanswered question action', async ({ page }) => {
  await expect(page.locator('#messages-scroller').getByRole('button', { name: 'Retry answer' })).toHaveCount(0);
  await expect(page.getByTestId('chat-source-failure')).toHaveCount(0);
});
