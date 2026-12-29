import { randomUUID } from 'node:crypto';

import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { AccessLevel, ViewLayout } from '../../../src/application/types';
import { signInWithPasswordViaUi } from '../../support/auth-flow-helpers';
import { apiGet, apiPost } from '../../support/dashboard-shared-helpers';
import {
  createStarterActor, createStarterView, createStarterWorkspace, expectPendingSourceQuestion, selectFixtureChatModel, sourceReferenceReply,
} from '../../support/page-starter-questions';
import { shareFixturePage } from '../../support/rooted-page-context';
import { ChatSelectors } from '../../support/selectors';

import type { ChatMessage } from '../../../src/components/chat/types/request';

const { Before, Given, When, Then } = createBdd();
const title = 'Aurora handover card';
const question = 'Which radio code is on the Aurora handover card?';
const preview = { view_ids: [], confirm: false, question };

async function seedPersonalSource(request: APIRequestContext) {
  const sender = await createStarterActor(request);
  const author = await createStarterActor(request);
  const reader = await createStarterActor(request);
  const { id: workspace, space } = await createStarterWorkspace(request, sender.token);
  const parent = await createStarterView(request, sender.token, workspace, space, ViewLayout.Document, 'Harbor dispatch');
  const doc = (name: string, content: string) =>
    createStarterView(request, sender.token, workspace, parent, ViewLayout.Document, name, content);
  const selected = [
    await doc('Maintenance kit', 'The kit contains three yellow life vests.'),
    await doc('Crew roster', 'Nia covers the morning watch.'),
  ];
  const chat = await createStarterView(request, sender.token, workspace, parent, ViewLayout.AIChat, 'Dispatch questions');

  // Every reader of the chat can open this folder, but it is not part of the workspace wiki.
  const drafts = randomUUID();

  await apiPost(request, sender.token, `/api/workspace/${workspace}/space`, {
    view_id: drafts, name: 'Drafts', space_permission: 1, space_icon: '', space_icon_color: '',
  });
  const folder = await createStarterView(request, sender.token, workspace, drafts, ViewLayout.Document, 'Night handover');

  for (const page of [parent, folder]) {
    await shareFixturePage(request, sender.token, workspace, page, author.email, AccessLevel.ReadAndWrite);
    await shareFixturePage(request, sender.token, workspace, page, reader.email);
  }

  // A different author keeps the original out of the sender's activity until the explicit favorite.
  const code = `Beacon-${randomUUID().slice(0, 8)}`;
  const fact = `The radio code for the Aurora handover is ${code}.`;
  const card = await createStarterView(request, author.token, workspace, folder, ViewLayout.Document, title, fact);
  const path = `/api/chat/${workspace}/${chat}`;
  const offer = (token: string) => apiPost<{ references: { view_id: string; title: string }[] }>(
    request, token, path + '/source-references', preview
  );
  const wikiPages = async (token: string, scope: 'personal' | 'workspace') => {
    const wiki = await apiGet<{ pages: { page_id: string }[] }>(
      request, token, `/api/workspace/${workspace}/wiki/${scope}?page_id=${card}`
    );

    return wiki.pages.map(({ page_id }) => page_id);
  };

  const history = async () => (await apiGet<{ messages: ChatMessage[] }>(request, reader.token, path + '/message')).messages;

  await apiPost(request, sender.token, path + '/settings', { source_mode: 'selected', full_workspace: false, rag_ids: selected });
  expect(await offer(sender.token)).toEqual({ references: [] });
  return { workspace, chat, card, code, fact, path, sender, reader, selected, offer, wikiPages, history };
}

const fixtures = new WeakMap<Page, Awaited<ReturnType<typeof seedPersonalSource>>>();

function fixture(page: Page) {
  const data = fixtures.get(page);

  if (!data) throw new Error('Missing personal wiki fixture');
  return data;
}

Before({ tags: '@personal-wiki-source' }, async ({ $testInfo }) => {
  $testInfo.setTimeout(240_000);
});

