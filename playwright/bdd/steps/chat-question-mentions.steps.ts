import { randomUUID } from 'node:crypto';

import {
  expect, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page, type Request,
  type Response,
} from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { ViewLayout } from '../../../src/application/types';
import type { ChatMention } from '../../../src/components/chat/types/mention';
import {
  AuthorType, type ChatMessage, type ChatSettings, MessageType, type SendQuestionPayload, StreamType,
} from '../../../src/components/chat/types/request';
import { signInWithPasswordViaUi } from '../../support/auth-flow-helpers';
import { expectChatMessageBoxText } from '../../support/chat-message-box';
import { emitChatFrame, expectStreamRequests, installChatProgressStream } from '../../support/chat-progress-stream';
import { apiGet, apiPatch, apiPost } from '../../support/dashboard-shared-helpers';
import {
  createStarterActor, createStarterView, createStarterWorkspace, getRecordedRequests, idForModel, readRecordedPrompt,
  selectFixtureChatModel,
} from '../../support/page-starter-questions';
import { shareFixturePage } from '../../support/rooted-page-context';
import { ChatSelectors } from '../../support/selectors';
import { grantWorkspaceProSubscription } from '../../support/subscription-test-helpers';

const { After, Before, Given, When, Then } = createBdd();

const MEMBER_NAME = 'Annie Lee';
const GUEST_NAME = 'Eva Moss';
const PLAN = 'Q3 Plan';
const HIRING = 'Hiring plan';
const QUESTION = `@${MEMBER_NAME} compare @${PLAN} with @${HIRING}?`;
/** The question as the model reads it: each mention is an alias, numbered by kind in the order sent. */
const ALIASED_QUESTION = '@U1 compare @P1 with @P2?';
const ANSWER = 'Both plans name the harbor app.';
// Local inference may finish before the first NDJSON event is flushed. Cloud's default upstream
// deadline is six minutes, as in page-starter-questions.
const ANSWER_TIMEOUT_MS = 6 * 60_000;

interface Actor {
  email: string;
  password: string;
  token: string;
  /** The user UUID, which a person mention names. */
  uuid: string;
}

/** Another reader of the chat, in a browser of their own. */
interface Reader {
  context: BrowserContext;
  page: Page;
}

interface HeldQuestion {
  /** The question request, once the chat has sent it. */
  request: Promise<Request>;
  /** Lets the held request go on to the server. */
  release: () => void;
}

interface SentQuestion {
  payload: SendQuestionPayload;
  status: number;
  body: { code: number; data?: ChatMessage; mention_errors?: { index: number; reason: string }[] };
}

interface MentionChat {
  owner: Actor;
  member: Actor;
  guest?: Actor;
  workspace: string;
  /** The page that holds the chat. */
  parent: string;
  /** The chat's one saved source. */
  briefing: string;
  plan: string;
  hiring: string;
  chat: string;
  /** The chat's route on the API. */
  path: string;
  /** Text that only the body of each mentioned page holds. The model recorder is searched by it. */
  markers: { plan: string; hiring: string };
  /** The body of each mentioned page. */
  texts: { plan: string; hiring: string };
  /** The answer the chat saved, as the model gave it. */
  answer?: string;
  /** The question the chat shows once the server has saved it. */
  questionId?: number;
  /** The id the chat gave the question while the server held it. */
  optimisticId?: string | null;
  /** The questions that the stand-in answer stream was asked to answer, in order. */
  answered: number[];
  held?: HeldQuestion;
  sent?: SentQuestion;
  reader?: Reader;
  prompt?: ReturnType<typeof readRecordedPrompt>;
}

/** What a pill of a sent question shows: its kind, what the reader may know, its text and its name. */
interface ShownPill {
  kind: 'page' | 'person';
  status: string;
  text: string;
  name: string;
}

const scenarios = new WeakMap<Page, MentionChat>();

function scenario(page: Page) {
  const state = scenarios.get(page);

  if (!state) throw new Error('The chat with mentions has not been created');
  return state;
}

function savedQuestionId(state: MentionChat) {
  if (state.questionId === undefined) throw new Error('No question has been saved');
  return state.questionId;
}

function heldQuestion(state: MentionChat) {
  if (!state.held) throw new Error('No question is being held');
  return state.held;
}

