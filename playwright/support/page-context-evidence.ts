import { execFileSync } from 'node:child_process';

import { type APIRequestContext, expect } from '@playwright/test';

import { apiGet, apiHeaders } from './dashboard-shared-helpers';
import { requireLocalPageContextServices } from './page-context-manifest';

interface Source {
  kind: string;
  view_id: string;
  object_id: string;
  database_id?: string;
  block_id?: string;
  revision?: string;
  text: string;
}

/** Seed a stored selection for a direct child of the disposable fixture's space. */
export function seedWikiPage(workspace: string, space: string, page: string) {
  requireLocalPageContextServices();
  const container = process.env.APPFLOWY_TEST_POSTGRES_CONTAINER;

  if (!container) throw new Error('Set APPFLOWY_TEST_POSTGRES_CONTAINER to the local fixture database');
  const inserted = execFileSync('docker', [
    'exec', '-i', container, 'sh', '-c',
    'exec psql -XqAt -U "${POSTGRES_USER:-postgres}" -d "${1:-${POSTGRES_DB:-postgres}}" -v ON_ERROR_STOP=1 -v ws="$2" -v space="$3" -v page="$4"',
    'psql', process.env.APPFLOWY_TEST_POSTGRES_DATABASE ?? '', workspace, space, page,
  ], {
    encoding: 'utf8', timeout: 15_000,
    input: `WITH anchor AS (
      INSERT INTO af_wiki_selection (workspace_id, anchor_id, space_id, generation)
      SELECT workspace_id, view_id, parent_view_id, gen_random_uuid() FROM af_folder_view
      WHERE workspace_id=:'ws' AND view_id=:'page' AND parent_view_id=:'space' AND layout=0 AND NOT is_space
      RETURNING workspace_id, anchor_id, generation
    )
    INSERT INTO af_wiki_selection_page (workspace_id, anchor_id, generation, page_id)
    SELECT workspace_id, anchor_id, generation, anchor_id FROM anchor RETURNING page_id;`,
  });

  expect(inserted.trim()).toBe(page);
}

/** An exact wiki read rechecks current selection and trash before releasing page metadata. */
export async function expectWikiChecklist(
  request: APIRequestContext,
  token: string,
  workspace: string,
  pageId: string,
  visible: boolean
) {
  const wiki = await apiGet<{ pages: { page_id: string; title: string }[] }>(
    request,
    token,
    `/api/workspace/${workspace}/wiki/workspace?page_id=${pageId}`
  );

  expect(wiki.pages.map((p) => ({ id: p.page_id, title: p.title }))).toEqual(
    visible ? [{ id: pageId, title: 'C · Launch checklist' }] : []
  );
}

/** Read the Search evidence for the two selected sources. */
export async function expectPageContextEvidence(
  request: APIRequestContext,
  token: string,
  fixture: { workspace: string; meeting: string; mountedTab: string; externalDatabase: string },
  expected: { decision: string; rows: { id: string; title: string }[]; excludedText?: string[] }
) {
  const search = new URL(process.env.APPFLOWY_PAGE_CONTEXT_SEARCH_URL || 'http://127.0.0.1:4002');

  if (!['localhost', '127.0.0.1', '[::1]'].includes(search.hostname)) {
    throw new Error('The page-context fixture requires a localhost Search URL');
  }

  const response = await request.post(new URL(`/api/search/${fixture.workspace}/evidence`, search).href, {
    headers: apiHeaders(token),
    data: {
      query: 'What did we decide and how many rows are in this view?',
      source_ids: [fixture.meeting, fixture.mountedTab],
    },
    maxRedirects: 0,
  });

  await expect(response).toBeOK();
  const body = await response.json();

  expect(body.code).toBe(0);
  expect(body.data.complete).toBe(true);
  expect(body.data.row_query).toMatchObject({
    view_id: fixture.mountedTab,
    database_id: fixture.externalDatabase,
    exact_total: expected.rows.length,
  });
  const sources: Source[] = body.data.sources;
  const passage = sources.find((source) => source.kind === 'document' && source.text === expected.decision);

  expect(passage).toMatchObject({
    object_id: fixture.meeting,
    view_id: fixture.meeting,
    block_id: expect.any(String),
    revision: expect.any(String),
  });
  const rows = sources.filter((source) => source.kind === 'database_row');

  expect(rows.map((row) => row.object_id).sort()).toEqual(expected.rows.map((row) => row.id).sort());
  for (const row of expected.rows) {
    const match = rows.find((source) => source.object_id === row.id)!;

    expect(match).toMatchObject({ view_id: fixture.mountedTab, database_id: fixture.externalDatabase });
    expect(Object.values(JSON.parse(match.text))).toContain(row.title);
  }

  for (const text of expected.excludedText ?? []) {
    expect(sources.some((source) => source.text.includes(text))).toBe(false);
  }

  return { block_id: passage!.block_id!, revision: passage!.revision! };
}
