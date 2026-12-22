import { type APIRequestContext, expect } from '@playwright/test';
import * as Y from 'yjs';

import { apiGet } from './dashboard-shared-helpers';
import { TestConfig } from './test-config';

export interface PageContextManifest {
  workspace_id: string;
  workspace_name: string;
  space_id: string;
  members: { role: 'owner' | 'reader'; email: string; user_id: string }[];
  root: { view_id: string; child_ids: string[] };
  meeting: { view_id: string; block_id: string; revision: string; decision: string };
  checklist: { view_id: string; block_id: string; text: string; checked: boolean; restored: boolean };
  milestones: { view_id: string; tab_id: string; database_id: string; row_id: string; title: string };
  issues: { view_id: string; tab_id: string; database_id: string; linked_tab_id: string; linked_parent_id: string;
    filter: string; visible_row_id: string; rows: { id: string; title: string; status: string }[] };
}

export function requireLocalPageContextServices() {
  const searchUrl = process.env.APPFLOWY_PAGE_CONTEXT_SEARCH_URL || 'http://127.0.0.1:4002';

  for (const endpoint of [TestConfig.apiUrl, TestConfig.gotrueUrl, searchUrl]) {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(endpoint).hostname)) {
      throw new Error('The synthetic Page A account fixture requires a localhost test installation');
    }
  }
}

export async function signInPageContextActor(request: APIRequestContext, email: string, password: string) {
  const login = await request.post(`${TestConfig.gotrueUrl}/token?grant_type=password`, { data: { email, password } });

  expect(login.ok()).toBe(true);
  const { access_token: token, user } = await login.json();

  expect(user.email).toBe(email);
  return { email, id: user.id as string, token: token as string };
}

export async function readDocumentTextBlock(
  request: APIRequestContext, token: string, workspace: string, viewId: string, type: string, content: string,
) {
  const route = `/api/workspace/v1/${workspace}/collab/${viewId}`;
  const { doc_state: bytes } = await apiGet<{ doc_state: number[] }>(request, token, route + '?collab_type=0');
  const doc = new Y.Doc();

  Y.applyUpdate(doc, Uint8Array.from(bytes));
  const body = doc.getMap('data').get('document') as Y.Map<unknown>;
  const blocks = body.get('blocks') as Y.Map<Y.Map<string>>;
  const texts = (body.get('meta') as Y.Map<unknown>).get('text_map') as Y.Map<Y.Text>;
  const matches = Array.from(blocks.entries()).filter(([, block]) => {
    const textId = block.get('external_id');

    return block.get('ty') === type && textId && texts.get(textId)?.toString() === content;
  });

  expect(matches).toHaveLength(1);
  const [blockId, block] = matches[0];
  const text = texts.get(block.get('external_id'))!;

  return { route, doc, blockId, block, text };
}