function sentQuestion(state: MentionChat) {
  if (!state.sent) throw new Error('No question has been sent');
  return state.sent;
}

function readerOf(state: MentionChat) {
  if (!state.reader) throw new Error('Nobody else has opened the chat');
  return state.reader;
}

function pageId(state: MentionChat, name: string) {
  switch (name) {
    case PLAN:
      return state.plan;
    case HIRING:
      return state.hiring;
    default:
      throw new Error(`No mentioned page is called ${name}`);
  }
}

/** Where '@label' stands in `question`, in UTF-16 code units, as the server counts them. */
function spanOf(label: string, question = QUESTION) {
  const start = question.indexOf(`@${label}`);

  if (start < 0) throw new Error(`"${question}" does not mention ${label}`);
  return { start, end: start + label.length + 1 };
}

/** The mentions of the question, as the chat sends them and the server stores them. */
function sentMentions(state: MentionChat): ChatMention[] {
  return [
    { type: 'person', person_id: state.member.uuid, ...spanOf(MEMBER_NAME) },
    { type: 'page', view_id: state.plan, ...spanOf(PLAN) },
    { type: 'page', view_id: state.hiring, ...spanOf(HIRING) },
  ];
}

/** The pills of the question for a reader who can open both pages, the first one titled `planTitle` now. */
function shownPills(planTitle = PLAN): ShownPill[] {
  return [
    { kind: 'person', status: 'member', text: `@${MEMBER_NAME}`, name: `Person: ${MEMBER_NAME}` },
    { kind: 'page', status: 'available', text: planTitle, name: `Page: ${planTitle}` },
    { kind: 'page', status: 'available', text: HIRING, name: `Page: ${HIRING}` },
  ];
}

/** A new account with this display name, which the roster and the @ menu show. */
async function createActor(request: APIRequestContext, name: string): Promise<Actor> {
  const actor = await createStarterActor(request);

  await apiPost(request, actor.token, '/api/user/update', { name });
  const { uuid } = await apiGet<{ uuid: string }>(request, actor.token, '/api/user/profile');

  return { ...actor, uuid };
}

/** `member` joins the workspace through an invite code, as a member and not as a guest. */
async function joinWorkspace(request: APIRequestContext, owner: Actor, member: Actor, workspace: string) {
  const path = `/api/workspace/${workspace}/invite-code`;

  // A hosted server, which CI's backend is, lets a Free workspace hold one member: its owner.
  grantWorkspaceProSubscription(workspace);

  const created = await apiPost<{ code: string | null }>(request, owner.token, path, { validity_period_hours: 24 });
  const code = created.code ?? (await apiGet<{ code: string | null }>(request, owner.token, path)).code;

  if (!code) throw new Error(`Workspace ${workspace} gave no invite code`);
  await apiPost(request, member.token, '/api/workspace/join-by-invite-code', { code });
}

/** Waits until the search behind the @ menu finds `id` for `query`. */
async function waitUntilMentionable(
  request: APIRequestContext, state: MentionChat, kind: 'person' | 'page', query: string, id: string
) {
  const path = `/api/workspace/${state.workspace}/mentions/search`;

  await expect.poll(async () => {
    const { sections } = await apiPost<{ sections: { items: { object_id?: string }[] }[] }>(
      request, state.owner.token, path, { query, limit: 8, include: [kind] }
    );

    return sections.some(({ items }) => items.some((item) => item.object_id === id));
  }, { timeout: 90_000, intervals: [2_000], message: `The @ menu should find ${query}` }).toBe(true);
}

/**
 * The owner's workspace: a public space with the page "Harbor briefings", which holds the chat and
 * its one saved source, and beside it the two pages the questions mention. Neither of those is a
 * source of the chat.
 */
