import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import * as Y from 'yjs';

import { DatabaseViewLayout, ViewLayout, type DatabaseNodeData } from '../../../../src/application/types';
import { signInAndWaitForApp } from '../../../support/auth-flow-helpers';
import { createFixtureView } from '../../../support/dashboard-fixture-api';
import { apiGet, apiPost, browserAccessToken } from '../../../support/dashboard-shared-helpers';
import { BlockSelectors, DatabaseViewSelectors } from '../../../support/selectors';
import { generateRandomEmail } from '../../../support/test-config';

test('a reopened single-ID Grid retains its nested tabs when a new tab is added', async ({ page, request }) => {
  await signInAndWaitForApp(page, request, generateRandomEmail());
  const token = await browserAccessToken(page);
  const workspaceId = new URL(page.url()).pathname.split('/')[2];
  const prefix = `/api/workspace/${workspaceId}`;
  const folder = await apiGet<{ children: { view_id: string }[] }>(request, token, `${prefix}/folder?depth=1`);
  const spaceId = folder.children[0].view_id;
  const document = await apiPost<{ view_id: string }>(request, token, `${prefix}/page-view`, {
    parent_view_id: spaceId,
    layout: ViewLayout.Document,
    name: 'Historical linked tabs',
  });
  const source = await apiPost<{ database_id: string }>(request, token, `${prefix}/page-view`, {
    parent_view_id: spaceId,
    layout: ViewLayout.Grid,
    name: 'Source database',
  });

  async function createLinkedGrid(parentId: string, name: string) {
    const result = await createFixtureView(request, token, workspaceId, {
      schema_version: 'v1',
      request_id: randomUUID(),
      database_restore_id: '00000000-0000-0000-0000-000000000000',
      view: {
        database_id: source.database_id,
        view_id: randomUUID(),
        parent_view_id: parentId,
        name,
        layout: DatabaseViewLayout.Grid,
        embedded: true,
        source_view_id: null,
        responses_view_id: null,
        timezone_id: null,
      },
    });

    return result.view_id;
  }

  const primary = await createLinkedGrid(document.view_id, 'First Grid');
  const nested = await createLinkedGrid(primary, 'Second Grid');
  const legacy = { parent_id: document.view_id, view_id: primary };

  const explicit = { ...legacy, view_ids: [primary] };
  // Both blocks reference the same view. The explicit list limits the second block to a single tab.
  await apiPost(request, token, `${prefix}/page-view/${document.view_id}/append-block`, {
    blocks: [
      { type: 'grid', data: legacy },
      { type: 'grid', data: explicit },
    ],
  });

  async function parentOf(viewId: string) {
    const view = await apiGet<{ parent_view_id: string }>(request, token, `${prefix}/view/${viewId}?depth=1`);

    return view.parent_view_id;
  }

  async function savedTabs() {
    const snapshot = await apiGet<{ data: { encoded_collab: number[] } }>(request, token, `${prefix}/page-view/${document.view_id}`);
    const doc = new Y.Doc();

    try {
      Y.applyUpdate(doc, Uint8Array.from(snapshot.data.encoded_collab));
      const body = doc.getMap('data').get('document') as Y.Map<unknown>;
      const blocks = body.get('blocks') as Y.Map<Y.Map<unknown>>;

      return [...blocks.values()]
        .filter((block) => block.get('ty') === 'grid')
        .map((block) => JSON.parse(block.get('data') as string) as DatabaseNodeData);
    } finally {
      doc.destroy();
    }
  }

  expect(await parentOf(nested)).toBe(primary);
  await page.goto(`/app/${workspaceId}/${document.view_id}`);
  const grids = page.locator(`#editor-${document.view_id}`).locator(BlockSelectors.blockSelector('grid'));
  const tabs = (index: number) => grids.nth(index).locator('[data-testid^="view-tab-"]');

  await expect(tabs(0).first()).toContainText('First Grid');
  await page.reload();
  await expect(tabs(0)).toHaveText(['First Grid', 'Second Grid']);
  await expect(tabs(1)).toHaveText(['First Grid']);
  expect(await savedTabs()).toEqual(expect.arrayContaining([legacy, explicit]));

  await grids.first().getByTestId(`view-tab-${nested}`).click();
  await expect(tabs(0).nth(1)).toHaveAttribute('data-state', 'active');
  await grids.first().getByTestId('add-view-button').click();
  await DatabaseViewSelectors.viewTypeOption(page, 'Grid').click();
  await expect(tabs(0)).toHaveText(['First Grid', 'Second Grid', 'Grid']);
  const newTab = tabs(0).last();

  await expect(newTab).toHaveAttribute('data-state', 'active');
  const addedId = (await newTab.getAttribute('data-testid'))!.slice('view-tab-'.length);

  await expect.poll(savedTabs).toEqual(expect.arrayContaining([
    { ...legacy, view_ids: [primary, nested, addedId] },
    explicit,
  ]));
  expect(await parentOf(addedId)).toBe(document.view_id);
  expect(await parentOf(nested)).toBe(primary);
  await page.reload();
  await expect(tabs(0)).toHaveText(['First Grid', 'Second Grid', 'Grid']);
  await expect(tabs(1)).toHaveText(['First Grid']);
});
