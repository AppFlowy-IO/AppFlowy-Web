import './init-presentation-i18n';
import { sourceToSnapshot } from '../server-adapter';
import { describeSlideSources, numberSlideSources, slideSourceIds } from '../slide-sources';

import { cellId, databaseSource } from './fixtures/database-source';
import { editedPageSource, mediaCitation, pdfCitation } from './fixtures/edited-page-source';

import type { SourceEnvelope } from '../server-contract';
import type { PageSnapshot, Slide, SourceBlock } from '../types';

it('describes retrieved web citations separately from document passages', () => {
  const details = describeSlideSources({
    ...snapshot,
    serverSource: { references: {
      'web:captured': { location: { kind: 'web', url: 'https://example.com/article', retrievedAt: '2026-10-29T00:00:00Z', quote: 'Captured external evidence' }, evidenceKind: 'web_research', numeric: null },
      'web:invalid': { location: { kind: 'web', url: 'javascript:alert(1)', retrievedAt: '', quote: 'Unsafe' }, evidenceKind: 'web_research', numeric: null },
    } } as unknown as SourceEnvelope,
  });

  expect(details.get('web:captured')).toEqual({ documentTitle: 'example.com', section: 'External web source', excerpt: 'Captured external evidence' });
  expect(details.has('web:invalid')).toBe(false);
});

const block = (id: string, text: string, children: SourceBlock[] = []): SourceBlock => ({
  id, text, type: 'paragraph', children,
});

it('describes database citations with database, row and field names instead of IDs', () => {
  const details = describeSlideSources(sourceToSnapshot(databaseSource));

  expect(details.get(cellId)).toEqual({
    documentTitle: 'LLM Experiments', section: 'v4 Hard examples › Passing answers', excerpt: '88',
  });
});

it('describes a cited image or file by where it is on the page and by what was read from it', () => {
  const details = describeSlideSources(sourceToSnapshot(editedPageSource));

  // An image without a caption or text of its own is named by its kind, under its heading.
  expect(details.get(mediaCitation)).toEqual({ documentTitle: 'Lab', section: 'Iteration process', excerpt: 'Image' });
  // A part of a file's text is that text, not the end of the document it was appended to.
  expect(details.get(pdfCitation)).toEqual({
    documentTitle: 'Lab', section: 'Iteration process', excerpt: 'Retention rose to 92%.',
  });
});

it('falls back to the caption of a cited file, then to its kind and page', () => {
  const withoutText = (caption: string): SourceEnvelope => ({
    ...editedPageSource, assets: editedPageSource.assets.map((asset) => ({ ...asset, caption, extractions: [] })),
  });

  expect(describeSlideSources(sourceToSnapshot(withoutText('Quarterly report'))).get(pdfCitation)?.excerpt).toBe('Quarterly report');
  expect(describeSlideSources(sourceToSnapshot(withoutText(''))).get(pdfCitation)?.excerpt).toBe('PDF, page 2');
  // A citation of a file that the read does not hold is not described.
  expect(describeSlideSources(sourceToSnapshot({ ...editedPageSource, assets: [] })).has(mediaCitation)).toBe(false);
});

it('keeps legacy database sources readable when field metadata is unavailable', () => {
  const source = { ...databaseSource, databaseViews: databaseSource.databaseViews.map((view) => ({ ...view, schema: null })) };

  expect(describeSlideSources(sourceToSnapshot(source)).get(cellId)).toEqual({
    documentTitle: 'LLM Experiments', section: '', excerpt: '88',
  });
});

it('keeps distinct row-property citations instead of copying the first property into every source', () => {
  const properties = [
    { sourceId: 'property:budget', name: 'Budget', value: { type: 'number', value: 0, unit: '' } },
    { sourceId: 'property:approved', name: 'Approved', value: { type: 'boolean', value: false } },
  ];
  const source: SourceEnvelope = {
    ...databaseSource, databaseViews: [],
    blocks: [{ id: 'properties:page', pageId: 'page', kind: 'row_properties', text: '', children: [],
      sourceIds: properties.map((property) => property.sourceId), semantic: properties }],
    references: Object.fromEntries(properties.map((property) => [property.sourceId, {
      location: { kind: 'document' as const, pageId: 'page', revision: 'native', blockId: null, propertyId: property.name },
      evidenceKind: 'original' as const, numeric: null,
    }])),
  };
  const details = describeSlideSources(sourceToSnapshot(source));

  expect(details.get('property:budget')).toEqual({ documentTitle: 'Lab', section: 'Budget', excerpt: 'Budget: 0' });
  expect(details.get('property:approved')).toEqual({ documentTitle: 'Lab', section: 'Approved', excerpt: 'Approved: false' });
});

