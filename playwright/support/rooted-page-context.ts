import { type APIRequestContext, type APIResponse, expect } from '@playwright/test';
import * as Y from 'yjs';

import { AccessLevel } from '../../src/application/types';

import { apiGet, apiHeaders, apiPost } from './dashboard-shared-helpers';
import { checklistItem, meetingDecision, type seedPageContextSources } from './page-context-fixture';
import { TestConfig } from './test-config';

type Fixture = Awaited<ReturnType<typeof seedPageContextSources>>;
type ExpectedSources = Record<'workspace' | 'root' | 'meeting' | 'checklist' | 'milestones' | 'milestoneTab' |
  'milestoneDatabase' | 'mountedTab' | 'externalDatabase', string>;
interface Path {
  kind: 'root' | 'direct_child' | 'embedded_tab';
  view_id?: string;
  parent_view_id?: string;
  child_view_id?: string;
  host_view_id?: string;
  block_id?: string;
  mounted_view_id?: string;
}
interface ContextSource {
  kind: 'document' | 'database_view';
  view_id: string;
  database_id?: string;
  paths: Path[];
}
interface Manifest {
  root_view_id: string;
  workspace_id: string;
  complete: boolean;
  sources: ContextSource[];
}
interface Evidence {
  complete: boolean;
  sources: { kind: string; view_id: string; object_id: string; block_id?: string; text: string }[];
  row_query?: { view_id: string; database_id: string; exact_total: number };
  dependency_revisions: { kind: string; id: string; revision: string }[];
}

export async function shareFixturePage(
  request: APIRequestContext, owner: string, workspace: string, view: string, email: string, accessLevel = AccessLevel.ReadOnly
) {
  const response = await request.put(`${TestConfig.apiUrl}/api/sharing/workspace/${workspace}/view`, {
    headers: apiHeaders(owner),
    data: { view_id: view, emails: [email], access_level: accessLevel, auto_confirm: true },
  });

  await expect(response).toBeOK();
  expect((await response.json()).code).toBe(0);
}

export async function expectMixedRootAndSourcesRejected(request: APIRequestContext, token: string, fixture: Fixture) {
  const search = process.env.APPFLOWY_PAGE_CONTEXT_SEARCH_URL || 'http://127.0.0.1:4002';
  const response = await request.post(new URL(`/api/search/${fixture.workspace}/evidence`, search).href, {
    headers: apiHeaders(token),
    data: { page_context_id: fixture.root, source_ids: [fixture.externalTab], query: 'Read the source rows' },
  });
  const body = await response.json();

  expect(response.status()).toBe(400);
  expect(body.code).toBe(1008); // InvalidRequest
  expect(body.data ?? null).toBeNull();
}

/** Resolve both requests immediately: retries would hide stale context after an acknowledged mutation. */
export async function readRootedContext(request: APIRequestContext, token: string, workspace: string, root: string) {
  const headers = apiHeaders(token);
  const search = process.env.APPFLOWY_PAGE_CONTEXT_SEARCH_URL || 'http://127.0.0.1:4002';
  const start = performance.now();
  const timed = (response: APIResponse) => ({ response, ms: Number((performance.now() - start).toFixed(1)) });
  const [manifestRead, evidenceRead] = await Promise.all([
    request.get(`${TestConfig.apiUrl}/api/workspace/${workspace}/wiki/page-context/${root}`, {
      headers, maxRedirects: 0, maxRetries: 0,
    }).then(timed),
    request.post(new URL(`/api/search/${workspace}/evidence`, search).href, {
      headers, maxRedirects: 0, maxRetries: 0,
      data: { page_context_id: root, query: 'What did we decide and how many rows are in the "Open issues" tab?' },
    }).then(timed),
  ]);
  const manifest = manifestRead.response;
  const evidence = evidenceRead.response;

  const manifestBody = await manifest.json().catch(() => ({}));
  const evidenceBody = await evidence.json().catch(() => ({}));

  expect(manifest.status(), `workspace page-context HTTP status (${manifestBody.message || manifest.statusText()})`).toBe(200);
  expect(evidence.status(), `root-only Search evidence HTTP status (${evidenceBody.message || evidence.statusText()})`).toBe(200);

  expect(manifestBody.code, manifestBody.message || 'workspace page-context read').toBe(0);
  expect(evidenceBody.code, evidenceBody.message || 'root-only Search evidence').toBe(0);
  return { manifest: manifestBody.data as Manifest, evidence: evidenceBody.data as Evidence, timings: { manifest_ms: manifestRead.ms, evidence_ms: evidenceRead.ms } };
}

