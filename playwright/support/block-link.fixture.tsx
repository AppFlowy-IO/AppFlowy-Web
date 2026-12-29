import EventEmitter from 'events';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import * as Y from 'yjs';

import originalMentions from '../fixtures/block-link/mentions.json';
import flutterMentions from '../fixtures/block-link/flutter-saved.json';
const mentionFixtures = [...originalMentions, ...flutterMentions];

import en from '@/@types/translations/en.json';
import { YjsEditor } from '@/application/slate-yjs';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import {
  deltaInsertToSlateNode,
  slateContentInsertToYData,
  yDocToSlateContent,
} from '@/application/slate-yjs/utils/convert';
import { getDocument, getTextMap, initializeDocumentStructure } from '@/application/slate-yjs/utils/yjs';
import { BlockType, CoverType, View, ViewLayout, YDoc, YjsEditorKey } from '@/application/types';
import { Editor } from '@/components/editor';
import AppTheme from '@/components/main/AppTheme';
import { AFConfigContext } from '@/components/main/app.hooks';
import { Toaster } from '@/components/ui/sonner';
import { i18nInstance } from '@/i18n/config';
import '@/styles/global.css';

const workspaceId = '00000000-0000-4000-8000-000000000001';
const firstId = '00000000-0000-4000-8000-000000000002';
const secondId = '00000000-0000-4000-8000-000000000003';
const events = new EventEmitter();
const views = new Map<string, View>([
  [
    firstId,
    {
      view_id: firstId,
      name: 'Design Backlog',
      layout: ViewLayout.Document,
      parent_view_id: 'folder',
      extra: { cover: { type: CoverType.CustomImage, value: '/fixtures/cover.png' } },
    } as View,
  ],
  [
    secondId,
    { view_id: secondId, name: 'Project Notes', layout: ViewLayout.Document, parent_view_id: 'folder' } as View,
  ],
  ['folder', { view_id: 'folder', name: 'Design Tasks', parent_view_id: 'root' } as View],
  [
    'root',
    {
      view_id: 'root',
      name: 'AppFlowy Beta / Product / Long path between the workspace and design tasks',
      parent_view_id: workspaceId,
    } as View,
  ],
]);
const docs = new Map<string, YDoc>();
const paragraph = (text: string) => ({
  type: BlockType.Paragraph,
  data: {},
  children: [{ type: 'text', children: [{ text }] }],
});

for (const id of [firstId, secondId]) {
  const doc = new Y.Doc({ guid: id }) as YDoc;
  if (new URLSearchParams(location.search).has('isolatedDraft')) doc.isIsolatedDraft = true;
  const saved = localStorage.getItem(id);

  if (saved) Y.applyUpdate(doc, new Uint8Array(JSON.parse(saved)));
  else {
    initializeDocumentStructure(doc, true);
    const rootId = getDocument(doc.getMap(YjsEditorKey.data_section)).get(YjsEditorKey.page_id) as string;

    const seed = new URLSearchParams(location.search).get('seed');
    const compatibility = new URLSearchParams(location.search).get('compat');
    const target = id === firstId && seed ? JSON.parse(seed) : paragraph(id === firstId ? 'Hello World!' : 'Notes');

    slateContentInsertToYData(rootId, 0, Array.isArray(target) ? target : [target], doc);
    if (compatibility && id === firstId) {
      const fixture = mentionFixtures[Number(compatibility)];

      slateContentInsertToYData(
        rootId,
        1,
        [
          {
            type: BlockType.Paragraph,
            data: {},
            children: [{ type: 'text', children: fixture.delta.map(deltaInsertToSlateNode) }],
          },
        ] as never,
        doc
      );
    }
  }

  doc.on('update', () => localStorage.setItem(id, JSON.stringify([...Y.encodeStateAsUpdate(doc)])));
  docs.set(id, doc);
}

const loadViewMeta = async (id: string) => {
  const view = views.get(id);

  if (!view) throw { code: 1011 };
  return view;
};
const loadView = async (id: string) => docs.get(id)!;
let editor: YjsEditor;

function Fixture() {
  const [viewId, setViewId] = useState(firstId);
  const [jump, setJump] = useState<string>();
  const [snapshot, setSnapshot] = useState('');
  const [mentionDeltas, setMentionDeltas] = useState('[]');
  const [ready, setReady] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const doc = docs.get(viewId)!;

  useEffect(() => {
    const update = () => {
      setSnapshot(JSON.stringify(yDocToSlateContent(doc)));
      const deltas = [...getTextMap(doc.getMap(YjsEditorKey.data_section)).values()].map((text) => text.toDelta());

      setMentionDeltas(
        JSON.stringify(
          deltas.filter((delta) => delta.some((op: { attributes?: { mention?: unknown } }) => op.attributes?.mention))
        )
      );
    };

    update();
    doc.on('update', update);
    return () => {
      doc.off('update', update);
    };
  }, [doc]);

  return (
    <MemoryRouter>
      <AFConfigContext.Provider
        value={{ isAuthenticated: false, openLoginModal: () => undefined, updateCurrentUser: async () => undefined }}
      >
        <main
          className='relative h-screen overflow-y-auto bg-surface-primary text-text-primary'
          style={{ padding: '48px 80px', maxWidth: 1000, margin: 'auto' }}
        >
          <nav className='mb-8 flex gap-4'>
            <button
              onClick={() => {
                setReady(false);
                setViewId(firstId);
              }}
            >
              First page
            </button>
            <button
              onClick={() => {
                setReady(false);
                setViewId(secondId);
              }}
            >
              Second page
            </button>
            <button onClick={() => (editor as YHistoryEditor).undo()}>Undo</button>
            <button onClick={() => (editor as YHistoryEditor).redo()}>Redo</button>
            <label>
              <input type='checkbox' checked={readOnly} onChange={(event) => setReadOnly(event.target.checked)} />
              Read only
            </label>
            <button
              onClick={() => {
                views.delete(firstId);
                events.emit('view-access-revoked', { viewId: firstId });
                events.emit('outline-loaded');
              }}
            >
              Delete first page
            </button>
          </nav>
          <h1>{views.get(viewId)?.name}</h1>
          <Editor
            key={viewId}
            doc={doc}
            workspaceId={workspaceId}
            viewId={viewId}
            readOnly={readOnly}
            eventEmitter={events}
            loadViewMeta={loadViewMeta}
            loadView={loadView}
            navigateToView={async (id, blockId) => {
              setReady(false);
              setViewId(id);
              setJump(blockId);
            }}
            jumpBlockId={jump}
            onJumpedBlockId={() => setJump(undefined)}
            onEditorConnected={(value) => {
              editor = value;
              setReady(true);
            }}
          />
          <output
            hidden
            data-testid='snapshot'
            data-ready={ready}
            data-view={viewId}
            data-mention-deltas={mentionDeltas}
          >
            {snapshot}
          </output>
        </main>
        <Toaster />
      </AFConfigContext.Provider>
    </MemoryRouter>
  );
}

i18nInstance.addResourceBundle('en', 'translation', en, true, true);
void i18nInstance.changeLanguage('en').then(() =>
  createRoot(document.getElementById('root')!).render(
    <AppTheme>
      <Fixture />
    </AppTheme>
  )
);
