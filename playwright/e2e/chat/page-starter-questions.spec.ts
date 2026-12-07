import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

import { expect, test, type APIRequestContext } from '@playwright/test';

import { ViewLayout } from '../../../src/application/types';
import { StreamType } from '../../../src/components/chat/types/request';
import { signInWithPasswordViaUi } from '../../support/auth-flow-helpers';
import { createConfirmedPasswordUser, DEFAULT_LOCAL_FIXTURE_PASSWORD } from '../../support/auth-utils';
import { apiGet, apiHeaders, apiPost } from '../../support/dashboard-shared-helpers';
import { closedIssue, editFixtureParagraph, meetingDecision, openIssue, putIssueRow, readFixtureFolder, seedPageContextSources, setIssueFilter } from '../../support/page-context-fixture';
import { requireLocalPageContextServices, signInPageContextActor } from '../../support/page-context-manifest';
import { shareFixturePage } from '../../support/rooted-page-context';
import { TestConfig } from '../../support/test-config';

test.use({ trace: 'off', video: 'off' });

async function actor(request: APIRequestContext) {
  requireLocalPageContextServices();
  const email = `chat-starters-${randomUUID()}@example.test`;
  const password = process.env.APPFLOWY_E2E_PASSWORD || DEFAULT_LOCAL_FIXTURE_PASSWORD;

  await createConfirmedPasswordUser(request, email, password);
  const { token } = await signInPageContextActor(request, email, password);
  const verify = await request.get(`${TestConfig.apiUrl}/api/user/verify/${token}`);

  expect((await verify.json()).code).toBe(0);
  return { email, password, token };
}

async function workspace(request: APIRequestContext, token: string) {
  const { workspace_id: id } = await apiPost<{ workspace_id: string }>(request, token, '/api/workspace', {
    workspace_name: 'Page starter questions',
  });
  const space = randomUUID();

  await apiPost(request, token, `/api/workspace/${id}/space`, {
    view_id: space, name: 'Dispatch', space_permission: 0, space_icon: '', space_icon_color: '',
  });
  return { id, space };
}