/** Verify the native tab, its authorized host path, and the exact row bodies supplied to an agent. */
export function expectRootedContext(
  result: Awaited<ReturnType<typeof readRootedContext>>,
  fixture: ExpectedSources,
  expected: {
    checklist: boolean; meeting: boolean; embedCount: number;
    decision: string; decisionBlockId?: string;
    visibleRow: { id: string; title: string } | null;
  },
) {
  const { manifest, evidence } = result;

  expect(manifest).toMatchObject({ root_view_id: fixture.root, workspace_id: fixture.workspace, complete: true });
  const ids: string[] = [
    fixture.root, fixture.milestoneTab, ...(expected.meeting ? [fixture.meeting] : []),
    ...(expected.checklist ? [fixture.checklist] : []), ...(expected.embedCount ? [fixture.mountedTab] : []),
  ];

  expect(manifest.sources.map(({ view_id }) => view_id).sort()).toEqual(ids.sort());
  const byId = new Map(manifest.sources.map((s) => [s.view_id, s]));
  const directChild = (child: string) => ({ kind: 'direct_child', parent_view_id: fixture.root, child_view_id: child });

  expect(manifest.sources[0]).toMatchObject({ kind: 'document', view_id: fixture.root, paths: [{ kind: 'root', view_id: fixture.root }] });
  expect(byId.get(fixture.milestoneTab)).toMatchObject({
    kind: 'database_view', database_id: fixture.milestoneDatabase, paths: [directChild(fixture.milestones)],
  });
  const texts = evidence.sources.filter((s) => s.kind === 'document');
  const checklist = texts.filter((s) => s.view_id === fixture.checklist);
  const meeting = texts.filter((s) => s.view_id === fixture.meeting);

  if (expected.checklist) {
    expect(byId.get(fixture.checklist)).toMatchObject({ kind: 'document', paths: [directChild(fixture.checklist)] });
    expect(checklist.some((s) => s.text.includes(checklistItem))).toBe(true);
  } else {
    expect(checklist).toHaveLength(0);
  }

  if (expected.meeting) {
    expect(byId.get(fixture.meeting)).toMatchObject({ kind: 'document', paths: [directChild(fixture.meeting)] });
    expect(meeting).toContainEqual(expect.objectContaining({
      block_id: expected.decisionBlockId || expect.any(String), text: expected.decision,
    }));
    if (expected.decision !== meetingDecision) expect(meeting.map((source) => source.text)).not.toContain(meetingDecision);
  } else {
    expect(meeting).toHaveLength(0);
  }

  const rows = evidence.sources.filter((s) => s.kind === 'database_row');

  if (expected.embedCount) {
    expect(evidence.complete).toBe(true);
    const mounted = byId.get(fixture.mountedTab)!;

    expect(mounted).toMatchObject({ kind: 'database_view', database_id: fixture.externalDatabase });
    expect(mounted.paths).toHaveLength(expected.embedCount);
    for (const path of mounted.paths) {
      expect(path).toMatchObject({
        kind: 'embedded_tab', host_view_id: fixture.meeting, mounted_view_id: fixture.mountedTab, block_id: expect.any(String),
      });
    }

    expect(new Set(mounted.paths.map((path) => path.block_id)).size).toBe(expected.embedCount);
    const match = expected.visibleRow;

    expect(evidence.row_query).toMatchObject({
      view_id: fixture.mountedTab, database_id: fixture.externalDatabase, exact_total: match ? 1 : 0,
    });
    expect(rows.map((s) => s.object_id)).toEqual(match ? [match.id] : []);
    if (match) {
      expect(rows[0].view_id).toBe(fixture.mountedTab);
      expect(Object.values(JSON.parse(rows[0].text))).toContain(match.title);
    }
  } else {
    // The other readable tab in D is unrelated to the specifically named "Open issues" tab.
    expect(evidence.complete).toBe(false);
    expect(evidence.row_query).toBeUndefined();
    expect(rows).toHaveLength(0);
  }

  expect(evidence.sources.every((s) => ids.includes(s.view_id))).toBe(true);
  const dependencies = evidence.dependency_revisions.filter((entry) => entry.kind === 'workspace_page_context');

  expect(dependencies).toEqual([{ kind: 'workspace_page_context', id: fixture.root, revision: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
  return dependencies[0].revision;
}

export async function removeFixtureEmbed(
  request: APIRequestContext, owner: string, fixture: Fixture, blockId: string,
) {
  const route = `/api/workspace/v1/${fixture.workspace}/collab/${fixture.meeting}`;
  const { doc_state: bytes } = await apiGet<{ doc_state: number[] }>(request, owner, route + '?collab_type=0');
  const doc = new Y.Doc();

  try {
    Y.applyUpdate(doc, Uint8Array.from(bytes));
    const body = doc.getMap('data').get('document') as Y.Map<unknown>;
    const blocks = body.get('blocks') as Y.Map<Y.Map<string>>;
    const block = blocks.get(blockId)!;

    expect(block.get('ty')).toBe('grid');
    expect(JSON.parse(block.get('data')!)).toMatchObject({ view_ids: [fixture.mountedTab] });
    const parent = blocks.get(block.get('parent')!)!;
    const children = (body.get('meta') as Y.Map<unknown>).get('children_map') as Y.Map<Y.Array<string>>;
    const siblings = children.get(parent.get('children')!)!;
    const index = siblings.toArray().indexOf(blockId);

    expect(index).toBeGreaterThanOrEqual(0);
    const vector = Y.encodeStateVector(doc);

    doc.transact(() => {
      siblings.delete(index, 1);
      blocks.delete(blockId);
    });
    await apiPost(request, owner, route + '/web-update', {
      collab_type: 0, doc_state: Array.from(Y.encodeStateAsUpdate(doc, vector)),
    });
  } finally {
    doc.destroy();
  }
}
