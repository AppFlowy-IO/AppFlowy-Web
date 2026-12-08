import { createHash } from 'node:crypto';

import { expect, test } from '@playwright/test';
import { parse } from 'uuid';

import { ViewLayout } from '../../../src/application/types';
import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { apiGet, apiHeaders, apiPost, browserAccessToken } from '../../support/dashboard-shared-helpers';
import { openRowDetailByRowId } from '../../support/row-detail-helpers';
import { DatabaseGridSelectors, RowDetailSelectors } from '../../support/selectors';
import { generateRandomEmail, TestConfig } from '../../support/test-config';

// The REST endpoint keeps all 128 hash bits. Exercise a non-RFC variant on every run.
function preHashForApiRow(workspaceId: string, databaseId: string) {
  const prefix = createHash('sha256').update(parse(workspaceId)).update(parse(databaseId));
  let preHash = 'cb2b4642-60e3-468a-9b02-65fa490db02b';

  while ((prefix.copy().update(preHash).digest()[8] & 0xc0) === 0x80) preHash += '-row';
  return preHash;
}

test('REST-created grid row displays its cells and authored Markdown after reopening', async ({ page, request }) => {
  await signInAndWaitForApp(page, request, process.env.APPFLOWY_TEST_EMAIL || generateRandomEmail());
  const home = page.url();
  const workspaceId = new URL(home).pathname.split('/')[2];
  const token = await browserAccessToken(page);
  const workspace = `/api/workspace/${workspaceId}`;
  const folder = await apiGet<{ children: { view_id: string; name: string }[] }>(
    request,
    token,
    `${workspace}/folder?depth=1`
  );
  const space = folder.children.find((view) => view.name === 'General');

  if (!space) throw new Error('The new workspace is missing its General space');
  const grid = await apiPost<{ view_id: string; database_id: string }>(request, token, `${workspace}/page-view`, {
    parent_view_id: space.view_id,
    layout: ViewLayout.Grid,
    name: `REST row documents ${Date.now()}`,
  });
  const preHash = preHashForApiRow(workspaceId, grid.database_id);

  async function upsert(title: string, body: string) {
    const response = await request.put(`${TestConfig.apiUrl}${workspace}/database/${grid.database_id}/row`, {
      headers: apiHeaders(token),
      data: { pre_hash: preHash, cells: { Name: title }, document: `# Sample Document\n${body}` },
    });
    const result = await response.json();

    expect(response.ok()).toBe(true);
    expect(result.code, result.message).toBe(0);
    return result.data as string;
  }
  const rowId = await upsert('Sample Row', 'This is the markdown body of the row.');

  expect(rowId[19]).not.toMatch(/[89ab]/i);
  async function expectStoredRow(title: string, body: string) {
    await expect
      .poll(async () => {
        const details = await apiGet<{ cells: Record<string, string>; doc: string }[]>(
          request,
          token,
          `${workspace}/database/${grid.database_id}/row/detail?ids=${rowId}&with_doc=true`
        );

        return { title: details[0]?.cells.Name, body: details[0]?.doc };
      })
      .toEqual({ title, body: expect.stringContaining(body) });
  }

  async function openGridAndReadRow(title: string, body: string) {
    await page.goto(`/app/${workspaceId}/${grid.view_id}`);
    await expect(
      DatabaseGridSelectors.rowById(page, rowId),
      'The REST-created row should display its title'
    ).toContainText(title, { timeout: 30000 });
    await openRowDetailByRowId(page, rowId);
    await expect(RowDetailSelectors.documentArea(page), 'The row should display its authored Markdown').toContainText(
      body,
      { timeout: 20000 }
    );
  }

  await expectStoredRow('Sample Row', 'This is the markdown body of the row.');
  await openGridAndReadRow('Sample Row', 'This is the markdown body of the row.');
  await page.goto(home);
  expect(await upsert('Updated Row', 'The updated Markdown is here.')).toBe(rowId);
  await expectStoredRow('Updated Row', 'The updated Markdown is here.');
  await openGridAndReadRow('Updated Row', 'The updated Markdown is here.');
});