const snapshot: PageSnapshot = {
  pageId: 'page', title: 'Product review', kind: 'document', revision: 'saved', warnings: [],
  blocks: [
    { ...block('heading', 'Results'), type: 'heading', level: 2 },
    block('evidence', 'Eight teams participated.'),
    { ...block('table', '', [block('row', '', [block('cell', 'Customer retention: 92%')])]), type: 'simple_table' },
    { ...block('next', 'Next steps'), type: 'heading', level: 2 },
    block('decision', 'Expand the program.'),
  ],
  properties: [{ id: 'budget', name: 'Budget', type: 'number', value: 0 }],
};
const slide = (id: string, sourceIds: string[]): Slide => ({
  id, sourceIds, title: id, layout: 'summary', message: '', points: [], notes: '', warnings: [],
});

it('numbers unique locations across the whole deck, including repeated table and chart references', () => {
  const one = slide('one', ['page', 'evidence', 'evidence']);
  const two: Slide = {
    ...slide('two', ['evidence', 'table']),
    table: { columns: ['Retention'], rows: [['92%']], sourceIds: ['cell', 'table'] },
    chart: { unit: '%', items: [{ label: 'Retention', value: 92, sourceId: 'cell' }] },
  };
  const three = slide('three', ['budget', 'evidence']);
  const references = numberSlideSources({ title: 'Review', slides: [one, two, three] }, describeSlideSources(snapshot));

  expect(slideSourceIds(two)).toEqual(['evidence', 'table', 'cell']);
  expect([...references].map(([id, ref]) => [id, ref.number])).toEqual([
    ['page', 1], ['evidence', 2], ['table', 3], ['cell', 4], ['budget', 5],
  ]);
  expect(slideSourceIds(three).map((id) => references.get(id)?.number)).toEqual([5, 2]);
});

it('describes source passages and their actual section, including nested table cells and zero-valued properties', () => {
  const details = describeSlideSources(snapshot);

  expect(details.get('evidence')).toEqual({
    documentTitle: 'Product review', section: 'Results', excerpt: 'Eight teams participated.',
  });
  expect(details.get('table')?.excerpt).toBe('Customer retention: 92%');
  expect(details.get('row')?.excerpt).toBe('Customer retention: 92%');
  expect(details.get('cell')?.section).toBe('Results');
  expect(details.get('decision')?.section).toBe('Next steps');
  expect(details.get('budget')?.excerpt).toBe('Budget: 0');
});

it('bounds hover excerpts without modifying source text and does not invent details for a missing location', () => {
  const text = 'Long source passage. '.repeat(1000);
  const details = describeSlideSources({ ...snapshot, blocks: [block('long', text)] });
  const references = numberSlideSources({ title: 'Review', slides: [slide('one', ['long', 'missing'])] }, details);

  expect(references.get('long')?.excerpt.length).toBeLessThanOrEqual(321);
  expect(references.get('long')?.excerpt).toMatch(/…$/);
  expect(references.get('missing')).toEqual({
    number: 2,
    documentTitle: 'Source unavailable',
    excerpt: 'This location is not available in the saved document snapshot.',
  });
});

