import Dialog from '@mui/material/Dialog';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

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
import { resolveMapReferences } from '@/components/presentation/mindmap-references';
import MindMapViewer from '@/components/presentation/MindMapViewer';
import '@/components/presentation/presentation.css';
import { sourceToSnapshot } from '@/components/presentation/server-adapter';
import type { SourceEnvelope, ServerSourceBlock } from '@/components/presentation/server-contract';
import { describeSlideSources } from '@/components/presentation/slide-sources';
import { sourceIdentities } from '@/components/presentation/source-numbering';
import { snapshotFromSlate } from '@/components/presentation/snapshot-adapter';
import type { MindMap, MindMapImport, SourceBlock } from '@/components/presentation/types';
import { TooltipProvider } from '@/components/ui/tooltip';
import '@/styles/global.css';

const input: { title: string; markdown: string; map: MindMap; mapImport: MindMapImport; canonical?: boolean } = await fetch(
  '/presentation-source-input.json'
).then((r) => r.json());
const blocks = parseMarkdown(input.markdown).map(parsedBlockToSlateElement);
const doc = createEmptyDocument();

slateContentInsertToYData(
  getPageId(doc.getMap(YjsEditorKey.data_section) as YSharedRoot),
  0,
  structuredClone(blocks),
  doc
);
const snapshot = snapshotFromSlate('source-navigation-page', input.title, yDocToSlateContent(doc));
const resolved = resolveMapReferences(input.map, snapshot, input.mapImport);
const projected = describeSlideSources(snapshot);
// Exercise the server envelope as well as imported quote references against the real editor.
const envelope: SourceEnvelope = {
  schemaVersion: 1, revision: snapshot.revision, title: snapshot.title,
  sources: [{ pageId: snapshot.pageId, title: snapshot.title, kind: 'document', revision: snapshot.revision, original: {} }],
  blocks: snapshot.blocks.map(function toServer(block: SourceBlock): ServerSourceBlock {
    return { id: block.id, pageId: snapshot.pageId, kind: block.type, text: block.text, semantic: null,
      sourceIds: [`projected:${block.id}`], children: block.children.map(toServer) };
  }),
  references: Object.fromEntries([...resolved].map(([id, blockId]) => [id, {
    location: { kind: 'document' as const, pageId: snapshot.pageId, revision: snapshot.revision, blockId, propertyId: null },
    evidenceKind: 'original' as const, numeric: null,
  }])),
  assets: [], databaseViews: [], dependencyRevisions: [], coverage: [],
};
const sourceDetails = input.canonical
  ? describeSlideSources(sourceToSnapshot(envelope))
  : new Map([...resolved].flatMap(([id, blockId]) => {
      const detail = projected.get(blockId);
      return detail ? [[id, detail] as const] : [];
    }));
const identities = sourceIdentities(snapshot);
const citationIdentities = input.canonical
  ? sourceIdentities(sourceToSnapshot(envelope))
  : new Map([...resolved].map(([id, blockId]) => [id, identities.get(blockId)!]));
const citations = input.canonical ? resolveMapReferences(input.map, sourceToSnapshot(envelope)) : resolved;
const refs = [...new Set(input.map.nodes.flatMap((node) => node.sourceIds))];
function Fixture() {
  const [open, setOpen] = useState(false);

  return (
    <MemoryRouter>
      <AFConfigContext.Provider
        value={{ isAuthenticated: false, openLoginModal: () => undefined, updateCurrentUser: async () => undefined }}
      >
        <AppOperationsContext.Provider value={{} as AppOperationsContextType}>
          <AppTheme>
            <TooltipProvider>
              <button onClick={() => setOpen(true)}>Present mind map</button>
              <output hidden data-testid='reference-resolution' data-total={refs.length} data-resolved={resolved.size}>
                {JSON.stringify({
                  resolved: Object.fromEntries(resolved),
                  unresolved: refs.filter((id) => !resolved.has(id)),
                })}
              </output>
              <div className='mx-auto max-w-[1100px] p-6 text-text-primary'>
                <Editor doc={doc as YDoc} viewId={snapshot.pageId} workspaceId='fixture' readOnly fullWidth />
              </div>
              <Dialog open={open} fullScreen onClose={() => setOpen(false)}>
                {open && (
                  <div className='ps-root'>
                    <MindMapViewer
                      map={input.map}
                      canUsePaidStyles
                      sourceDetails={sourceDetails}
                      sourceIdentities={citationIdentities}
                      mapStyle={{ structure: 'balanced', branchLine: 'curved' }}
                      canGenerate={false}
                      onGenerate={() => undefined}
                      onSlides={() => undefined}
                      onClosePresentation={() => setOpen(false)}
                      onSource={(ref) => {
                        const reference = citations.get(ref);
                        const location = reference ? envelope.references[reference]?.location : undefined;
                        const id = input.canonical ? (location?.kind === 'document' ? location.blockId : undefined) : reference;
                        if (!id) return;
                        setOpen(false);
                        document.documentElement.dataset.openedSource = id;
                        document.documentElement.dataset.revealed = String(revealDocumentBlock(snapshot.pageId, id));
                      }}
                    />
                  </div>
                )}
              </Dialog>
            </TooltipProvider>
          </AppTheme>
        </AppOperationsContext.Provider>
      </AFConfigContext.Provider>
    </MemoryRouter>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
