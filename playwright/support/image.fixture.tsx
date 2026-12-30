import EventEmitter from 'events';

import axios from 'axios';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import * as Y from 'yjs';

import en from '@/@types/translations/en.json';
import { APP_EVENTS, ERROR_CODE } from '@/application/constants';
import { initAPIService } from '@/application/services/js-services/http/core';
import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { getDocument, initializeDocumentStructure } from '@/application/slate-yjs/utils/yjs';
import { BlockType, UIVariant, View, ViewIconType, ViewLayout, YDoc, YjsEditorKey } from '@/application/types';
import { AppNavigationContext } from '@/components/app/contexts/AppNavigationContext';
import { AppOperationsContext, type AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';
import { AuthInternalContext } from '@/components/app/contexts/AuthInternalContext';
import { Editor } from '@/components/editor';
import { AFConfigContext } from '@/components/main/app.hooks';
import AppTheme from '@/components/main/AppTheme';
import { Toaster } from '@/components/ui/sonner';
import ViewCoverActions from '@/components/view-meta/ViewCoverActions';
import { i18nInstance } from '@/i18n/config';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { updateServerInfo } from '@/utils/server-info';
import '@/styles/global.css';

initAPIService({ baseURL: location.origin, gotrueURL: location.origin, wsURL: '' });
const requestInstance = axios.create({ baseURL: location.origin });
const query = new URLSearchParams(location.search);
const targetBlockType = query.get('block-type') || BlockType.ImageBlock;

if (query.has('quota'))
  updateServerInfo(getCloudBaseURL(), {
    status: 'available',
    info: { self_hosted: query.get('quota') === 'self-hosted' } as never,
  });
const doc = new Y.Doc() as YDoc;
const backgroundDoc = new Y.Doc() as YDoc;

initializeDocumentStructure(backgroundDoc, true);
const saved = localStorage.getItem('image-fixture');

if (saved) Y.applyUpdate(doc, new Uint8Array(JSON.parse(saved)));
else {
  initializeDocumentStructure(doc, true);
  const seed =
    new URLSearchParams(location.search).get('seed') ||
    (location.pathname.endsWith('image-preview.html')
      ? JSON.stringify({
          type: BlockType.ImageBlock,
          data: {
            url: new URL('/playwright/fixtures/images/design.png', location.origin).href,
            source: 'network',
            name: 'Design image',
          },
          children: [{ type: 'text', children: [{ text: '' }] }],
        })
      : null);

  if (seed)
    slateContentInsertToYData(
      getDocument(doc.getMap(YjsEditorKey.data_section)).get(YjsEditorKey.page_id) as string,
      0,
      [JSON.parse(seed)],
      doc
    );
}

const events = new EventEmitter();
let editor: YjsEditor;

const acquireRow = async (key: string) => (await import('./bookmark-row')).acquireRow(key);
const releaseRow = (id: string) => {
  if (id === '00000000-0000-4000-8000-000000000004') {
    document.body.dataset.rowOwners = String(Number(document.body.dataset.rowOwners) - 1);
  }
};

const linkPage = (view_id: string, name: string, overrides: Partial<View> = {}): View => ({
  view_id,
  name,
  icon: null,
  layout: ViewLayout.Document,
  extra: null,
  children: [],
  is_published: false,
  is_private: false,
  ...overrides,
});
const loadPreviewPage = async (id: string) => {
  const response = await fetch('/fixtures/page-meta/' + id);

  if (!response.ok) throw new Error('Page unavailable');
  const { layout = ViewLayout.Document, parent_view_id, name = 'Project plan', ...extra } = await response.json();

  return linkPage(id, name, { layout, parent_view_id, extra });
};

const rowBreadcrumb = query.has('row-breadcrumb') ? {
  breadcrumbs: [
    linkPage('demo', 'Dashboard Demo', { extra: { is_space: true, space_icon: 'unknown/demo' } }),
    linkPage('tasks', 'Tasks', {
      layout: ViewLayout.Grid,
      extra: { is_space: false, is_database_container: true },
      children: query.has('shallow') ? [] : [
        ...(query.has('board-first') ? [linkPage('board', 'Board', { layout: ViewLayout.Board })] : []),
        linkPage('grid', 'Grid', { layout: ViewLayout.Grid }),
      ],
    }),
    linkPage('grid', 'Grid', { layout: ViewLayout.Grid }),
    linkPage('00000000-0000-4000-8000-000000000002', 'Review customer interviews'),
  ],
} : null;
const breadcrumbPages = query.has('space-breadcrumb')
  ? [
      linkPage('general', 'General', { extra: { is_space: true, space_icon: 'interface_essential/home-3' } }),
      linkPage('00000000-0000-4000-8000-000000000002', 'AI trascript publish test'),
    ]
  : [
      linkPage('space', 'Engineering', { is_space: true }),
      linkPage('planning', 'Quarterly planning'),
      linkPage('roadmap', 'Product roadmap'),
      linkPage('launch', 'Launch'),
      linkPage('00000000-0000-4000-8000-000000000002', 'Release notes'),
    ];
const loadBreadcrumbPage = async (id: string) => {
  const index = breadcrumbPages.findIndex(page => page.view_id === id);

  return index < 0 ? null : { ...breadcrumbPages[index], parent_view_id: breadcrumbPages[index - 1]?.view_id };
};

const loadViewMeta = targetBlockType === BlockType.BreadcrumbBlock
  ? loadBreadcrumbPage
  : query.has('page-preview') ? loadPreviewPage : undefined;
const recentLinkPages = [
  linkPage('science', 'CSC - IT Center for Science Ltd'),
  linkPage('weekly', 'Weekly sync', { icon: { ty: ViewIconType.Emoji, value: '⚡' } }),
  linkPage('list', 'List', { layout: ViewLayout.List }),
  linkPage('crisp', 'Crisp BV'),
  linkPage('payfit', "Payfit Followup from Annie's suggestions"),
  linkPage('older', 'Older page'),
];
const loadLinkViews = async (variant?: UIVariant) =>
  variant === UIVariant.Recent
    ? [linkPage('00000000-0000-4000-8000-000000000002', 'Current page'), ...recentLinkPages]
    : [
        linkPage('general', 'General', {
          is_space: true,
          children: [...recentLinkPages, linkPage('linked-page', 'Design reference')],
        }),
      ];

function PageCover() {
  const [cover, setCover] = useState('');

  return (
    <AppNavigationContext.Provider value={{ viewId: 'page' }}>
      <AppOperationsContext.Provider value={{} as AppOperationsContextType}>
        <div className='relative h-24' data-testid='page-cover' data-cover={cover}>
          <ViewCoverActions
            show
            coverValue={cover}
            onRemove={() => setCover('')}
            onUpdateCover={(value) => setCover(value.value)}
          />
        </div>
      </AppOperationsContext.Provider>
    </AppNavigationContext.Provider>
  );
}

function Fixture({ onNavigate }: { onNavigate?: (id: string) => void } = {}) {
  const [readOnly, setReadOnly] = useState(query.has('read-only'));
  const [snapshot, setSnapshot] = useState('');
  const [ready, setReady] = useState(false);
  const [mounted, setMounted] = useState(true);
  const [createdPage, setCreatedPage] = useState('');
  const [openedPage, setOpenedPage] = useState('');

  useEffect(() => {
    const update = (event: Event) => {
      const node = editor?.children.find((node) => 'type' in node && node.type === targetBlockType);

      if (node && 'blockId' in node && node.blockId)
        CustomEditor.setBlockData(editor, node.blockId, (event as CustomEvent).detail);
    };

    const access = (event: Event) => {
      const { viewId, allowed } = (event as CustomEvent).detail;

      events.emit(allowed ? APP_EVENTS.VIEW_ACCESS_RESTORED : APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId });
    };

    const metadata = (event: Event) => {
      const { id, name, parent_view_id } = (event as CustomEvent).detail;

      events.emit(APP_EVENTS.VIEW_META_CHANGED, linkPage(id, name, { parent_view_id }));
    };

    document.addEventListener('test-page-meta', metadata);
    document.addEventListener('test-image-update', update);
    document.addEventListener('test-page-access', access);
    return () => {
      document.removeEventListener('test-page-meta', metadata);
      document.removeEventListener('test-image-update', update);
      document.removeEventListener('test-page-access', access);
    };
  }, []);

  useEffect(() => {
    const update = () => {
      localStorage.setItem('image-fixture', JSON.stringify([...Y.encodeStateAsUpdate(doc)]));
      setSnapshot(JSON.stringify(yDocToSlateContent(doc)?.children ?? []));
    };

    doc.on('update', update);
    update();
    return () => {
      doc.off('update', update);
    };
  }, []);

  return (
    <MemoryRouter>
      <AFConfigContext.Provider
        value={{ isAuthenticated: false, openLoginModal: () => undefined, updateCurrentUser: async () => undefined }}
      >
        <div
          className='min-h-screen bg-surface-primary text-text-primary'
          style={{ maxWidth: query.has('design') ? 808 : 900, margin: '0 auto', padding: 40 }}
        >
          {query.has('cover') && <PageCover />}
          {query.has('two-editors') && (
            <div data-testid='background-editor'>
              <Editor
                doc={backgroundDoc}
                requestInstance={requestInstance}
                workspaceId='workspace'
                viewId='background'
                readOnly={false}
                uploadFile={async () => {
                  throw new Error('The background editor must not receive this drop');
                }}
              />
            </div>
          )}
          <div className='mb-10 flex gap-3 text-sm'>
            <label>
              <input type='checkbox' checked={readOnly} onChange={(event) => setReadOnly(event.target.checked)} />
              Read only
            </label>
            <button onClick={() => (editor as YHistoryEditor).undo()}>Undo</button>
            <button onClick={() => (editor as YHistoryEditor).redo()}>Redo</button>
            <button
              onClick={async () => {
                const bytes = await (await fetch('/fixtures/pasted.png')).blob();
                const clipboard = new DataTransfer();

                clipboard.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
                let index = editor.children.findIndex((node) => 'type' in node && node.type === BlockType.Paragraph);

                if (index < 0) {
                  const last = editor.children[editor.children.length - 1];

                  if (!last || !('blockId' in last) || !last.blockId) return;
                  const id = CustomEditor.addBelowBlock(editor, last.blockId, BlockType.Paragraph, {});

                  index = editor.children.findIndex((node) => 'blockId' in node && node.blockId === id);
                }

                editor.select(editor.start([index]));
                editor.insertData(clipboard);
              }}
            >
              Paste image
            </button>
            <button
              onClick={() => {
                const node = editor.children.find((node) => 'type' in node && node.type === targetBlockType);

                if (node && 'blockId' in node)
                  CustomEditor.setBlockData(editor, node.blockId!, { caption: 'collaborator' });
              }}
            >
              Remote edit
            </button>
          </div>
          <button onClick={() => setMounted((value) => !value)}>Toggle editor</button>
          <div data-testid='image-editor-host' style={query.has('offscreen') ? { marginTop: 2000 } : undefined}>
            {mounted && (
              <Editor
                doc={doc}
                requestInstance={requestInstance}
                workspaceId='00000000-0000-4000-8000-000000000001'
                viewId='00000000-0000-4000-8000-000000000002'
                readOnly={readOnly}
                loadViews={loadLinkViews}
                createRow={query.has('row-link') ? acquireRow : undefined}
                scheduleDeferredCleanup={query.has('row-link') ? releaseRow : undefined}
                loadView={query.has('row-link') ? async () => (await import('./bookmark-row')).database : undefined}
                mentionContext={rowBreadcrumb ? { row_id: 'row', database_id: 'db', database_view_id: 'grid' } : undefined}
                loadViewMeta={loadViewMeta}
                openPageModal={query.has('navigation-only') ? undefined : setOpenedPage}
                navigateToView={async (id, row) => (onNavigate ?? setOpenedPage)(query.has('row-link') ? `${id}:${row}` : id)}
                eventEmitter={events}
                uploadFile={async (file) => {
                  if (query.has('controlled-upload')) {
                    const response = await fetch('/fixtures/upload', {
                      method: 'POST',
                      body: JSON.stringify({ name: file.name, size: file.size, type: file.type }),
                    });

                    if (!response.ok)
                      throw Object.assign(new Error('Upload rejected'), await response.json().catch(() => ({})));
                    return (await response.json()).url;
                  }

                  await new Promise((resolve) => setTimeout(resolve, 300));
                  if (query.has('quota'))
                    throw Object.assign(new Error('Upload size limit exceeded'), {
                      code: ERROR_CODE.SINGLE_UPLOAD_LIMIT_EXCEEDED,
                      sourceDomain: 'appflowy.server',
                    });
                  return location.pathname.endsWith('image-preview.html')
                    ? URL.createObjectURL(file)
                    : new URL(`/fixtures/${file.name}`, location.href).href;
                }}
                addPage={async (_parent, payload) => {
                  if (query.has('controlled-page')) await fetch('/fixtures/create-page', { method: 'POST' });
                  setCreatedPage(JSON.stringify(payload));
                  return { view_id: 'image-child-page' };
                }}
                deletePage={query.has('controlled-page') ? async (id) => {
                  await fetch(`/fixtures/delete-page/${id}`, { method: 'DELETE' });
                } : undefined}
                onEditorConnected={(value) => {
                  editor = value;
                  setReady(true);
                }}
              />
            )}
          </div>
          <output hidden data-testid='image-created-page'>
            {createdPage}
          </output>
          <output hidden data-testid='image-opened-page'>
            {openedPage}
          </output>
          <output hidden data-testid='image-document-snapshot' data-ready={ready}>
            {snapshot}
          </output>
        </div>
      </AFConfigContext.Provider>
    </MemoryRouter>
  );
}

