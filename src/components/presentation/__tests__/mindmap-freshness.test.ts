import { mindMapNeedsRefresh } from '../mindmap-freshness';
import { serverOptions, sourceToSnapshot } from '../server-adapter';

import type { Artifact, SourceEnvelope } from '../server-contract';
import type { MindMap } from '../types';

const nativePage = { kind: 'page', id: 'roadmap', revision: 'body-v1' };
const row = { kind: 'database_row', id: 'release', revision: 'june' };
const image = { kind: 'blob', id: 'drawing', revision: 'v1' };
function snapshot(dependencies: SourceEnvelope['dependencyRevisions']) {
  return sourceToSnapshot({
    schemaVersion: 1, revision: 'current-evidence', title: 'Roadmap',
    sources: [{ pageId: nativePage.id, title: 'Roadmap', kind: 'document', revision: nativePage.revision, original: {} }],
    blocks: [], databaseViews: [], assets: [], coverage: [], references: {}, dependencyRevisions: dependencies,
  });
}
const saved: Artifact<MindMap> = {
  id: 'map', workspaceId: 'workspace', version: 1, origin: 'ai', generationJobId: 'job',
  sourceRevision: 'old-evidence', mapContentRevisions: [nativePage, row, image],
  options: serverOptions({ allowWebSearch: true, includeProperties: false }),
  content: { nodes: [], warnings: [] }, mapStyle: { structure: 'right-facing', branchLine: 'rounded' },
  resultHash: 'result', createdAt: '', promptBundleVersion: null, compiledPromptChecksum: null, providerModel: null,
};

test('reopening unchanged native content ignores expired research, model settings and extra row properties', () => {
  const current = { ...snapshot([
    image, row, nativePage, { kind: 'database_row', id: 'optional-properties', revision: 'v3' },
    { kind: 'web_research', id: 'research', revision: 'new-results' },
  ]), kind: 'row' as const };
  expect(mindMapNeedsRefresh(saved, current)).toBe(false);
  expect(mindMapNeedsRefresh({ ...saved, origin: 'manual' }, current)).toBe(false);
});

test.each([nativePage, row, image])('changing the captured $kind refreshes the AI map, including a styled version', (changed) => {
  const current = snapshot(saved.mapContentRevisions!.map((item) => item === changed ? { ...item, revision: 'edited' } : item));
  expect(mindMapNeedsRefresh(saved, current)).toBe(true);
  expect(mindMapNeedsRefresh({ ...saved, origin: 'manual' }, current)).toBe(true);
});

test('removing a captured dependency counts as a change once the open page is confirmed', () => {
  expect(mindMapNeedsRefresh(saved, snapshot([nativePage, image]))).toBe(true);
  expect(mindMapNeedsRefresh(saved, snapshot([]))).toBe(false);
  expect(mindMapNeedsRefresh(saved, { ...snapshot([]), serverSource: undefined })).toBe(false);
  expect(mindMapNeedsRefresh({ ...saved, mapContentRevisions: [nativePage, { ...nativePage, id: 'other' }] }, snapshot([nativePage]))).toBe(false);
  expect(mindMapNeedsRefresh({ ...saved, mapContentRevisions: [{ ...nativePage, id: 'other' }] }, snapshot([nativePage]))).toBe(false);
  expect(mindMapNeedsRefresh({ ...saved, origin: 'imported' }, snapshot([nativePage]))).toBe(false);
});

test('newly available attachments and embedded rows refresh a map even when the page body is unchanged', () => {
  const before = { ...saved, mapContentRevisions: [nativePage] };
  expect(mindMapNeedsRefresh(before, snapshot([nativePage, image]))).toBe(true);
  expect(mindMapNeedsRefresh(before, snapshot([nativePage, row]))).toBe(true);
  expect(mindMapNeedsRefresh(before, snapshot([nativePage, { kind: 'vision_model', id: 'adapter', revision: 'v2' }]))).toBe(false);
});

test.each(['mention_person', 'mention_page'])('a %s that an older map did not record is no edit of the page', (kind) => {
  const mention = { kind, id: 'mentioned', revision: 'v1' };
  const before = { ...saved, mapContentRevisions: [nativePage, row] };

  expect(mindMapNeedsRefresh(before, snapshot([nativePage, row, mention]))).toBe(false);
  expect(mindMapNeedsRefresh({ ...before, origin: 'manual' }, snapshot([nativePage, row, mention]))).toBe(false);
  // A new mention also changes the page or the row that holds it.
  expect(mindMapNeedsRefresh(before, snapshot([nativePage, { ...row, revision: 'july' }, mention]))).toBe(true);
  // A map that recorded the mention follows its changes.
  const after = { ...saved, mapContentRevisions: [nativePage, row, mention] };

  expect(mindMapNeedsRefresh(after, snapshot([nativePage, row, { ...mention, revision: 'renamed' }]))).toBe(true);
  expect(mindMapNeedsRefresh(after, snapshot([nativePage, row]))).toBe(true);
});

test('on an older Cloud only an AI map with comparable evidence can trigger generation', () => {
  const legacy = { ...saved, mapContentRevisions: undefined, options: serverOptions({ allowWebSearch: false }) };
  const page = snapshot([nativePage]);
  expect(mindMapNeedsRefresh(legacy, page)).toBe(true);
  expect(mindMapNeedsRefresh({ ...legacy, sourceRevision: page.revision }, page)).toBe(false);
  expect(mindMapNeedsRefresh({ ...legacy, sourceRevision: null }, page)).toBe(false);
  expect(mindMapNeedsRefresh({ ...legacy, options: saved.options }, page)).toBe(false);
  expect(mindMapNeedsRefresh({ ...legacy, options: null }, page)).toBe(false);
  for (const origin of ['imported', 'manual', 'structural']) {
    expect(mindMapNeedsRefresh({ ...legacy, origin }, page)).toBe(false);
  }
});
