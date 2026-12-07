import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { Element } from 'slate';
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness';
import * as Y from 'yjs';

import { slateContentInsertToYData } from '@/application/slate-yjs/utils/convert';
import { createEmptyDocument, getPageId } from '@/application/slate-yjs/utils/yjs';
import { YjsEditorKey, type YDoc, type YSharedRoot } from '@/application/types';
import { Editor } from '@/components/editor/Editor';
import { AFConfigContext } from '@/components/main/app.hooks';
import AppTheme from '@/components/main/AppTheme';
import '@/styles/global.css';

const doc = createEmptyDocument();
const south = 'South marker. Coral intake ready.';
const paragraphs = ['North marker.', south, 'Retain this line.'].map((text, index) => ({
  type: 'paragraph',
  blockId: `paragraph-${index}`,
  data: {},
  children: [{ type: 'text', textId: `text-${index}`, children: [{ text }] }],
})) as Element[];

slateContentInsertToYData(getPageId(doc.getMap(YjsEditorKey.data_section) as YSharedRoot), 0, paragraphs, doc);

const awareness = new Awareness(doc);
const peer = new Awareness(new Y.Doc());
const query = new URLSearchParams(location.search);
const end = { path: [1], offset: south.length };

peer.on('update', () => applyAwarenessUpdate(awareness, encodeAwarenessUpdate(peer, [peer.clientID]), 'peer'));
peer.setLocalState({
  version: 1,
  user: { uid: 2, device_id: 'reviewer' },
  metadata: JSON.stringify({
    user_name: query.get('name'),
    cursor_color: '0xffa6b200',
    selection_color: '0x55a6b200',
  }),
  selection: { start: end, end: query.has('range') ? { path: [1], offset: 0 } : end },
  timestamp: Date.now(),
});

createRoot(document.getElementById('root')!).render(
  <MemoryRouter>
    <AppTheme>
      <AFConfigContext.Provider
        value={{ isAuthenticated: false, openLoginModal: () => undefined, updateCurrentUser: async () => undefined }}
      >
        <main className='relative mt-12 flex w-full justify-center'>
          <Editor doc={doc as YDoc} viewId='handover' workspaceId='fixture' awareness={awareness} readOnly={false} />
        </main>
      </AFConfigContext.Provider>
    </AppTheme>
  </MemoryRouter>
);