it('describes every canonical document citation, including page roots and alternate block references', () => {
  const source: SourceEnvelope = {
    ...databaseSource, title: 'Network requirements', databaseViews: [],
    sources: [{ pageId: 'page', title: 'Network requirements', kind: 'document', revision: 'native', original: {} }],
    blocks: [{ id: 'requirements', pageId: 'page', kind: 'paragraph', text: 'Keep documents and prompts inside the network.',
      children: [], semantic: null, sourceIds: ['primary', 'alternate'] }],
    references: Object.fromEntries(['primary', 'alternate', 'location-only', 'page-root'].map((id) => [id, {
      location: { kind: 'document' as const, pageId: 'page', revision: 'native',
        blockId: id === 'page-root' ? null : 'requirements', propertyId: null }, evidenceKind: 'original' as const, numeric: null,
    }])),
  };
  const details = describeSlideSources(sourceToSnapshot(source));

  for (const id of ['primary', 'alternate', 'location-only']) {
    expect(details.get(id)).toMatchObject({ documentTitle: 'Network requirements', excerpt: 'Keep documents and prompts inside the network.' });
  }

  expect(details.get('page-root')).toEqual({ documentTitle: 'Network requirements', excerpt: 'Document title' });
  expect(details.has('not-in-the-authorized-source')).toBe(false);
});

it('keeps calculation inputs in citation order across all chart series', () => {
  const data: Slide = {
    ...slide('net', ['page']),
    essentialSourceIds: ['number'],
    table: { columns: ['Revenue'], rows: [['20']], sourceIds: ['table', 'number'] },
    assets: [{
      assetId: 'image', revision: 'v1', sourceId: 'photo', attribution: 'Team', kind: 'image',
      placement: { x: 0, y: 0, width: 100, height: 100 }, timeMs: null,
    }],
    chart: {
      unit: 'USD',
      items: [{
        label: 'East', sourceId: 'budget', value: -10, calculation: [{ operation: 'subtract', sourceId: 'cell' }],
      }],
      format: {
        kind: 'column_line', name: 'Net', series: [{
          name: 'Limit', items: [{
            label: 'East', sourceId: 'budget', value: 25, calculation: [{ operation: 'apply_percent', sourceId: 'rate' }],
          }],
        }],
      },
    },
  };

  expect(slideSourceIds(data)).toEqual(['page', 'number', 'table', 'budget', 'cell', 'rate', 'photo']);
});

it('keeps each population and its shared price in a two-series annual market chart', () => {
  const data: Slide = {
    ...slide('market', ['brief']),
    chart: {
      unit: '$',
      items: [{
        label: 'East', sourceId: 'fee', value: 100, calculation: [{ operation: 'multiply_by_count', sourceId: 'all' }],
      }],
      format: {
        kind: 'column', name: 'Total', series: [{
          name: 'Serviceable', items: [{
            label: 'East', sourceId: 'fee', value: 80, calculation: [{ operation: 'multiply_by_count', sourceId: 'serviceable' }],
          }],
        }],
      },
    },
  };

  expect(slideSourceIds(data)).toEqual(['brief', 'fee', 'all', 'serviceable']);
});

it('shows both inputs to rounded rates and cites the shared cost once across paired series', () => {
  const rates: Slide = {
    ...slide('conversions', []),
    chart: {
      unit: '%',
      items: [{
        label: 'East', sourceId: 'sales', value: 33.33, calculation: [{ operation: 'percent_of_rounded', sourceId: 'leads' }],
      }],
    },
  };
  const costs: Slide = {
    ...slide('unit-cost', []),
    chart: {
      unit: 'USD',
      items: [{
        label: 'East', sourceId: 'spend', value: 10, calculation: [{ operation: 'cost_per_count', sourceId: 'leads' }],
      }],
      format: {
        kind: 'column', name: 'Per lead', series: [{
          name: 'Per sale', items: [{
            label: 'East', sourceId: 'spend', value: 30, calculation: [{ operation: 'cost_per_count', sourceId: 'sales' }],
          }],
        }],
      },
    },
  };
  const details = describeSlideSources({
    ...snapshot,
    blocks: [block('sales', '10 sales'), block('leads', '30 leads'), block('spend', '$300 spent')],
  });
  const references = numberSlideSources({ title: 'Results', slides: [rates, costs] }, details);

  expect(slideSourceIds(rates)).toEqual(['sales', 'leads']);
  expect(slideSourceIds(costs)).toEqual(['spend', 'leads', 'sales']);
  expect([...references.values()].map(({ number, excerpt }) => [number, excerpt])).toEqual([
    [1, '10 sales'], [2, '30 leads'], [3, '$300 spent'],
  ]);
});
