import { randomUUID } from 'node:crypto';

import { expect, type APIRequestContext } from '@playwright/test';

import { ViewLayout } from '../../src/application/types';
import { StreamType } from '../../src/components/chat/types/request';

import { createConfirmedPasswordUser, DEFAULT_LOCAL_FIXTURE_PASSWORD } from './auth-utils';
import { apiPost } from './dashboard-shared-helpers';
import { requireLocalPageContextServices, signInPageContextActor } from './page-context-manifest';
import { TestConfig } from './test-config';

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

interface AnswerEvent {
  [StreamType.TEXT]?: string;
  [StreamType.META_DATA]?: { citation_id: string; source_kind: string; view_id: string; block_id?: string; database_id?: string; database_row_id?: string }[];
}

interface ProviderSource {
  alias: string;
  kind: string;
  object_id: string;
  block_id?: string;
  database_id?: string;
  field_ids?: string[];
  view_id: string;
  text: string;
}

export async function getRecordedRequests(request: APIRequestContext, recordsUrl: URL, marker: string) {
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(recordsUrl.hostname);
  const recorded = await request.get(recordsUrl.href, { params: { marker } });

  expect(recorded.status()).toBe(200);
  const { requests } = await recorded.json() as { requests: { messages: ProviderMessage[] }[] };

  return requests;
}

export function readRecordedPrompt(requests: { messages: ProviderMessage[] }[]) {
  expect(requests).toHaveLength(1);
  const content = requests[0].messages.filter((message) => message.role === 'user').pop()?.content;
  const text = Array.isArray(content) ? content.map((part) => part.text || '').join('') : content;

  return JSON.parse(text || '{}') as { question: string; evidence: { sources: ProviderSource[]; row_query?: unknown } };
}

export function readStarterAnswer(body: string) {
  const events = body.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as AnswerEvent);

  return {
    citations: events.flatMap((event) => event[StreamType.META_DATA] || []),
    finalText: events.map((event) => event[StreamType.TEXT] || '').join(''),
  };
}
