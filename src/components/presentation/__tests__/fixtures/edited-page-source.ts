import { databaseSource } from './database-source';

import type { ServerSourceBlock, SourceEnvelope, SourceReference } from '../../server-contract';

export const pageId = 'page';

/** The server's citation of a block: the page, the block and the page revision it was read at. */
export const blockCitation = (block: string, revision = 'current', part = '', page = pageId) =>
  `page:${page}:block:${block}:rev:${revision}${part}`;
export const mediaCitation = 'media:chart-asset';
export const pdfCitation = 'attachment:report-asset:2:1';

const block = (id: string, kind: string, text: string, semantic: ServerSourceBlock['semantic'] = {}): ServerSourceBlock => ({
  id, pageId, kind, text, semantic, children: [], sourceIds: [blockCitation(id)],
});
const document = (blockId: string | null): SourceReference => ({
  location: { kind: 'document', pageId, revision: 'current', blockId, propertyId: null }, evidenceKind: 'original', numeric: null,
});
const included = { sourceId: null, status: 'included' as const, total: null, matched: null, included: null, selection: null, warning: null };

/**
 * A page as it is read now, at the revision `current`. A map or deck made before its last edit
 * cites the same blocks at the revision `earlier`, and its database cell, image and file by the
 * IDs they still have. The block `removed` was on the page then and is not any more.
 */
export const editedPageSource: SourceEnvelope = {
  ...databaseSource,
  revision: 'envelope-current',
  sources: [{ pageId, title: 'Lab', kind: 'document', revision: 'current', original: {} }],
  blocks: [
    block('heading', 'heading', 'Iteration process', { level: 1 }),
    block('body', 'paragraph', 'Each change is measured before the next one starts.'),
    block('chart', 'image', ''),
    block('report', 'file', ''),
    block('script', 'code', 'run()\nreport()', { lineSourceId: blockCitation('script', 'current', ':lines:1-2') }),
  ],
  assets: [
    { assetId: 'chart-asset', pageId, blockId: 'chart', revision: 'asset', mediaType: 'image/png', caption: '', dimensions: [640, 480],
      durationMs: null, decorative: false, extractions: [], contentPartId: null, coverage: included },
    { assetId: 'report-asset', pageId, blockId: 'report', revision: 'asset', mediaType: 'application/pdf', caption: 'Quarterly report',
      dimensions: null, durationMs: null, decorative: false, contentPartId: null, coverage: included,
      extractions: [{ adapter: 'native_pdf_v2', text: 'Retention rose to 92%.', sourceIds: [pdfCitation], warnings: [] }] },
  ],
  references: {
    ...databaseSource.references,
    [`page:${pageId}`]: document(null),
    ...Object.fromEntries(['heading', 'body', 'chart', 'report', 'script'].map((id) => [blockCitation(id), document(id)])),
    [blockCitation('script', 'current', ':lines:1-2')]: {
      location: { kind: 'code', pageId, blockId: 'script', revision: 'current', startLine: 1, endLine: 2 }, evidenceKind: 'original', numeric: null,
    },
    [mediaCitation]: {
      location: { kind: 'media', pageId, assetId: 'chart-asset', revision: 'asset', region: null, timeRangeMs: null }, evidenceKind: 'original', numeric: null,
    },
    [pdfCitation]: {
      location: { kind: 'attachment', pageId, assetId: 'report-asset', revision: 'asset', page: 2, region: null }, evidenceKind: 'original', numeric: null,
    },
  },
};