async function seedMentionChat(request: APIRequestContext): Promise<MentionChat> {
  const owner = await createActor(request, 'Nora Quay');
  const member = await createActor(request, MEMBER_NAME);
  const { id: workspace, space } = await createStarterWorkspace(request, owner.token);
  const view = (parent: string, layout: ViewLayout, name: string, text?: string) =>
    createStarterView(request, owner.token, workspace, parent, layout, name, text);
  const parent = await view(space, ViewLayout.Document, 'Harbor briefings');
  const briefing = await view(parent, ViewLayout.Document, 'Radio briefing', 'The tugboat leaves the harbor at dawn.');
  const markers = { plan: `Beacon-${randomUUID().slice(0, 8)}`, hiring: `Hiring-${randomUUID().slice(0, 8)}` };
  const texts = {
    // The model recorder answers with a document that gives the harbor radio code. Only this page
    // gives one, so an answer shows that the page reached the model.
    plan: `The Q3 plan ships the harbor app. The harbor radio code is ${markers.plan}.`,
    hiring: `Two engineers join in October (${markers.hiring}).`,
  };
  const plan = await view(space, ViewLayout.Document, PLAN, texts.plan);
  const hiring = await view(space, ViewLayout.Document, HIRING, texts.hiring);
  const chat = await view(parent, ViewLayout.AIChat, 'Planning chat');
  const path = `/api/chat/${workspace}/${chat}`;

  await apiPost(request, owner.token, path + '/settings', {
    source_mode: 'selected', full_workspace: false, rag_ids: [briefing],
  });
  return { owner, member, workspace, parent, briefing, plan, hiring, chat, path, markers, texts, answered: [] };
}

function isPost(response: Response, path: string) {
  return response.request().method() === 'POST' && new URL(response.url()).pathname === path;
}

function transcript(page: Page) {
  return page.locator('#messages-scroller');
}

function questionRow(page: Page, id: number | string) {
  return transcript(page).locator(`[data-message-id="${id}"]`);
}

function questionPill(page: Page, state: MentionChat, name: string) {
  return questionRow(page, savedQuestionId(state)).getByTestId('chat-question-mention').filter({ hasText: name });
}

function boxPills(page: Page) {
  return ChatSelectors.messageBox(page).getByTestId('chat-input-mention');
}

function mentionCard(page: Page) {
  return page.getByTestId('chat-question-mention-card');
}

async function expectQuestionPills(scope: Locator, expected: readonly ShownPill[]) {
  const pills = scope.getByTestId('chat-question-mention');

  await expect(pills).toHaveCount(expected.length);
  for (const [index, pill] of expected.entries()) {
    const shown = pills.nth(index);

    await expect(shown).toHaveAttribute('data-mention-kind', pill.kind);
    await expect(shown).toHaveAttribute('data-status', pill.status);
    await expect(shown).toHaveText(pill.text);
    await expect(shown).toHaveAccessibleName(pill.name);
  }
}

/** The chat has read its settings and its saved source, and shows the message box with the @ menu. */
async function expectChatReady(page: Page) {
  await expect(ChatSelectors.relatedViewsButton(page)).toHaveText(/^1( \+ \d)?$/, { timeout: 30_000 });
  await expect(ChatSelectors.messageBox(page)).toHaveAttribute('contenteditable', 'true');
}

/** Types '@' and `query`, and picks the item called `title` from the @ menu, which makes it a pill. */
async function pickMention(page: Page, kind: 'person' | 'page', query: string, title: string) {
  const menu = page.getByTestId('mention-panel');
  const pills = boxPills(page);
  const before = await pills.count();

  await page.keyboard.type('@');
  await expect(menu).toBeVisible();
  await page.keyboard.type(query);
  await menu.locator(`[data-option-kind="${kind}"]`).filter({ hasText: title }).first().click();
  await expect(menu).toBeHidden();
  await expect(pills).toHaveCount(before + 1);
  const picked = pills.nth(before);

  if (kind === 'page') {
    await expect(picked.locator('.mention-inline.underline .mention-icon')).toBeVisible();
    await expect(picked.locator('.mention-content')).toHaveText(title);
  } else {
    await expect(picked.locator('.mention-person')).toHaveText(`@${title}`);
  }
}

/** Answers come from the test, so that the scenarios need no model. The stand-in lasts until a reload. */
async function standInForAnswers(page: Page, state: MentionChat) {
  if (await page.evaluate(() => Boolean(window.testChatProgress))) return;
  await installChatProgressStream(page, state.path);
  state.answered = [];
}

