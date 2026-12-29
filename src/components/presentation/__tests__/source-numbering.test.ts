import './init-presentation-i18n';
import { indexMap } from '../mindmap-layout';
import { numberSlideSources } from '../slide-sources';
import { numberSourceIds, sourceIdentities, uniqueNumberedSources } from '../source-numbering';

import type { SourceEnvelope, SourceLocation } from '../server-contract';
import type { MindMap, PageSnapshot, Slide } from '../types';

const location = (blockId: string | null, pageId = 'page'): SourceLocation => ({
  kind: 'document', pageId, revision: 'native', blockId, propertyId: null,
});
const references: Record<string, SourceLocation> = {
  title: location(null), first: location('paragraph-a'), alias: location('paragraph-a'),
  second: location('paragraph-b'), otherPage: location('paragraph-a', 'other-page'),
  previousRevision: { ...location('paragraph-a'), revision: 'previous' },
};
const snapshot: PageSnapshot = {
  pageId: 'page', title: 'Document', revision: 'aggregate', kind: 'document', properties: [], warnings: [],
  blocks: ['first', 'second'].map((id) => ({ id, type: 'paragraph', text: 'Identical text', children: [] })),
  serverSource: {
    sources: [{ pageId: 'page', revision: 'native' }],
    blocks: [{ id: 'paragraph-a', pageId: 'page', sourceIds: ['first', 'projection-alias'], children: [] }],
    references: Object.fromEntries(Object.entries(references).map(([id, location]) => [id, { location }])),
  } as unknown as SourceEnvelope,
};
const map: MindMap = {
  warnings: [],
  nodes: [
    { id: 'root', parentId: null, label: 'Root', summary: '', sourceIds: ['title'] },
    { id: 'branch', parentId: 'root', label: 'Branch', summary: '', sourceIds: ['first'] },
    { id: 'child', parentId: 'branch', label: 'Child', summary: '', sourceIds: ['second', 'alias', 'alias'] },
    { id: 'sibling', parentId: 'root', label: 'Sibling', summary: '', sourceIds: ['first', 'second'] },
  ],
};

test('one cumulative sequence covers all nodes; a repeated passage keeps its number under another ID', () => {
  const { sourceNumbers } = indexMap(map, sourceIdentities(snapshot));

  expect([...sourceNumbers]).toEqual([['title', 1], ['first', 2], ['second', 3], ['alias', 2]]);
  expect(uniqueNumberedSources(map.nodes[2].sourceIds, sourceNumbers)).toEqual(['second', 'alias']);
  expect(uniqueNumberedSources(['first', 'alias', 'second'], sourceNumbers)).toEqual(['first', 'second']);
  expect(map.nodes[2].sourceIds).toEqual(['second', 'alias', 'alias']);
});

test('different pages, revisions, and blocks stay distinct even when text is identical', () => {
  expect([...numberSourceIds(['first', 'alias', 'second', 'otherPage', 'previousRevision'], sourceIdentities(snapshot))])
    .toEqual([['first', 1], ['alias', 1], ['second', 2], ['otherPage', 3], ['previousRevision', 4]]);
});

test('page-root and projected block aliases reuse the actual location identity', () => {
  expect([...numberSourceIds(['page', 'title', 'paragraph-a', 'first', 'projection-alias'], sourceIdentities(snapshot))])
    .toEqual([['page', 1], ['title', 1], ['paragraph-a', 2], ['first', 2], ['projection-alias', 2]]);
});

test('missing IDs remain distinct and do not consume extra numbers on repetition', () => {
  expect([...numberSourceIds(['missing-a', 'missing-a', 'missing-b', 'first'], sourceIdentities(snapshot))])
    .toEqual([['missing-a', 1], ['missing-b', 2], ['first', 3]]);
});

test('shared document-only references do not invent different evidence for different nodes', () => {
  const documentOnly: MindMap = { ...map, nodes: map.nodes.map((node) => ({ ...node, sourceIds: ['title'] })) };

  expect([...indexMap(documentOnly, sourceIdentities(snapshot)).sourceNumbers]).toEqual([['title', 1]]);
});

test('slides use the same cumulative identity rules across slide, table and chart citations', () => {
  const slide = (id: string, sourceIds: string[]): Slide => ({
    id, sourceIds, title: id, message: '', layout: 'summary', points: [], notes: '', warnings: [],
  });
  const plan = {
    title: 'Slides', slides: [slide('one', ['first']), {
      ...slide('two', ['alias']),
      table: { columns: ['Evidence'], rows: [['A']], sourceIds: ['second'] },
      chart: { unit: '%', items: [{ label: 'A', value: 1, sourceId: 'first' }] },
    }, slide('three', ['second'])],
  };
  const sources = numberSlideSources(plan, new Map(), sourceIdentities(snapshot));

  expect([...sources].map(([id, source]) => [id, source.number])).toEqual([['first', 1], ['alias', 1], ['second', 2]]);
  expect(uniqueNumberedSources(['first', 'alias', 'second'], sources)).toEqual(['first', 'second']);
});

test('code ranges and attachment pages are separate locations, not merged by block or file alone', () => {
  const range: SourceLocation = { kind: 'code', pageId: 'page', revision: 'native', blockId: 'code', startLine: 1, endLine: 10 };
  const attachment: SourceLocation = { kind: 'attachment', pageId: 'page', assetId: 'file', revision: 'native', page: 1, region: null };
  const locations = { a: range, alias: { ...range }, b: { ...range, startLine: 11, endLine: 20 }, c: attachment, d: { ...attachment, page: 2 } };
  const identities = sourceIdentities({ ...snapshot, serverSource: {
    ...snapshot.serverSource, references: Object.fromEntries(Object.entries(locations).map(([id, location]) => [id, { location }])),
  } as SourceEnvelope });

  expect([...numberSourceIds(Object.keys(locations), identities)]).toEqual([['a', 1], ['alias', 1], ['b', 2], ['c', 3], ['d', 4]]);
});