Given('my shared chat has two saved documents and a colleague has written an Aurora handover card', async ({ page, request }) => {
  const data = await seedPersonalSource(request);

  fixtures.set(page, data);
  await signInWithPasswordViaUi(page, data.sender.email, data.sender.password, 0, '/app/trash');
  await page.goto(`/app/${data.workspace}/${data.card}`);
  await expect(page.getByText(data.fact, { exact: true }).first()).toBeVisible();
});

When('I favorite the handover card and ask the chat for its radio code', async ({ page, request }) => {
  const data = fixture(page);
  const favorite = page.getByTestId('favorite-button');

  await favorite.click();
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => data.wikiPages(data.sender.token, 'personal')).toContain(data.card);
  expect(await data.wikiPages(data.sender.token, 'workspace')).not.toContain(data.card);
  expect(await data.wikiPages(data.reader.token, 'personal')).not.toContain(data.card);
  expect(await data.offer(data.reader.token)).toEqual({ references: [] });
  const candidate = { references: [{ view_id: data.card, title }] };

  await expect.poll(() => data.offer(data.sender.token), { timeout: 30_000 }).toEqual(candidate);
  await page.goto(`/app/${data.workspace}/${data.chat}`);
  await expect(page.getByTestId('chat-input-related-views')).toHaveText('2');
  await selectFixtureChatModel(page, request, data.sender.token, data.workspace, data.chat);
  await ChatSelectors.messageBox(page).fill(question);
  const [response] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === data.path + '/source-references' && r.request().method() === 'POST'),
    page.getByTestId('chat-input-send').click(),
  ]);

  expect(response.request().postDataJSON()).toEqual(preview);
  expect(await response.json()).toMatchObject({ code: 0, data: candidate });
});

Then('the chat offers the original card from my personal wiki before sending', async ({ page }) => {
  await expectPendingSourceQuestion(page, question);
  const reply = sourceReferenceReply(page);

  await expect(reply.getByRole('link', { name: title, exact: true })).toBeVisible();
  await expect(reply.getByRole('checkbox', { name: title, exact: true })).toBeChecked();
  await expect(reply).not.toContainText(/personal wiki|workspace wiki/i);
  expect(await fixture(page).history()).toHaveLength(0);
});

When('I inspect the card and choose to add it to the shared chat', async ({ page }) => {
  const data = fixture(page);
  const reply = sourceReferenceReply(page);
  const [original] = await Promise.all([page.waitForEvent('popup'), reply.getByRole('link', { name: title }).click()]);

  try {
    await expect(original.getByText(data.fact, { exact: true }).first()).toBeVisible();
  } finally {
    await original.close();
  }

  await expectPendingSourceQuestion(page, question);
  const posted = (suffix: string, timeout = 30_000) => page.waitForResponse((r) =>
    new URL(r.url()).pathname === data.path + suffix && r.request().method() === 'POST', { timeout });
  const [confirmed, sent, saved] = await Promise.all([
    posted('/source-references'), posted('/message/question'), posted('/message/answer', 150_000),
    reply.getByRole('button', { name: 'Add and send' }).click(),
  ]);

  expect(confirmed.request().postDataJSON()).toEqual({ view_ids: [data.card], confirm: true, discovery_question: question });
  expect(await confirmed.json()).toMatchObject({ code: 0 });
  const submitted = await sent.json();

  expect(submitted).toMatchObject({ code: 0, data: { content: question } });
  expect(saved.request().postDataJSON()).toMatchObject({ question_message_id: submitted.data.message_id });
  expect(await saved.json()).toMatchObject({ code: 0 });
});

Then('the other reader sees three saved sources and the answer includes the card’s radio code', async ({ page, request }) => {
  const data = fixture(page);
  const settings = await apiGet<{ rag_ids: string[] }>(request, data.reader.token, data.path + '/settings');

  expect(settings.rag_ids.sort()).toEqual([...data.selected, data.card].sort());
  const messages = await data.history();

  expect(messages.some(({ content }) => content.toLowerCase().includes(data.code.toLowerCase()))).toBe(true);
  expect(messages.filter(({ content }) => content === question)).toHaveLength(1);
  await expect(page.getByTestId('chat-pending-turn')).toHaveCount(0);
  await expect(page.locator('#messages-scroller')).toContainText(data.code, { ignoreCase: true });
  await expect(page.getByTestId('chat-input-related-views')).toHaveText('3');
});