/** Answers the saved question through the stand-in stream, and waits until the chat has saved the answer. */
async function answerWithStandIn(page: Page, state: MentionChat) {
  state.answered.push(savedQuestionId(state));
  await expectStreamRequests(page, state.answered);
  const saved = page.waitForResponse((response) => isPost(response, state.path + '/message/answer'));

  await emitChatFrame(page, { [StreamType.TEXT]: ANSWER }, true);
  expect((await saved).ok()).toBe(true);
}

async function recordSent(state: MentionChat, response: Response) {
  const body = (await response.json()) as SentQuestion['body'];

  state.sent = { payload: response.request().postDataJSON() as SendQuestionPayload, status: response.status(), body };
  if (response.ok() && body.code === 0 && body.data) state.questionId = body.data.message_id;
}

/** Holds the next question the chat sends until `release` is called, so that what shows meanwhile can be read. */
async function holdNextQuestion(page: Page, path: string): Promise<HeldQuestion> {
  let release!: () => void;
  let arrived!: (request: Request) => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const request = new Promise<Request>((resolve) => {
    arrived = resolve;
  });
  let taken = false;

  await page.route((url) => url.pathname === path, async (route) => {
    // Only the first question is held. A CORS preflight to the same route goes on as it is.
    if (taken || route.request().method() !== 'POST') {
      await route.fallback();
      return;
    }

    taken = true;
    arrived(route.request());
    await released;
    await route.continue();
  });
  return { request, release };
}

/** Signs `actor` in to a browser of their own, and opens the chat there. */
async function openChatAs(browser: Browser, page: Page, state: MentionChat, actor: Actor) {
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin, viewport: { width: 1440, height: 900 },
  });
  const readerPage = await context.newPage();

  // Kept before the sign-in, so that the context is closed after the scenario whatever happens.
  state.reader = { context, page: readerPage };
  await signInWithPasswordViaUi(readerPage, actor.email, actor.password, 0, `/app/${state.workspace}/${state.chat}`);
  await expect(questionRow(readerPage, savedQuestionId(state))).toBeVisible({ timeout: 30_000 });
}

function recorder() {
  const url = process.env.APPFLOWY_E2E_MODEL_RECORDER_URL;

  if (!url) throw new Error('APPFLOWY_E2E_MODEL_RECORDER_URL names no model recorder');
  return new URL('/requests', url);
}

/** What the model was sent to answer the question. Only the body of Q3 Plan holds its marker. */
async function recordedPrompt(request: APIRequestContext, state: MentionChat) {
  state.prompt ??= readRecordedPrompt(await getRecordedRequests(request, recorder(), state.markers.plan));
  return state.prompt;
}

async function chatHistory(request: APIRequestContext, state: MentionChat) {
  return (await apiGet<{ messages: ChatMessage[] }>(request, state.owner.token, state.path + '/message')).messages;
}

Before({ tags: '@chat-question-mentions' }, async ({ $testInfo }) => {
  // Three accounts and a workspace are made through the API, the @ menu has to find them, and other
  // readers sign in to browsers of their own.
  $testInfo.setTimeout($testInfo.timeout + 120_000);
});

Before({ tags: '@chat-mentions-recording' }, async ({ $testInfo }) => {
  $testInfo.setTimeout($testInfo.timeout + ANSWER_TIMEOUT_MS);
});

After({ tags: '@chat-question-mentions' }, async ({ page }) => {
  await scenarios.get(page)?.reader?.context.close();
});

Given(
  'a chat under a shared page reads one saved source, beside the pages Q3 Plan and Hiring plan',
  async ({ page, request }) => {
    const state = await seedMentionChat(request);

    scenarios.set(page, state);
    await waitUntilMentionable(request, state, 'page', PLAN, state.plan);
    await waitUntilMentionable(request, state, 'page', HIRING, state.hiring);
  }
);

Given('Annie Lee is a member of the workspace', async ({ page, request }) => {
  const state = scenario(page);

  await joinWorkspace(request, state.owner, state.member, state.workspace);
  await waitUntilMentionable(request, state, 'person', MEMBER_NAME, state.member.uuid);
});

When('I open the chat', async ({ page, request }) => {
  const state = scenario(page);
  const settings = await apiGet<ChatSettings>(request, state.owner.token, state.path + '/settings');

  expect(settings.mentions, 'This Cloud does not offer mentions in the chat').toEqual({ pages: true, people: true });
  await signInWithPasswordViaUi(page, state.owner.email, state.owner.password, 0, '/app/trash');
  await page.goto(`/app/${state.workspace}/${state.chat}`);
  await expectChatReady(page);
  await selectFixtureChatModel(page, request, state.owner.token, state.workspace, state.chat);
});