function BreadcrumbPreviewFixture() {
  const [open, setOpen] = useState(true);
  const [route, setRoute] = useState('launch');

  return (
    <AppNavigationContext.Provider value={{
      viewId: route,
      openPageModalViewId: open ? '00000000-0000-4000-8000-000000000002' : undefined,
      closePageModal: () => setOpen(false),
    }}>
      <output data-testid='breadcrumb-route'>{route}</output>
      {open && <div role='dialog'><Fixture onNavigate={setRoute} /></div>}
    </AppNavigationContext.Provider>
  );
}

function EmbedWorkspaceFixture() {
  const selectedWorkspace = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Design workspace',
    memberCount: 1,
    icon: '',
    createdAt: '',
    databaseStorageId: '',
  };

  return (
    <AuthInternalContext.Provider value={{
      isAuthenticated: true,
      userWorkspaceInfo: { selectedWorkspace, userId: 'test', workspaces: [selectedWorkspace] },
      onChangeWorkspace: async () => undefined,
    }}>
      <Fixture />
    </AuthInternalContext.Provider>
  );
}

function AIAvailabilityFixture() {
  const [aiEnabled, setAIEnabled] = useState(true);

  return (
    <AuthInternalContext.Provider value={{ isAuthenticated: false, aiEnabled, onChangeWorkspace: async () => undefined }}>
      <label>
        <input type='checkbox' checked={aiEnabled} onChange={(event) => setAIEnabled(event.target.checked)} />
        AI enabled
      </label>
      <Fixture />
    </AuthInternalContext.Provider>
  );
}

i18nInstance.addResourceBundle('en', 'translation', en, true, true);
void Promise.all([i18nInstance.changeLanguage('en'), query.has('row-link') && import('./bookmark-row')]).then(() =>
  createRoot(document.getElementById('root')!).render(
    <AppTheme>
      <div className='min-h-screen bg-surface-primary text-text-primary' style={{ minHeight: '100vh' }}>
        <AppNavigationContext.Provider value={rowBreadcrumb}>
          {query.has('preview-breadcrumb') ? <BreadcrumbPreviewFixture /> : query.has('ai-setting') ? <AIAvailabilityFixture /> : query.has('embed-path') ? <EmbedWorkspaceFixture /> : <Fixture />}
        </AppNavigationContext.Provider>
        <Toaster />
      </div>
    </AppTheme>
  )
);
