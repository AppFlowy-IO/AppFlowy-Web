import { expect } from '@playwright/test';

import { apiPost } from '../../support/dashboard-shared-helpers';
import { createMeetingGrid, test } from '../../support/meeting-cloud';
import { addFixtureTitledRow } from '../../support/page-context-fixture';

test.skip(process.env.RUN_MEETING_CLOUD !== '1', 'Requires local Cloud, GoTrue and Search');

test('Meeting Notes finds a body-only match in a linked database', async ({ page, meetingCloud }) => {
  test.setTimeout(240_000);
  const { request, token, workspaceId } = meetingCloud;
  const search = `/api/search/${workspaceId}/meetings`;
  const aggregate = `/api/workspace/${workspaceId}/aggregate-databases/meeting_notes`;
  const { database_id } = await apiPost<{ database_id: string }>(
    request, token, `/api/workspace/${workspaceId}/v2/meeting-database/private`,
    { name: 'My meetings', template_name: 'AI Meeting Notes' }
  );
  const other = await createMeetingGrid(meetingCloud, 'Unlinked');
  const query = 'Silverwillow';
  const title = 'Launch review';

  await addFixtureTitledRow(request, token, workspaceId, other.database, query);
  const row_id = await addFixtureTitledRow(request, token, workspaceId, database_id, title, `Discuss ${query}`);

  await addFixtureTitledRow(request, token, workspaceId, database_id, 'Planning');
  await meetingCloud.openApp(page);
  const linked = page.waitForResponse((r) => new URL(r.url()).pathname === aggregate && r.request().method() === 'PUT');

  await page.getByRole('button', { name: 'Meetings', exact: true }).press('Enter');
  expect((await (await linked).json()).code).toBe(0);
  const grid = page.getByTestId('meetings-recent-notes');

  await expect(grid.getByText(title, { exact: true })).toBeVisible();
  await expect(grid.getByText('Planning', { exact: true })).toBeVisible();
  // Indexing is asynchronous. Wait for publication separately so the toolbar
  // must return the right result on the first keystroke sequence.
  const expected = { items: [{ database_id, row_id }], next_offset: null };

  await expect.poll(() => apiPost(request, token, search, { query }), {
    timeout: 180_000, intervals: [500, 1000, 2000, 4000],
  }).toEqual(expected);
  const matched = page.waitForResponse((r) => new URL(r.url()).pathname === search && r.request().method() === 'POST');

  await grid.getByTestId('database-actions-search').click();
  await grid.getByTestId('database-actions-search-input').fill(query);
  const response = await matched;

  expect(response.headers()['cache-control']).toContain('no-store');
  expect((await response.json()).data).toEqual(expected);
  await expect(grid.getByText(title, { exact: true })).toBeVisible();
  await expect(grid.getByText('Planning', { exact: true })).toHaveCount(0);
  await grid.getByTestId('database-actions-search-clear').click();
  await expect(grid.getByText('Planning', { exact: true })).toBeVisible();
});