When(
  'I write a question that mentions Annie Lee, Q3 Plan and Hiring plan, picking each from the @ menu',
  async ({ page }) => {
    await ChatSelectors.messageBox(page).click();
    await pickMention(page, 'person', 'Annie', MEMBER_NAME);
    await page.keyboard.type(' compare ');
    await pickMention(page, 'page', 'Q3', PLAN);
    await page.keyboard.type(' with ');
    await pickMention(page, 'page', 'Hiring', HIRING);
    await page.keyboard.type('?');
  }
);

Then('the message box holds the question with a pill for each mention', async ({ page }) => {
  await expectChatMessageBoxText(page, `@${MEMBER_NAME} compare ${PLAN} with ${HIRING}?`);
  await expect(boxPills(page)).toHaveText([`@${MEMBER_NAME}`, PLAN, HIRING]);
  for (const [index, kind] of ['person', 'page', 'page'].entries()) {
    await expect(boxPills(page).nth(index)).toHaveAttribute('data-mention-kind', kind);
  }
});

Then('the sources chip adds the two pages to the saved source and leaves the person out', async ({ page }) => {
  await expect(ChatSelectors.relatedViewsButton(page)).toHaveText('1 + 2');
  // Named by what it shows, which a voice user says to press it, and described in words.
  await expect(ChatSelectors.relatedViewsButton(page)).toHaveAccessibleName('1 + 2');
  await expect(ChatSelectors.relatedViewsButton(page)).toHaveAccessibleDescription('1 source and 2 mentioned pages');
});

When('I send the question while the server holds it', async ({ page }) => {
  const state = scenario(page);

  await standInForAnswers(page, state);
  state.held = await holdNextQuestion(page, state.path + '/message/question');
  await ChatSelectors.sendButton(page).click();
  await state.held.request;
});

Then('the request carries each mention with its place in the question', async ({ page }) => {
  const state = scenario(page);
  const payload = (await heldQuestion(state).request).postDataJSON() as SendQuestionPayload;

  expect(payload).toMatchObject({ content: QUESTION, message_type: MessageType.User });
  expect(payload).not.toHaveProperty('starter_page_context_id');
  expect(payload.mentions).toEqual(sentMentions(state));
});

Then('the question shows its pills before the server has saved it', async ({ page }) => {
  const rows = transcript(page).locator('[data-message-id]');

  await expect(rows).toHaveCount(1);
  await expectQuestionPills(rows.first(), shownPills());
  scenario(page).optimisticId = await rows.first().getAttribute('data-message-id');
});

When('the server saves the question', async ({ page }) => {
  const state = scenario(page);
  const saved = page.waitForResponse((response) => isPost(response, state.path + '/message/question'));

  heldQuestion(state).release();
  await recordSent(state, await saved);
  expect(sentQuestion(state).status).toBe(200);
  await answerWithStandIn(page, state);
});

Then('the saved question shows the same pills', async ({ page }) => {
  const state = scenario(page);

  // The question the chat showed is now the one the server saved, under the server's id.
  await expect(questionRow(page, state.optimisticId ?? '')).toHaveCount(0);
  await expectQuestionPills(questionRow(page, savedQuestionId(state)), shownPills());
});

Then("the chat's saved sources are unchanged", async ({ page, request }) => {
  const state = scenario(page);
  const settings = await apiGet<ChatSettings>(request, state.owner.token, state.path + '/settings');

  // A mentioned page is read for its question alone. It never becomes a source of the chat.
  expect(settings).toMatchObject({ source_mode: 'selected', rag_ids: [state.briefing] });
});

Given('I have sent a question that mentions Annie Lee, Q3 Plan and Hiring plan', async ({ page, request }) => {
  const state = scenario(page);
  const mentions = sentMentions(state);
  const payload: SendQuestionPayload = { content: QUESTION, message_type: MessageType.User, mentions };
  const question = await apiPost<ChatMessage>(request, state.owner.token, state.path + '/message/question', payload);

  // The server keeps the ids and ranges it was sent, and gives them back.
  expect(question.author.meta?.mentions).toEqual(mentions);
  await apiPost(request, state.owner.token, state.path + '/message/answer', {
    question_message_id: question.message_id, content: ANSWER,
  });
  state.questionId = question.message_id;
  await page.reload();
  await expectChatReady(page);
  await expect(questionRow(page, question.message_id)).toBeVisible();
});

