import { type APIRequestContext, expect } from '@playwright/test';
import * as Y from 'yjs';

import { ViewLayout } from '../../src/application/types';

import { apiHeaders } from './dashboard-shared-helpers';
import { TestConfig } from './test-config';

interface FolderNode {
  view_id: string;
  layout: ViewLayout;
  extra?: { is_database_container?: boolean; database_id?: string };
  children: FolderNode[];
}

function linkedTabs(state: number[]) {
  const doc = new Y.Doc();

  try {
    Y.applyUpdate(doc, Uint8Array.from(state));
    const body = doc.getMap('data').get('document') as Y.Map<unknown>;
    const blocks = body.get('blocks') as Y.Map<Y.Map<string>>;
    const children = (body.get('meta') as Y.Map<unknown>).get('children_map') as Y.Map<Y.Array<string>>;
    const queue = [body.get('page_id') as string];
    const tabs: { viewId: string; databaseId: string }[] = [];

    for (const id of queue) {
      const block = blocks.get(id)!;

      queue.push(...(children.get(block.get('children')!)?.toArray() || []));
      if (block.get('ty') === 'grid') {
        const data = JSON.parse(block.get('data')!) as { database_id: string; view_ids: string[] };

        for (const viewId of data.view_ids) tabs.push({ viewId, databaseId: data.database_id });
      }
    }

    return tabs;
  } finally {
    doc.destroy();
  }
}

/** Paired owner reads of the same five IDs. The old client must open each direct document to discover embeds. */
export async function benchmarkRootManifest(
  request: APIRequestContext, owner: string, workspace: string, root: string, expectedIds: string[],
) {
  const base = `/api/workspace/${workspace}`;
  const shape = expectedIds.slice().sort();
  const samples: { method: 'client_folder_and_documents' | 'wiki_page_context'; requests: number; response_bytes: number; ms: number }[] = [];
  const measure = async (method: typeof samples[number]['method'], warmup: boolean) => {
    let requests = 0;
    let responseBytes = 0;
    const get = async <T>(url: string): Promise<T> => {
      requests++;
      const response = await request.get(TestConfig.apiUrl + url, { headers: apiHeaders(owner), maxRetries: 0 });
      const body = await response.body();

      responseBytes += body.byteLength;
      expect(response.status()).toBe(200);
      const envelope = JSON.parse(body.toString('utf-8'));

      expect(envelope.code).toBe(0);
      return envelope.data;
    };

    const start = performance.now();
    let ids: string[];

    if (method === 'wiki_page_context') {
      const manifest = await get<{ sources: { view_id: string }[] }>(base + '/wiki/page-context/' + root);

      ids = manifest.sources.map((s) => s.view_id);
    } else {
      const folder = await get<FolderNode>(base + `/folder?depth=2&root_view_id=${root}`);
      const direct = [folder, ...folder.children];
      const documents = direct.filter((v) => v.layout === ViewLayout.Document);
      const descendants = folder.children.flatMap((v) => v.children);
      const tabs = direct.filter((v) => v.extra?.is_database_container).flatMap((v) => v.children);
      const embeds = await Promise.all(documents.map(async ({ view_id }) => {
        const doc = await get<{ doc_state: number[] }>(`/api/workspace/v1/${workspace}/collab/${view_id}?collab_type=0`);

        return linkedTabs(doc.doc_state);
      }));
      const known = new Map(descendants.map((v) => [v.view_id, v]));
      const mounted = embeds.flat().filter(({ viewId, databaseId }) => known.get(viewId)?.extra?.database_id === databaseId);

      ids = [...new Set([...documents.map((d) => d.view_id), ...tabs.map((t) => t.view_id), ...mounted.map((m) => m.viewId)])];
    }

    const ms = Number((performance.now() - start).toFixed(1));

    expect(ids.sort()).toEqual(shape);
    expect(requests).toBe(method === 'wiki_page_context' ? 1 : 4);
    if (!warmup) samples.push({ method, requests, response_bytes: responseBytes, ms });
  };

  // Alternate order so runtime warmup and other local load influence both methods.
  for (let i = 0; i < 21; i++) {
    const methods = ['client_folder_and_documents', 'wiki_page_context'] as const;

    for (const method of (i % 2 ? [...methods].reverse() : methods)) await measure(method, i === 0);
  }

  return samples;
}