async function createView(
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

const startersPath = (ws: string, chat: string, parent: string) =>
  `/api/chat/${ws}/${chat}/suggested-questions?page_context_id=${parent}`;

async function questions(request: APIRequestContext, token: string, ws: string, chat: string, parent: string, lang = 'en') {
  const response = await request.get(`${TestConfig.apiUrl}${startersPath(ws, chat, parent)}`, {
    headers: { ...apiHeaders(token), 'Accept-Language': lang },
  });

  expect(response.status()).toBe(200);
  const body = await response.json();

  expect(body, `starter questions HTTP ${response.status()}`).toMatchObject({ code: 0 });
  expect(response.headers()['cache-control']).toContain('no-store');
  expect(Array.isArray(body.data.questions)).toBe(true);
  return body.data.questions as string[];
}

test('starter questions follow the current chat parent and its readable children across moves and trash', async ({ request }) => {
  const owner = await actor(request);
  const guest = await actor(request);
  const { id, space } = await workspace(request, owner.token);
  const create = (parent: string, layout: ViewLayout, name: string, text?: string) =>
    createView(request, owner.token, id, parent, layout, name, text);
  const root = await create(space, ViewLayout.Document, 'Dispatch notes', 'Decision: use the copper ferry.');
  const child = await create(root, ViewLayout.Document, 'Checklist', 'Action: calibrate the cobalt lamp.');
  const other = await create(space, ViewLayout.Document, 'Other dispatch', 'Decision: survey the amber pier.');
  const chat = await create(root, ViewLayout.AIChat, 'New dispatch chat');
  const current = (parent: string, lang?: string) => questions(request, owner.token, id, chat, parent, lang);

  const initial = (await current(root)).join('\n');

  expect(initial).toMatch(/copper ferry/i);
  expect(initial).toMatch(/cobalt lamp/i);
  expect(initial).not.toMatch(/amber pier/i);
  const localized = await current(root, 'zh-CN');

  expect(localized.some((q) => /copper ferry/i.test(q) && /[\u4e00-\u9fff]/u.test(q))).toBe(true);

  async function denied(token: string, parent: string) {
    const response = await request.get(`${TestConfig.apiUrl}${startersPath(id, chat, parent)}`, { headers: apiHeaders(token) });
    const body = await response.json();

    expect(body.code).not.toBe(0);
    expect(body.data?.questions).toBeUndefined();
    expect(JSON.stringify(body)).not.toMatch(/copper ferry|cobalt lamp|amber pier/i);
  }

  await denied(guest.token, root);
  await denied(owner.token, other);
  await shareFixturePage(request, owner.token, id, root, guest.email);
  expect((await questions(request, guest.token, id, chat, root)).join('\n')).toMatch(/cobalt lamp/i);
  const revoke = (view: string) => apiPost(request, owner.token, `/api/sharing/workspace/${id}/view/${view}/revoke-access`, {
    emails: [guest.email],
  });

  await revoke(child);
  const restricted = (await questions(request, guest.token, id, chat, root)).join('\n');

  expect(restricted).toMatch(/copper ferry/i);
  expect(restricted).not.toMatch(/cobalt lamp/i);
  const editedAction = 'Action: replace the scarlet antenna.';

  await editFixtureParagraph(request, owner.token, id, child, 'Action: calibrate the cobalt lamp.', editedAction);
  const edited = (await current(root)).join('\n');

  expect(edited).toMatch(/scarlet antenna/i);
  expect(edited).not.toMatch(/cobalt lamp/i);
  await revoke(chat);
  await denied(guest.token, root);
  await apiPost(request, owner.token, `/api/workspace/${id}/page-view/${child}/move-to-trash`, {});
  expect((await current(root)).join('\n')).not.toMatch(/cobalt lamp|scarlet antenna/i);
  await apiPost(request, owner.token, `/api/workspace/${id}/page-view/${chat}/move`, { new_parent_view_id: other });
  await denied(owner.token, root);
  const moved = (await current(other)).join('\n');

  expect(moved).toMatch(/amber pier/i);
  expect(moved).not.toMatch(/copper ferry|cobalt lamp/i);
  const blank = await create(space, ViewLayout.Document, 'Blank');
  const blankChat = await create(blank, ViewLayout.AIChat, 'New chat');

  expect(await questions(request, owner.token, id, blankChat, blank)).toEqual([]);
});

test('starters for a space and a mounted database use only content visible in their scope', async ({ request }) => {
  const { token } = await actor(request);
  const f = await seedPageContextSources(request, token);
  const chat = (parent: string) => createView(request, token, f.workspace, parent, ViewLayout.AIChat, 'Start a discussion');
  const spaceChat = await chat(f.space);

  await setIssueFilter(request, token, f, 'issue-open');
  const tabChat = await chat(f.mountedTab);
  const spaceQuestions = await questions(request, token, f.workspace, spaceChat, f.space);

  expect(spaceQuestions.join('\n')).toMatch(/lighthouse/i);
  const tabQuestions = await questions(request, token, f.workspace, tabChat, f.mountedTab);

  expect(tabQuestions.join('\n')).toContain(openIssue);
  expect(tabQuestions.join('\n')).not.toContain(closedIssue);
  await setIssueFilter(request, token, f, 'issue-closed');
  const afterFilterChange = (await questions(request, token, f.workspace, tabChat, f.mountedTab)).join('\n');

  expect(afterFilterChange).toContain(closedIssue);
  expect(afterFilterChange).not.toContain(openIssue);
});

interface ProviderMessage {
  role: string;
  content: string | { type: string; text?: string }[];
}

interface AnswerEvent {
  [StreamType.TEXT]?: string;
  [StreamType.META_DATA]?: { citation_id: string; view_id: string; database_row_id?: string }[];
}

interface ProviderSource {
  alias: string;
  kind: string;
  object_id: string;
  view_id: string;
  text: string;
}

test('selecting a starter feeds both readable children of Page A to the model and renders their cited answer', async ({ page, request }, testInfo) => {
  test.setTimeout(150_000);
  const recorder = process.env.APPFLOWY_E2E_MODEL_RECORDER_URL;

  test.skip(!recorder, 'Set APPFLOWY_E2E_MODEL_RECORDER_URL to the model recorder used by local AI.');
  const recordsUrl = new URL('/requests', recorder);

  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(recordsUrl.hostname);
  const owner = await actor(request);
  const f = await seedPageContextSources(request, owner.token);
  const { workspace: id } = f;
  const suffix = randomUUID().slice(0, 8);
  const marker = `Beacon-${suffix}`;
  const previousFact = `The old harbor radio code was Violet-${suffix}.`;
  const docFact = `The harbor radio code is ${marker}.`;
  const visibleRow = `Transfer the cobalt barge ${suffix}`;
  const hiddenRow = `Hidden maroon cargo ${suffix}`;
  const parent = await createView(request, owner.token, id, f.space, ViewLayout.Document, 'Page A', 'Review the harbor dispatch.');
  const child = await createView(request, owner.token, id, parent, ViewLayout.Document, 'Radio briefing', previousFact);

  // Reuse the native grid fixture, move its canonical container under A, then filter the saved primary tab.
  await apiPost(request, owner.token, `/api/workspace/${id}/page-view/${f.external}/move`, { new_parent_view_id: parent });
  const updateRow = (key: string, title: string, status: string) => putIssueRow(request, owner.token, id, f.externalDatabase, key, {
    [f.titleField]: title, [f.statusField]: [status],
  });

  expect(await updateRow(f.openRowKey, visibleRow, 'issue-open')).toBe(f.openRow);
  expect(await updateRow(f.closedRowKey, hiddenRow, 'issue-closed')).toBe(f.closedRow);
  await setIssueFilter(request, owner.token, f, 'issue-open', f.externalTab);
  const beforeChat = await readFixtureFolder(request, owner.token, id, parent);

  expect(beforeChat.children.map((view) => view.view_id).sort()).toEqual([child, f.external].sort());
  const chat = await createView(request, owner.token, id, parent, ViewLayout.AIChat, 'Harbor chat');
  const path = `/api/chat/${id}/${chat}`;

  await signInWithPasswordViaUi(page, owner.email, owner.password, 0, '/app/trash');
  const loaded = page.waitForResponse((res) => {
    const url = new URL(res.url());

    return url.pathname === path + '/suggested-questions' && url.searchParams.get('page_context_id') === parent;
  });

  await page.goto(`/app/${id}/${chat}`);
  const response = await loaded;

  expect(response.status()).toBe(200);
  const { data } = await response.json();
  const question = (data.questions as string[]).find((q) => /review the harbor dispatch/i.test(q));

  expect(question).toBeTruthy();
  expect(question).not.toContain(marker);
  expect(question).not.toContain(visibleRow);
  const chip = page.getByRole('button', { name: question!, exact: true });

  await expect(chip).toBeVisible();
  // The answer must resolve current evidence even though the starter was generated before the edit.
  await editFixtureParagraph(request, owner.token, id, child, previousFact, docFact);
  const answered = page.waitForResponse((res) =>
    res.request().method() === 'POST' && new URL(res.url()).pathname === path + '/answer/stream'
  );

  await chip.click();
  const answer = await answered;

  expect(answer.request().postDataJSON()).toEqual({
    verify_starter_question: true,
    private_evidence: { query: question, page_context_id: parent, context_chat_id: chat },
  });
  expect(answer.status()).toBe(200);
  const events = (await answer.text()).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as AnswerEvent);
  const citations = events.flatMap((event) => event[StreamType.META_DATA] || []);

  expect(citations).toEqual(expect.arrayContaining([
    expect.objectContaining({ source_kind: 'document', view_id: child, block_id: expect.any(String) }),
    expect.objectContaining({ source_kind: 'database_row', database_row_id: f.openRow, database_id: f.externalDatabase, view_id: f.externalTab }),
  ]));
  recordsUrl.searchParams.set('marker', marker);
  const recorded = await request.get(recordsUrl.href);

  expect(recorded.status()).toBe(200);
  const { requests } = await recorded.json() as { requests: { messages: ProviderMessage[] }[] };

  expect(requests).toHaveLength(1);
  const user = requests[0].messages.filter((message) => message.role === 'user').pop();
  const content = user?.content;
  const text = Array.isArray(content) ? content.map((part) => part.text || '').join('') : content;
  const prompt = JSON.parse(text || '{}') as { question: string; evidence: { sources: ProviderSource[] } };

  expect(prompt.question).toBe(question);
  const sources = prompt.evidence.sources;

  expect(sources).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'document', view_id: child, text: expect.stringContaining(docFact) }),
    expect.objectContaining({ kind: 'database_row', view_id: f.externalTab, object_id: f.openRow, text: expect.stringContaining(visibleRow) }),
  ]));
  expect(JSON.stringify(requests)).not.toContain(previousFact);
  expect(JSON.stringify(requests)).not.toContain(hiddenRow);
  expect(JSON.stringify(requests)).not.toContain(meetingDecision);
  const finalText = events.map((event) => event[StreamType.TEXT] || '').join('');

  expect(finalText).toContain(marker);
  expect(finalText).toContain(visibleRow);
  const result = page.getByTestId('ai-chat-container').locator('section[aria-live="polite"]');

  await expect(result).toContainText(finalText);
  for (const source of citations.filter((entry) => entry.view_id === child || entry.database_row_id === f.openRow)) {
    await expect(result.getByRole('button', { name: new RegExp(source.citation_id) })).toBeVisible();
  }

  const history = await apiGet<{ messages: unknown[] }>(request, owner.token, path + '/message');

  expect(history.messages).toEqual([]);
  const proof = testInfo.outputPath('starter-model-evidence.json');

  await writeFile(proof, JSON.stringify({
    question, workspace: id, parent, chat, childDocument: child, databaseView: f.externalTab, visibleRow: f.openRow,
    input: sources.map(({ alias, kind, object_id, view_id, text }) => ({ alias, kind, object_id, view_id, text })),
    citations, answer: finalText, sharedMessageCount: history.messages.length,
  }, null, 2));
  await testInfo.attach('starter-model-evidence', { path: proof, contentType: 'application/json' });
});