When('I rest the pointer on the pill of {string}', async ({ page }, name: string) => {
  // Away from every pill first: a card stays a moment after the pointer leaves its pill.
  await page.mouse.move(0, 0);
  await expect(mentionCard(page)).toHaveCount(0);
  await questionPill(page, scenario(page), name).hover();
  await expect(mentionCard(page)).toBeVisible();
});

Then('the card of Annie Lee shows her name, her e-mail address and her role', async ({ page }) => {
  const card = mentionCard(page);

  await expect(card).toHaveAccessibleName(`Person: ${MEMBER_NAME}`);
  await expect(card.getByTestId('chat-mention-person-name')).toHaveText(MEMBER_NAME);
  // The owner of the workspace may see how to reach a member.
  await expect(card.getByTestId('chat-mention-person-email')).toHaveText(scenario(page).member.email);
  await expect(card.getByTestId('chat-mention-person-role')).toHaveAttribute('data-role', 'member');
  await expect(card.getByTestId('chat-mention-person-role')).toHaveText('Member');
});

Then('the card of Q3 Plan shows its title, where it is and what kind of page it is', async ({ page }) => {
  const card = mentionCard(page);

  await expect(card).toHaveAccessibleName(`Page: ${PLAN}`);
  await expect(card.getByTestId('chat-mention-page-title')).toHaveText(PLAN);
  // The space of the starter workspace.
  await expect(card.getByTestId('chat-mention-page-path')).toHaveText('Dispatch');
  await expect(card.getByTestId('chat-mention-page-layout')).toHaveText('Document');
});

When('I choose Open on the card', async ({ page }) => {
  await mentionCard(page).getByRole('button', { name: 'Open', exact: true }).click();
});

Then('Q3 Plan opens in the side panel, and the chat stays open', async ({ page }) => {
  const state = scenario(page);
  const panel = page.getByTestId('chat-source-panel');

  await expect(panel).toBeVisible();
  await expect(panel).toHaveAccessibleName(PLAN);
  // The editor's code loads when a page is first opened in a browser, and a dev server sends it
  // as some 600 modules: 13 s on a loaded machine, while the page's own requests take one.
  await expect(panel.getByText(state.texts.plan)).toBeVisible({ timeout: 60_000 });
  await expect(mentionCard(page)).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe(`/app/${state.workspace}/${state.chat}`);
  await expect(questionRow(page, savedQuestionId(state))).toBeVisible();
});

When('I focus the pill of {string} and press {string}', async ({ page }, name: string, key: string) => {
  const pill = questionPill(page, scenario(page), name);

  await pill.focus();
  await expect(pill).toBeFocused();
  await page.keyboard.press(key);
});

Then(
  'the card of the page {string} is open with the focus on its {string} button',
  async ({ page }, title: string, button: string) => {
    const card = mentionCard(page);

    await expect(card).toHaveAccessibleName(`Page: ${title}`);
    await expect(card.getByRole('button', { name: button, exact: true })).toBeFocused();
  }
);

Then('the card of the person {string} is open with the focus in it', async ({ page }, name: string) => {
  const card = mentionCard(page);

  await expect(card).toHaveAccessibleName(`Person: ${name}`);
  // The card of a person has nothing to press, so the card itself takes the focus.
  await expect(card).toBeFocused();
});

When('I close the card with Escape', async ({ page }) => {
  await page.keyboard.press('Escape');
});

Then('the card is closed and the focus is back on the pill of {string}', async ({ page }, name: string) => {
  await expect(mentionCard(page)).toHaveCount(0);
  await expect(questionPill(page, scenario(page), name)).toBeFocused();
});

When('Annie Lee opens the chat in her own browser', async ({ browser, page }) => {
  const state = scenario(page);

  await openChatAs(browser, page, state, state.member);
});

