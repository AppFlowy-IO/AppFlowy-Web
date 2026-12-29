import './init-presentation-i18n';
import { sourceToSnapshot } from '../server-adapter';
import { describeSlideSources } from '../slide-sources';
import { citedBy, nameWrittenCitations, readableMap, resolveCitations } from '../source-citations';

import { cellId } from './fixtures/database-source';
import { blockCitation, editedPageSource, mediaCitation, pageId, pdfCitation } from './fixtures/edited-page-source';

import type { MindMap } from '../types';

const page = sourceToSnapshot(editedPageSource);
const resolve = (...ids: string[]) => Object.fromEntries(resolveCitations(ids, page));

test('what the page read cites by the same ID is found as it is', () => {
  const ids = [cellId, mediaCitation, pdfCitation, `page:${pageId}`, blockCitation('body')];

  expect(resolve(...ids)).toEqual(Object.fromEntries(ids.map((id) => [id, id])));
});

test('a block cited at an earlier revision of the page is the block the page has now', () => {
  expect(resolve(blockCitation('body', 'earlier'), blockCitation('heading', 'earlier'))).toEqual({
    [blockCitation('body', 'earlier')]: blockCitation('body'),
    [blockCitation('heading', 'earlier')]: blockCitation('heading'),
  });
});

test('cited code lines stay those lines, and become the code block once its lines have changed', () => {
  expect(resolve(blockCitation('script', 'earlier', ':lines:1-2'), blockCitation('script', 'earlier', ':lines:1-9'))).toEqual({
    [blockCitation('script', 'earlier', ':lines:1-2')]: blockCitation('script', 'current', ':lines:1-2'),
    [blockCitation('script', 'earlier', ':lines:1-9')]: blockCitation('script'),
  });
});

test('nothing stands in for a block that was removed, a block of another page, or an unknown citation', () => {
  expect(
    resolve(
      blockCitation('removed', 'earlier'),
      // The same block ID on another page is another block.
      blockCitation('body', 'earlier', '', 'another-page'),
      'cell:database-id:removed-row:field-id',
      'media:removed-asset',
      // Never matched by its text or its position.
      'Each change is measured before the next one starts.',
      'L2'
    )
  ).toEqual({});
});

test('a page that was not read by the server resolves nothing', () => {
  expect(resolveCitations([cellId, blockCitation('body')], { ...page, serverSource: undefined }).size).toBe(0);
});

test('what the page knows about a source is also known by the ID an older map cites it by', () => {
  const known = new Map([[blockCitation('body'), 'body details'], [cellId, 'cell details']]);
  const cited = citedBy(known, resolveCitations([blockCitation('body', 'earlier'), blockCitation('removed', 'earlier'), cellId], page));

  expect(Object.fromEntries(cited)).toEqual({
    [blockCitation('body')]: 'body details',
    [blockCitation('body', 'earlier')]: 'body details',
    [cellId]: 'cell details',
  });
  expect(known.size).toBe(2);
});

describe('a citation ID that the model wrote into a sentence', () => {
  const web = `web:${'ab'.repeat(32)}`;
  const withWeb = sourceToSnapshot({
    ...editedPageSource,
    references: {
      ...editedPageSource.references,
      [web]: {
        location: { kind: 'web', url: 'https://example.com/article', retrievedAt: '2026-10-29T00:00:00Z', quote: 'Quoted.' },
        evidenceKind: 'web_research', numeric: null,
      },
    },
  });
  const named = (text: string, snapshot = page) => nameWrittenCitations(text, snapshot, describeSlideSources(snapshot));

  test('is replaced by the name of what it cites in the page as it is now', () => {
    // Blocks cited at an earlier revision, and code lines that have changed since: named by their section.
    expect(
      named(`Demo data (see ${blockCitation('body', 'earlier')} and the script ${blockCitation('script', 'earlier', ':lines:1-9')}).`)
    ).toBe('Demo data (see “Iteration process” and the script “Iteration process”).');
    // A cell by its row and field, an image by where it is, the page by its title, a web result by its site.
    expect(named(`Rows such as ${cellId}, the chart ${mediaCitation}. Context: page:${pageId}; ${web}.`, withWeb)).toBe(
      'Rows such as “v4 Hard examples › Passing answers”, the chart “Iteration process”. Context: “Lab”; “example.com”.'
    );
  });

  test('is called unavailable when the page does not have it, and is never shown', () => {
    expect(
      named(`See ${blockCitation('removed', 'earlier')}, media:11111111-2222-4333-8444-555555555555 and ${web}.`)
    ).toBe('See [source unavailable], [source unavailable] and [source unavailable].');
    // Nothing can be named without a page read.
    expect(named(`See ${blockCitation('body')}.`, { ...page, serverSource: undefined })).toBe('See [source unavailable].');
  });

  test('leaves text that only resembles a citation as it was written', () => {
    const text = 'See page:2 of the report, the homepage:hero block and web:search results. Ratio 3:1, media:video.';

    expect(named(text)).toBe(text);
    expect(named('No citation here.')).toBe('No citation here.');
  });
});

test('a map is shown with names where the model wrote citation IDs into a warning or a summary, and keeps the saved map', () => {
  const saved: MindMap = {
    warnings: [`Figures are examples (see ${blockCitation('body', 'earlier')}).`, 'Nothing to name.'],
    nodes: [
      { id: 'root', parentId: null, label: 'Lab', summary: `Rows such as ${cellId}.`, sourceIds: [cellId, blockCitation('body', 'earlier')] },
      { id: 'gone', parentId: 'root', label: 'Removed', summary: `From ${blockCitation('removed', 'earlier')}.`, sourceIds: [] },
    ],
  };
  const stored = JSON.parse(JSON.stringify(saved)) as MindMap;
  const shown = readableMap(saved, page, describeSlideSources(page));

  expect(shown.warnings).toEqual(['Figures are examples (see “Iteration process”).', 'Nothing to name.']);
  expect(shown.nodes.map((node) => node.summary)).toEqual([
    'Rows such as “v4 Hard examples › Passing answers”.',
    'From [source unavailable].',
  ]);
  // What a node cites is untouched: its sources are still found by their IDs.
  expect(shown.nodes.map((node) => node.sourceIds)).toEqual(stored.nodes.map((node) => node.sourceIds));
  expect(saved).toEqual(stored);
});
