import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

import { initAPIService } from '@/application/services/js-services/http/core';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { createEmptyDocument, getPageId } from '@/application/slate-yjs/utils/yjs';
import { YjsEditorKey, type YDoc, type YSharedRoot } from '@/application/types';
import { AppOperationsContext, type AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';
import { Editor } from '@/components/editor/Editor';
import { parseMarkdown } from '@/components/editor/parsers/markdown-parser';
import { parsedBlockToSlateElement } from '@/components/editor/parsers/parsed-block-to-slate';
import { revealDocumentBlock } from '@/components/editor/utils/reveal-document-block';
import { AFConfigContext } from '@/components/main/app.hooks';
import AppTheme from '@/components/main/AppTheme';
import '@/components/presentation/presentation.css';
import PresentationShell from '@/components/presentation/PresentationShell';
import PresentationStudio from '@/components/presentation/PresentationStudio';
import { sourceToSnapshot } from '@/components/presentation/server-adapter';
import type { ServerSourceBlock, SourceEnvelope, SourceReference } from '@/components/presentation/server-contract';
import { snapshotFromSlate } from '@/components/presentation/snapshot-adapter';
import type { MindMap, PageSnapshot, SourceBlock } from '@/components/presentation/types';
import { TooltipProvider } from '@/components/ui/tooltip';
import '@/styles/global.css';

/**
 * A page that was edited after its mind map was made. The editor underneath is the real one,
 * and the page read is built from its blocks, as the server reads them now (revision `current`).
 * The saved map cites the same blocks at the revision `earlier`, a database cell and an image by
 * the IDs they still have, and one block that is no longer on the page. Its model also wrote
 * citation IDs into a note and into a summary. `?view=page` opens the map in the studio's page
 * view, where the notes are; otherwise it is presented.
 */
const input: { title: string; markdown: string; paragraph: string; imageHolder: string } = await fetch(
  '/presentation-older-map-input.json'
).then((r) => r.json());

// Every API call is answered by Playwright: no workspace credentials and no live AI.
initAPIService({ baseURL: location.origin, gotrueURL: location.origin, wsURL: '' });
const doc = createEmptyDocument();

slateContentInsertToYData(
  getPageId(doc.getMap(YjsEditorKey.data_section) as YSharedRoot),
  0,
  structuredClone(parseMarkdown(input.markdown).map(parsedBlockToSlateElement)),
  doc
);
const pageId = 'older-map-page';
const local = snapshotFromSlate(pageId, input.title, yDocToSlateContent(doc));
const flatten = (blocks: SourceBlock[]): SourceBlock[] => blocks.flatMap((block) => [block, ...flatten(block.children)]);
const blockWith = (text: string) => flatten(local.blocks).find((block) => block.text === text)!.id;
const citation = (blockId: string, revision = 'current') => `page:${pageId}:block:${blockId}:rev:${revision}`;
const original = { evidenceKind: 'original' as const, numeric: null };
const documentReference = (blockId: string | null): SourceReference => ({
  location: { kind: 'document', pageId, revision: 'current', blockId, propertyId: null }, ...original,
});
const cell = 'cell:experiments:row-v3:notes';
const image = 'media:accuracy-chart';
const included = { sourceId: null, status: 'included' as const, total: null, matched: null, included: null, selection: null, warning: null };
const envelope: SourceEnvelope = {
  schemaVersion: 1, revision: 'envelope-current', title: input.title,
  sources: [{ pageId, title: input.title, kind: 'document', revision: 'current', original: {} }],
  blocks: local.blocks.map(function toServer(block: SourceBlock): ServerSourceBlock {
    return { id: block.id, pageId, kind: block.type, text: block.text, semantic: null,
      sourceIds: [citation(block.id)], children: block.children.map(toServer) };
  }),
  references: {
    [`page:${pageId}`]: documentReference(null),
    ...Object.fromEntries(flatten(local.blocks).map((block) => [citation(block.id), documentReference(block.id)])),
    [cell]: {
      location: { kind: 'database_cell', pageId, databaseId: 'experiments', rowId: 'row-v3', fieldId: 'notes', revision: 'row' }, ...original,
    },
    [image]: { location: { kind: 'media', pageId, assetId: 'accuracy-chart', revision: 'asset', region: null, timeRangeMs: null }, ...original },
  },
  assets: [{
    assetId: 'accuracy-chart', pageId, blockId: blockWith(input.imageHolder), revision: 'asset', mediaType: 'image/png', caption: '',
    dimensions: [640, 480], durationMs: null, decorative: false, extractions: [], contentPartId: null, coverage: included,
  }],
  databaseViews: [{
    databaseId: 'experiments', viewId: 'experiments-view', name: 'LLM Experiments', viewType: 'grid',
    selectedTab: null, filters: null, sorts: null, groups: null, coverage: included,
    schema: { fields: [{ id: 'title', name: 'Experiment', is_primary: true }, { id: 'notes', name: 'Notes', is_primary: false }] },
    rows: [{ rowId: 'row-v3', revision: 'row', cells: {
      title: { sourceId: 'cell:experiments:row-v3:title', value: { type: 'text', text: 'v3 Retrieval', annotations: null } },
      notes: { sourceId: cell, value: { type: 'text', text: 'Retrieval grounded the answers.', annotations: null } },
    } }],
  }],
  dependencyRevisions: [], coverage: [],
};
const page = sourceToSnapshot(envelope);
const removed = citation('block-removed-since', 'earlier');
const savedMap: MindMap = {
  warnings: [`Figures are examples (see ${citation(blockWith(input.paragraph), 'earlier')} and ${removed}).`],
  nodes: [
    { id: 'root', parentId: null, label: input.title, summary: '', sourceIds: [`page:${pageId}`] },
    { id: 'process', parentId: 'root', label: 'Iteration process', summary: 'How each change is checked.',
      sourceIds: [citation(blockWith(input.paragraph), 'earlier'), removed] },
    { id: 'retrieval', parentId: 'root', label: 'v3 Retrieval', summary: `What retrieval changed (${cell}).`, sourceIds: [cell] },
    { id: 'visual', parentId: 'root', label: 'Visual evidence', summary: 'The accuracy chart.', sourceIds: [image] },
  ],
};

// The spec answers the saved-map request with this map, and checks that no citation ID is shown.
Object.assign(window, { olderMap: { map: savedMap, envelope, removed, paragraph: blockWith(input.paragraph), imageHolder: blockWith(input.imageHolder) } });

const presenting = new URLSearchParams(location.search).get('view') !== 'page';

function Fixture() {
  const [open, setOpen] = useState(false);

  // What PresentationDialog does with a source, without the app around it.
  function openSource(id: string, read: PageSnapshot = page) {
    const location = read.serverSource?.references[id]?.location;

    if (!location || location.kind === 'web') return;
    setOpen(false);
    if (location.kind === 'database_cell') {
      const view = read.serverSource?.databaseViews.find((candidate) => candidate.databaseId === location.databaseId);

      document.documentElement.dataset.openedRow = `${view?.viewId}:${location.rowId}`;
      return;
    }

    const blockId =
      location.kind === 'document' || location.kind === 'code'
        ? location.blockId ?? undefined
        : read.serverSource?.assets.find((asset) => asset.assetId === location.assetId)?.blockId ?? undefined;

    document.documentElement.dataset.openedBlock = blockId ?? '';
    document.documentElement.dataset.revealed = String(!!blockId && revealDocumentBlock(location.pageId, blockId));
  }

  return (
    <MemoryRouter>
      <AFConfigContext.Provider
        value={{ isAuthenticated: false, openLoginModal: () => undefined, updateCurrentUser: async () => undefined }}
      >
        <AppOperationsContext.Provider value={{} as AppOperationsContextType}>
          <AppTheme>
            <TooltipProvider>
              <button onClick={() => setOpen(true)}>Open mind map</button>
              <div className='mx-auto max-w-[1100px] p-6 text-text-primary'>
                <Editor doc={doc as YDoc} viewId={pageId} workspaceId='fixture' readOnly fullWidth />
              </div>
              {open && (
                <PresentationShell
                  setup={false}
                  onClose={() => setOpen(false)}
                  paperClassName={presenting ? 'ps-map-preview-dialog' : undefined}
                >
                  <PresentationStudio
                    workspaceId='workspace'
                    userId='actor'
                    snapshot={page}
                    initialMode='mindmap'
                    presentMindMap={presenting}
                    canWrite
                    onClose={() => setOpen(false)}
                    onSource={openSource}
                  />
                </PresentationShell>
              )}
            </TooltipProvider>
          </AppTheme>
        </AppOperationsContext.Provider>
      </AFConfigContext.Provider>
    </MemoryRouter>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