Then('she sees the question with a pill for herself and for both pages', async ({ page }) => {
  const state = scenario(page);

  await expectQuestionPills(questionRow(readerOf(state).page, savedQuestionId(state)), shownPills());
});

Given('a guest is given the page of the chat, and no other page', async ({ page, request }) => {
  const state = scenario(page);
  const guest = await createActor(request, GUEST_NAME);

  // Sharing a page with someone outside the workspace makes them its guest. The mentioned pages
  // sit beside the chat's page, so the guest cannot open them.
  await shareFixturePage(request, state.owner.token, state.workspace, state.parent, guest.email);
  state.guest = guest;
});

When('the guest opens the chat in their own browser', async ({ browser, page }) => {
  const state = scenario(page);

  if (!state.guest) throw new Error('No guest has been given the page of the chat');
  await openChatAs(browser, page, state, state.guest);
});

Then('the guest sees {string} in place of both pages', async ({ page }, label: string) => {
  const state = scenario(page);
  const closed: ShownPill = { kind: 'page', status: 'denied', text: label, name: `Page: ${label}` };
  const [person] = shownPills();

  await expectQuestionPills(questionRow(readerOf(state).page, savedQuestionId(state)), [person, closed, closed]);
});

Then('the guest sees the card of Annie Lee without her e-mail address', async ({ page }) => {
  const state = scenario(page);
  const guestPage = readerOf(state).page;
  const card = mentionCard(guestPage);

  await questionPill(guestPage, state, MEMBER_NAME).hover();
  await expect(card).toHaveAccessibleName(`Person: ${MEMBER_NAME}`);
  await expect(card.getByTestId('chat-mention-person-name')).toHaveText(MEMBER_NAME);
  await expect(card.getByTestId('chat-mention-person-role')).toHaveAttribute('data-role', 'member');
  // The members of a workspace are not a guest's to reach.
  await expect(card.getByTestId('chat-mention-person-email')).toHaveCount(0);
  await expect(card.getByTestId('chat-mention-person-description')).toHaveCount(0);
  await expect(card).not.toContainText(state.member.email);
});

When('the page {string} is renamed to {string}', async ({ page, request }, name: string, renamed: string) => {
  const state = scenario(page);

  await apiPatch(request, state.owner.token, `/api/workspace/${state.workspace}/page-view/${pageId(state, name)}`, {
    name: renamed,
  });
});

When('I open the chat again', async ({ page }) => {
  await page.reload();
  await expectChatReady(page);
  await expect(questionRow(page, savedQuestionId(scenario(page)))).toBeVisible();
});

Then('the pill shows {string}, and the question is stored as it was sent', async ({ page, request }, title: string) => {
  const state = scenario(page);

  await expectQuestionPills(questionRow(page, savedQuestionId(state)), shownPills(title));
  const question = (await chatHistory(request, state)).find(({ message_id }) => message_id === savedQuestionId(state));

  // The id says which page is meant. The text keeps the title the sender saw.
  expect(question?.content).toBe(QUESTION);
  expect(question?.author.meta?.mentions).toEqual(sentMentions(state));
});

When('I send the question', async ({ page }) => {
  const state = scenario(page);

  await standInForAnswers(page, state);
  const sent = page.waitForResponse((response) => isPost(response, state.path + '/message/question'));

  await ChatSelectors.sendButton(page).click();
  await recordSent(state, await sent);
  if (sentQuestion(state).status === 200) await answerWithStandIn(page, state);
});

Then('the question is back in the message box, and the chat saved nothing', async ({ page, request }) => {
  const state = scenario(page);
  const { status, body } = sentQuestion(state);

  // The server names the refused mentions by their place in the list that was sent: both pages.
  expect(status).toBe(400);
  expect(body.mention_errors).toHaveLength(2);
  expect(body.mention_errors).toEqual(expect.arrayContaining([
    { index: 1, reason: 'not_shared' },
    { index: 2, reason: 'not_shared' },
  ]));
  await expectChatMessageBoxText(page, `@${MEMBER_NAME} compare ${PLAN} with ${HIRING}?`);
  await expect(transcript(page).locator('[data-message-id]')).toHaveCount(0);
  expect(await chatHistory(request, state)).toHaveLength(0);
});