test('stale starter questions cannot reach the model after a child grant is revoked or the chat moves', async ({ request }) => {
  test.setTimeout(120_000);
  const recorder = process.env.APPFLOWY_E2E_MODEL_RECORDER_URL;

  test.skip(!recorder, 'Set APPFLOWY_E2E_MODEL_RECORDER_URL to verify model non-invocation.');
  const recordsUrl = new URL('/requests', recorder);

  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(recordsUrl.hostname);
  const owner = await actor(request);
  const guest = await actor(request);
  const { id, space } = await workspace(request, owner.token);
  const suffix = randomUUID().slice(0, 8);
  const parentMarker = `Cedar-${suffix}`;
  const childMarker = `Violet-${suffix}`;
  const parent = await createView(request, owner.token, id, space, ViewLayout.Document, 'Dispatch', `Decision: use ${parentMarker} dock.`);
  const child = await createView(request, owner.token, id, parent, ViewLayout.Document, 'Radio', `Task: calibrate ${childMarker} antenna.`);
  const chat = await createView(request, owner.token, id, parent, ViewLayout.AIChat, 'Dispatch chat');
  const other = await createView(request, owner.token, id, space, ViewLayout.Document, 'Other dispatch', 'Inspect tomorrow’s ferry.');

  await shareFixturePage(request, owner.token, id, parent, guest.email);
  const original = await questions(request, guest.token, id, chat, parent);
  const forMarker = (marker: string) => {
    const question = original.find((q) => q.includes(marker));

    expect(question, `Expected a starter quoting ${marker}`).toBeTruthy();
    return question!;
  };

  const childStarter = forMarker(childMarker);
  const parentStarter = forMarker(parentMarker);
  const assertRejected = async (token: string, query: string) => {
    const response = await request.post(`${TestConfig.apiUrl}/api/chat/${id}/${chat}/answer/stream`, {
      headers: apiHeaders(token),
      data: { private_evidence: { query, page_context_id: parent, context_chat_id: chat }, verify_starter_question: true },
    });
    const raw = await response.text();
    const events = raw.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));

    expect(events.some((event) => event.code !== undefined && event.code !== 0)).toBe(true);
    expect(events.some((event) => event[StreamType.TEXT] || event[StreamType.META_DATA])).toBe(false);
    expect(raw).not.toContain(parentMarker);
    expect(raw).not.toContain(childMarker);
    for (const marker of [parentMarker, childMarker]) {
      recordsUrl.searchParams.set('marker', marker);
      const recorded = await request.get(recordsUrl.href);

      expect(recorded.status()).toBe(200);
      expect((await recorded.json()).requests, `Model received ${marker} from a stale starter`).toEqual([]);
    }
  };

  await test.step('revoked child with a still-readable parent and chat', async () => {
    await apiPost(request, owner.token, `/api/sharing/workspace/${id}/view/${child}/revoke-access`, { emails: [guest.email] });
    const current = await questions(request, guest.token, id, chat, parent);

    expect(current).toContain(parentStarter);
    expect(current).not.toContain(childStarter);
    await assertRejected(guest.token, childStarter);
  });

  await test.step('old parent after the workspace owner moves the chat', async () => {
    await apiPost(request, owner.token, `/api/workspace/${id}/page-view/${chat}/move`, { new_parent_view_id: other });
    expect((await questions(request, owner.token, id, chat, other)).join(' ')).toContain('tomorrow');
    await assertRejected(owner.token, parentStarter);
  });
});
