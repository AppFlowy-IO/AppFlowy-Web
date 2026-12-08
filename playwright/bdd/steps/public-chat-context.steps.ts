import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { ViewLayout } from '../../../src/application/types';
import { AuthorType, type ChatMessage, type ChatMessageMetadata, StreamType } from '../../../src/components/chat/types/request';
import { signInWithPasswordViaUi } from '../../support/auth-flow-helpers';
import { apiGet, apiPost } from '../../support/dashboard-shared-helpers';
import { createStarterActor, createStarterView, createStarterWorkspace } from '../../support/page-starter-questions';

const { After, Given, When, Then } = createBdd();
const explanation = 'A large language model learns patterns from text to generate language.';
const followup = 'How does a language model learn from text?';
const trainingAnswer = 'During training it predicts the next token and adjusts its weights when the prediction is wrong.';
const unavailable = 'I cannot verify a current NVIDIA stock price without a live quote.';
const quote = 'The test feed reported USD 42.17 at 14:30 UTC on 12 January 2026.';
const verifyPrice = "How can I verify NVIDIA's stock price?";
const instructions = 'Look up NVDA on its listing exchange and check the last trade timestamp.';
const quoteUrl = 'https://quotes.example.test/nvda';
const states = new WeakMap<Page, { path: string; chatUrl: string; questionId?: number; followupQuestionId?: number; missingQuote?: boolean }>();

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
  states.set(page, { path, chatUrl });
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
  await signInWithPasswordViaUi(page, owner.email, owner.password, 0, '/app/trash');
  await page.goto(chatUrl);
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

  await page.locator('textarea').fill(question);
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