Then('both page pills are marked {string}', async ({ page }, reason: string) => {
  const pages = boxPills(page).and(page.locator('[data-mention-kind="page"]'));
  const person = boxPills(page).and(page.locator('[data-mention-kind="person"]'));
  const refusals = page.getByTestId('chat-input-mention-refusals').getByRole('listitem');

  await expect(pages).toHaveCount(2);
  for (const pill of await pages.all()) {
    await expect(pill).toHaveAttribute('data-refused', 'not_shared');
    await expect(pill).toHaveAttribute('title', reason);
  }
  await expect(person).not.toHaveAttribute('data-refused');
  await expect(refusals).toHaveCount(2);
  await expect(refusals.nth(0)).toContainText(`@${PLAN} ${reason}`);
  await expect(refusals.nth(1)).toContainText(`@${HIRING} ${reason}`);
});

When('I remove both pages from the question', async ({ page }) => {
  for (const title of [PLAN, HIRING]) {
    await page.getByRole('button', { name: `Remove the mention of ${title}`, exact: true }).click();
  }

  // Each page goes with the space that followed it.
  await expectChatMessageBoxText(page, `@${MEMBER_NAME} compare with ?`);
  await expect(page.getByTestId('chat-input-mention-refusals')).toHaveCount(0);
});

Then('the saved question mentions Annie Lee alone', async ({ page, request }) => {
  const state = scenario(page);
  const content = `@${MEMBER_NAME} compare with ?`;
  const mentions: ChatMention[] = [{ type: 'person', person_id: state.member.uuid, ...spanOf(MEMBER_NAME, content) }];
  const { payload, status } = sentQuestion(state);

  expect(status).toBe(200);
  expect(payload).toMatchObject({ content, mentions });
  await expectQuestionPills(questionRow(page, savedQuestionId(state)), [shownPills()[0]]);
  const questions = (await chatHistory(request, state)).filter(({ author }) => author.author_type === AuthorType.Human);

  expect(questions).toHaveLength(1);
  expect(questions[0]).toMatchObject({ content, author: { meta: { mentions } } });
});

When('I send the question and wait for the answer', async ({ page }) => {
  const state = scenario(page);
  const question = page.waitForResponse((response) => isPost(response, state.path + '/message/question'));
  const answer = page.waitForResponse((response) => isPost(response, state.path + '/message/answer'), {
    timeout: ANSWER_TIMEOUT_MS,
  });

  await ChatSelectors.sendButton(page).click();
  await recordSent(state, await question);
  expect(sentQuestion(state).status).toBe(200);
  const saved = await answer;

  expect(saved.ok()).toBe(true);
  state.answer = (saved.request().postDataJSON() as { content: string }).content;
});

Then('the answer gives the harbor radio code from Q3 Plan', async ({ page }) => {
  const state = scenario(page);

  // The recorder answers only from a source that gives the code, and only Q3 Plan does.
  expect(state.answer).toContain(state.markers.plan);
  await expect(transcript(page).getByText(state.markers.plan).first()).toBeVisible();
});

Then('the AI received the question with an alias in place of each mention', async ({ page, request }) => {
  const prompt = await recordedPrompt(request, scenario(page));

  // A title or a name in the question would read as part of what the sender asks.
  expect(prompt.question).toBe(ALIASED_QUESTION);
});

Then('the AI read both mentioned pages and was told who Annie Lee is', async ({ page, request }) => {
  const state = scenario(page);
  const { evidence } = await recordedPrompt(request, state);

  // Neither page is a source of the chat. Each was read because the question mentions it.
  expect(evidence.sources).toEqual(expect.arrayContaining([
    expect.objectContaining({ page: idForModel(state.plan), text: expect.stringContaining(state.markers.plan) }),
    expect.objectContaining({ page: idForModel(state.hiring), text: expect.stringContaining(state.markers.hiring) }),
  ]));
  // Titles and names reach the model as data, beside the alias that stands for each in the question.
  expect(evidence.mentions).toEqual(expect.arrayContaining([
    expect.objectContaining({ ref: '@P1', page: idForModel(state.plan), title: PLAN }),
    expect.objectContaining({ ref: '@P2', page: idForModel(state.hiring), title: HIRING }),
    expect.objectContaining({ ref: '@U1', person: state.member.uuid, name: MEMBER_NAME }),
  ]));
});
