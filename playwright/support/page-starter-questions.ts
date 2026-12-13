import { randomUUID } from 'node:crypto';

import { expect, type APIRequestContext, type Page } from '@playwright/test';

import { ViewLayout } from '../../src/application/types';
import { AuthorType, MessageType, StreamType, type ChatMessage } from '../../src/components/chat/types/request';

import { createConfirmedPasswordUser, DEFAULT_LOCAL_FIXTURE_PASSWORD } from './auth-utils';
import { apiGet, apiPost } from './dashboard-shared-helpers';
import { requireLocalPageContextServices, signInPageContextActor } from './page-context-manifest';
import { parseRecordedPrompt } from './recorded-prompt';
import { ChatSelectors } from './selectors';
import { TestConfig } from './test-config';

export function sourceReferenceReply(page: Page) {
  return page.locator('#messages-scroller').getByTestId('chat-pending-turn').getByTestId('chat-source-reference-message');
}

export async function expectPendingSourceQuestion(page: Page, question: string) {
  const turn = page.locator('#messages-scroller').getByTestId('chat-pending-turn');

  await expect(turn.getByText(question, { exact: true })).toBeVisible();
  await expect(sourceReferenceReply(page)).toBeVisible();
  await expect(sourceReferenceReply(page)).toHaveAccessibleDescription('Selected pages will become sources for everyone in this chat.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Selects the opted-in provider only for this fixture chat. */
export async function selectFixtureChatModel(
  page: Page, request: APIRequestContext, token: string, workspace: string, chat: string,
) {
  const model = process.env.APPFLOWY_E2E_CHAT_MODEL;

  if (!model) return;
  await page.getByTestId('model-selector-button').click();
  await page.getByTestId('model-option-' + model).click();
  await expect(page.getByTestId('model-selector-button')).toContainText(model);
  await expect.poll(async () => {
    const settings = await apiGet<{ metadata?: { ai_model?: string } }>(
      request, token, `/api/chat/${workspace}/${chat}/settings`,
    );

    return settings.metadata?.ai_model;
  }).toBe(model);
}

/** Wait for the response the client can use once the Folder projection is ready. */
export function waitForSharedStarterQuestions(page: Page, workspace: string, chat: string, parent: string) {
  return page.waitForResponse(async (response) => {
    const url = new URL(response.url());

    if (response.request().method() !== 'GET' || url.pathname !== `/api/chat/${workspace}/${chat}/suggested-questions`
      || url.searchParams.get('page_context_id') !== parent || url.searchParams.get('shared') !== 'true') return false;
    return response.status() !== 200 || (await response.json()).code !== 1054;
  }, { timeout: 45_000 });
}

export async function createStarterActor(request: APIRequestContext) {
  requireLocalPageContextServices();
  const email = `chat-starters-${randomUUID()}@example.test`;
  const password = process.env.APPFLOWY_E2E_PASSWORD || DEFAULT_LOCAL_FIXTURE_PASSWORD;

  await createConfirmedPasswordUser(request, email, password);
  const { token } = await signInPageContextActor(request, email, password);
  const verify = await request.get(`${TestConfig.apiUrl}/api/user/verify/${token}`);

  expect((await verify.json()).code).toBe(0);
  return { email, password, token };
}

export async function createStarterWorkspace(request: APIRequestContext, token: string) {
  const { workspace_id: id } = await apiPost<{ workspace_id: string }>(request, token, '/api/workspace', {
    workspace_name: 'Page starter questions',
  });
  const space = randomUUID();

  await apiPost(request, token, `/api/workspace/${id}/space`, {
    view_id: space, name: 'Dispatch', space_permission: 0, space_icon: '', space_icon_color: '',
  });
  return { id, space };
}

export async function createStarterView(
  request: APIRequestContext, token: string, ws: string, parent: string, layout: ViewLayout, name: string, text?: string
) {
  const id = randomUUID();
  const blocks = text ? [{ type: 'paragraph', data: { delta: [{ insert: text }] } }] : [];

  await apiPost(request, token, `/api/workspace/${ws}/page-view`, {
    view_id: id, parent_view_id: parent, layout, name,
    ...(layout === ViewLayout.Document ? { collab_id: id, page_data: { type: 'page', children: blocks } } : {}),
  });
  return id;
}

interface ProviderMessage {
  role: string;
  content: string | { type: string; text?: string }[];
}

interface AnswerCitation {
  citation_id: string;
  source_kind: string;
  view_id: string;
  block_id?: string;
  database_id?: string;
  database_row_id?: string;
}

/** A passage or row as the model reads it. */
interface ProviderSource {
  alias: string;
  kind: string;
  page: string;
  row?: string;
  text: string;
}

/**
 * A page or person the question mentions, as the model is told of it: by the alias that stands in
 * the question in its place (`@P1`, `@U1`), with the page's title or the person's name as data.
 */
interface ProviderMention {
  ref: string;
  source?: string;
  page?: string;
  title?: string;
  person?: string;
  uid?: string;
  name?: string;
}

/** The model reads only the first digits of a page or row ID. */
export function idForModel(id: string) {
  return id.slice(0, 8);
}

/** What the model was sent. The recorder names the kind of a request that is not for an answer. */
interface RecordedRequest {
  messages: ProviderMessage[];
  fixture_kind?: string;
}

export async function getRecordedRequests(request: APIRequestContext, recordsUrl: URL, marker: string) {
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(recordsUrl.hostname);
  const recorded = await request.get(recordsUrl.href, { params: { marker } });

  expect(recorded.status()).toBe(200);
  const { requests } = await recorded.json() as { requests: RecordedRequest[] };

  return requests;
}

export function readRecordedPrompt(requests: RecordedRequest[]) {
  // The request for suggested next messages quotes the question too, and can come before this.
  const answers = requests.filter((recorded) => recorded.fixture_kind !== 'related_questions');

  expect(answers).toHaveLength(1);
  const content = answers[0].messages.filter((message) => message.role === 'user').pop()?.content;
  const text = Array.isArray(content) ? content.map((part) => part.text || '').join('') : content;

  return parseRecordedPrompt<{ sources: ProviderSource[]; row_query?: unknown; mentions?: ProviderMention[] }>(
    text ?? ''
  );
}

/** Chromium can discard the completed NDJSON body from its debugging protocol. Clone this one
 * response inside the browser so the test observes the same chunks that Web receives. */
async function captureSharedAnswer(page: Page, streamPath: string) {
  return page.evaluateHandle((path) => {
    const original = window.fetch;

    const body = new Promise<string>((resolve) => {
      window.fetch = (input, init) => {
        const matches = new URL(input instanceof Request ? input.url : String(input), location.href).pathname === path;
        const response = original.call(window, input, init);

        if (matches) {
          window.fetch = original;
          resolve(response.then((value) => value.clone().text()));
        }

        return response;
      };
    });

    return { body };
  }, streamPath);
}

interface AnswerEvent {
  code?: number;
  error?: string;
  message?: string;
  [StreamType.TEXT]?: string;
  [StreamType.META_DATA]?: AnswerCitation[];
}

export async function sendSharedQuestion(
  page: Page, workspace: string, chat: string, question: string, timeout: number, starterParent?: string
) {
  const path = `/api/chat/${workspace}/${chat}`;
  const posted = (endpoint: string, waitMs = timeout) => page.waitForResponse((response) =>
    response.request().method() === 'POST' && new URL(response.url()).pathname === path + endpoint, { timeout: waitMs });
  const capture = await captureSharedAnswer(page, path + '/answer/stream');
  const submitted = posted('/message/question', 30_000).then(async (response) => {
    const payload = response.request().postDataJSON();

    expect(payload).toMatchObject({ content: question, message_type: MessageType.User });
    if (starterParent) expect(payload.starter_page_context_id).toBe(starterParent);
    else expect(payload).not.toHaveProperty('starter_page_context_id');
    const created = await response.json();

    expect(created).toMatchObject({
      code: 0, data: { author: { author_type: AuthorType.Human }, content: question, message_id: expect.any(Number) },
    });
    return created.data as ChatMessage;
  });
  const [sent, stream, observed, answer] = await Promise.all([
    submitted,
    posted('/answer/stream'),
    capture.evaluate(({ body }) => body).then((body) => {
      const events = body.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as AnswerEvent);
      const failure = events.find((event) => event.error || event.code);

      if (failure) throw new Error(`Shared answer stream failed (${failure.code ?? 'provider'}): ${failure.message || failure.error}`);
      const finalText = events.map((event) => event[StreamType.TEXT] || '').join('');

      expect(finalText.trim(), 'Chat must stream a nonempty answer').not.toBe('');
      return { finalText, citations: events.flatMap((event) => event[StreamType.META_DATA] || []) };
    }),
    posted('/message/answer'),
    starterParent
      ? page.getByRole('button', { name: question, exact: true }).click()
      : ChatSelectors.messageBox(page).fill(question).then(() => page.getByTestId('chat-input-send').click()),
  ]);

  expect(stream.request().postDataJSON()).toMatchObject({ chat_id: chat, question_id: sent.message_id });
  expect(stream.request().postDataJSON()).not.toHaveProperty('private_evidence');
  expect(stream.status()).toBe(200);
  const { finalText, citations } = observed;

  expect(answer.request().postDataJSON()).toMatchObject({
    question_message_id: sent.message_id, content: finalText, ...(citations.length > 0 && { metadata: citations }),
  });
  const saved = await answer.json();

  expect(saved).toMatchObject({
    code: 0, data: { author: { author_type: AuthorType.AI }, content: finalText, message_id: expect.any(Number) },
  });
  if (citations.length) expect(saved.data.meta_data).toEqual(expect.arrayContaining(citations));
  return { questionId: sent.message_id, answerId: saved.data.message_id as number, finalText, citations };
}

export async function expectSharedStarterHistory(
  request: APIRequestContext, token: string, workspace: string, chat: string, selected: string,
  turn: Awaited<ReturnType<typeof sendSharedQuestion>>
) {
  const { messages } = await apiGet<{ messages: ChatMessage[] }>(
    request, token, `/api/chat/${workspace}/${chat}/message`
  );

  expect(messages).toHaveLength(2);
  expect(messages).toEqual(expect.arrayContaining([
    expect.objectContaining({ message_id: turn.questionId, author: expect.objectContaining({ author_type: AuthorType.Human }), content: selected }),
    expect.objectContaining({ message_id: turn.answerId, author: expect.objectContaining({ author_type: AuthorType.AI }), content: turn.finalText }),
  ]));
}
