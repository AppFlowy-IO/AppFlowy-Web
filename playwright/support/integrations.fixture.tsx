import EventEmitter from 'events';

import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { createEditor, Element } from 'slate';
import { Slate, withReact } from 'slate-react';

import { calendarMeetingPage } from '@/application/integrations/meeting-page';
import { initAPIService } from '@/application/services/js-services/http/core';
import { getView } from '@/application/services/js-services/http/view-api';
import { withYjs } from '@/application/slate-yjs';
import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { getBlock, getChildrenArray } from '@/application/slate-yjs/utils/yjs';
import { BlockType, CollabOrigin, CreatePagePayload, Role, ViewLayout, YjsEditorKey } from '@/application/types';
import { AppEventEmitterContext } from '@/components/app/contexts/AppEventEmitterContext';
import { AppNavigationContext } from '@/components/app/contexts/AppNavigationContext';
import { AppOperationsContext, AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { AppSyncContext } from '@/components/app/contexts/AppSyncContext';
import { AuthInternalContext } from '@/components/app/contexts/AuthInternalContext';
import { useServerInfo } from '@/components/app/hooks/useServerInfo';
import { GoogleCalendarIntegration } from '@/components/app/integrations/GoogleCalendarIntegration';
import { Meetings, MeetingsPage, MeetingsProvider } from '@/components/app/meetings/Meetings';
import MeetingNotesPanel from '@/components/app/settings/MeetingNotesPanel';
import { RowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import { AIMeetingRecording } from '@/components/editor/components/blocks/ai-meeting/AIMeetingRecording';
import { GoogleDriveBrowser } from '@/components/editor/components/blocks/google-drive/GoogleDriveBrowser';
import { EditorContextProvider } from '@/components/editor/EditorContext';
import { AFConfigContext } from '@/components/main/app.hooks';
import { useWorkspaceNotifications } from '@/components/ws/sync/useWorkspaceNotifications';
import { i18nInstance } from '@/i18n/config';
import { messages, type notification } from '@/proto/messages';
import '@/styles/global.css';
import { getCloudBaseURL } from '@/utils/cloud-base-url';

import { meetingDatabaseFixture } from './meeting-database.fixture';

initAPIService({ baseURL: location.origin, gotrueURL: location.origin, wsURL: '' });

const meetingGrid = location.pathname === '/meetings-fixture' ? meetingDatabaseFixture() : undefined;
const workspace = { id: 'workspace', name: 'Test workspace', role: Role.Member, createdAt: '', databaseStorageId: '', icon: '', memberCount: 1 };
const workspaceContext = {
  currentWorkspaceId: workspace.id,
  userWorkspaceInfo: { userId: 'test-user', selectedWorkspace: workspace, workspaces: [workspace] },
  isAuthenticated: true,
  aiEnabled: true,
  onChangeWorkspace: async () => undefined,
};

type PageNode = { type: string; data?: { delta?: { insert: string }[] }; children?: PageNode[] };
function toSlate(node: PageNode): Element {
  return {
    type: node.type,
    data: node.data ?? {},
    children: [
      { type: YjsEditorKey.text, children: [{ text: node.data?.delta?.map((op) => op.insert).join('') ?? '' }] },
      ...(node.children ?? []).map(toSlate),
    ],
  } as unknown as Element;
}

function Recording({ payload }: { payload: CreatePagePayload }) {
  const [snapshot, setSnapshot] = useState('');
  const [finished, setFinished] = useState(false);
  const { editor, doc, blockId, transcriptBlockId } = useMemo(() => {
    const doc = withTestingYDoc('page');
    const root = (payload.page_data as { children: PageNode[] }).children.map(toSlate);
    const [blockId] = slateContentInsertToYData('page', 0, root, doc);
    const editor = withReact(withYjs(createEditor(), doc, { localOrigin: CollabOrigin.Local, readOnly: false }));
    const block = getBlock(blockId, editor.sharedRoot);
    const transcriptBlockId = getChildrenArray(block.get(YjsEditorKey.block_children), editor.sharedRoot)
      .toArray()
      .find(
        (id) => getBlock(id, editor.sharedRoot).get(YjsEditorKey.block_type) === BlockType.AIMeetingTranscriptionBlock
      )!;

    return { editor, doc, blockId, transcriptBlockId };
  }, [payload]);

  useEffect(() => {
    editor.connect();
    const update = () => setSnapshot(JSON.stringify(doc.toJSON()));

    doc.on('update', update);
    update();
    return () => {
      doc.off('update', update);
      editor.disconnect();
    };
  }, [doc, editor]);

  return (
    <EditorContextProvider workspaceId='workspace' viewId='meeting-page' readOnly={false}>
      <Slate editor={editor} initialValue={yDocToSlateContent(doc)!.children}>
        <h2>{payload.name}</h2>
        <AIMeetingRecording
          workspaceId='workspace'
          viewId='meeting-page'
          blockId={blockId}
          transcriptBlockId={transcriptBlockId}
          onFinished={() => setFinished(true)}
        />
        <output data-testid='document-content' className='block max-h-32 overflow-auto text-xs'>
          {snapshot}
        </output>
        {finished && <p>Transcription saved</p>}
      </Slate>
    </EditorContextProvider>
  );
}

function RecordingFixture({ payload }: { payload: CreatePagePayload }) {
  const { info } = useServerInfo(true, getCloudBaseURL());

  return info?.enable_meeting ? <Recording payload={payload} /> : null;
}

function MeetingSettingsFixture() {
  const setup = location.search === '?setup';
  const server = useServerInfo(setup, getCloudBaseURL());

  if (setup && server.status !== 'available') return null;
  return <MeetingNotesPanel workspaceId='workspace' isOwner={location.search === '?owner'} />;
}

function MeetingsFixture() {
  const navigate = useNavigate();
  const [bus] = useState(() => new EventEmitter());
  const [hint, setHint] = useState<notification.IWorkspaceNotification | null>();

  useWorkspaceNotifications(hint, undefined, bus);
  useEffect(() => {
    const receive = (event: Event) => {
      setHint(messages.Message.decode((event as CustomEvent<Uint8Array>).detail).notification);
    };

    window.addEventListener('test-workspace-frame', receive);
    return () => window.removeEventListener('test-workspace-frame', receive);
  }, []);

  return (
    <AppEventEmitterContext.Provider value={bus}>
      <MeetingsProvider>
        <RowPeekLayout leftOffset={256}>
          <div className='flex h-screen flex-col bg-background-primary md:flex-row'>
            <aside className='w-64 shrink-0 bg-surface-container-layer-00 p-2 text-sm text-text-primary'>
              <Meetings />
              <Link to='/app/workspace/original'>Workspace page</Link>
              <button className='ml-3' onClick={() => navigate(-1)}>Back</button>
            </aside>
            <main className='appflowy-scroll-container min-h-0 min-w-0 flex-1 overflow-y-auto'>
              <Routes>
                <Route path='/app/:workspaceId/meetings' element={<MeetingsPage />} />
                <Route path='/app/:workspaceId/:viewId' element={<h1>Workspace content</h1>} />
              </Routes>
            </main>
          </div>
        </RowPeekLayout>
      </MeetingsProvider>
    </AppEventEmitterContext.Provider>
  );
}

function Fixture() {
  // Like the app's auth layer: Calendar meetings follow the server's `enable_meeting` opt-in.
  useServerInfo(true, getCloudBaseURL());
  const navigate = useNavigate();
  const [selected, setSelected] = useState('');
  const [payload, setPayload] = useState<CreatePagePayload>();
  const [privateSpace, setPrivateSpace] = useState<number>();
  const [parent, setParent] = useState<string>();
  const [opened, setOpened] = useState<{ viewId: string; rowId?: string }>();
  const operations = useMemo(
    () =>
      ({
        loadViewMeta: async (viewId: string) => meetingGrid?.views.get(viewId) ?? getView(workspace.id, viewId),
        deletePage: async () => undefined,
        addPage: async (parentId: string, value: CreatePagePayload) => {
          setParent(parentId);
          setPayload(value);
          return { view_id: 'meeting-page' };
        },
        createSpaceWithInitialPage: async (
          value: Parameters<NonNullable<AppOperationsContextType['createSpaceWithInitialPage']>>[0]
        ) => {
          setPayload(value.initial_page);
          setPrivateSpace(value.space_permission);
          return { space: { view_id: 'private-space' }, page: { view_id: 'meeting-page' } };
        },
        createRow: async (id: string) => {
          const row = meetingGrid?.rows.get(id);

          if (!row) throw new Error('Unknown row');
          return row;
        },
        loadView: async (id: string) => {
          const db = meetingGrid?.databases.get(id);

          if (db) {
            await (window as Window & { waitForMeetingView?: () => Promise<void> }).waitForMeetingView?.();
            return db;
          }

          const doc = withTestingYDoc(id);

          slateContentInsertToYData(id, 0, [toSlate({ type: BlockType.AIMeetingBlock })], doc);
          return doc;
        },
        toView: async (viewId: string, rowId?: string) => {
          setOpened({ viewId, rowId });
          if (location.pathname === '/meetings-fixture') navigate(`/app/${workspace.id}/${viewId}`);
        },
      } as unknown as AppOperationsContextType),
    [navigate]
  );

  return (
    <AuthInternalContext.Provider value={workspaceContext}>
      <AppOutlineContext.Provider value={{ outline: meetingGrid?.outline ?? [] }}>
        <AppOperationsContext.Provider value={operations}>
          {location.pathname === '/meetings-fixture' ? (
            <AppNavigationContext.Provider value={{
              objectPermissions: meetingGrid?.objectPermissions,
            }}>
              <AppSyncContext.Provider value={{}}>
                <MeetingsFixture />
              </AppSyncContext.Provider>
              {opened && <output data-testid='opened'>{[opened.viewId, opened.rowId].join('/')}</output>}
            </AppNavigationContext.Provider>
          ) : (
            <main className='mx-auto max-w-3xl p-8'>
              <h1 className='mb-4 text-2xl'>Connected accounts</h1>
              <GoogleDriveBrowser
                workspaceId='workspace'
                onSelect={(file, email) => setSelected(`${file.name} · ${email}`)}
              />
              <output data-testid='selected-file'>{selected}</output>
              <button onClick={() => void i18nInstance.changeLanguage('ja-JP')}>日本語</button>
              <GoogleCalendarIntegration />
              {opened && !payload && <output data-testid='existing-meeting'>{[opened.viewId,opened.rowId].join('/')}</output>}
              {opened && payload && (
                <section className='mt-8'>
                  <Recording payload={payload} />
                  <output data-testid='space-permission'>{privateSpace}</output>
                  <output data-testid='meeting-parent'>{parent}</output>
                </section>
              )}
            </main>
          )}
        </AppOperationsContext.Provider>
      </AppOutlineContext.Provider>
    </AuthInternalContext.Provider>
  );
}

const root = createRoot(document.getElementById('root')!);

if (location.pathname === '/meeting-preferences-fixture') {
  root.render(
    <AFConfigContext.Provider value={{
      authenticatedUserId: 'test-user', isAuthenticated: true, openLoginModal: () => undefined, updateCurrentUser: async () => undefined,
    }}>
      <AuthInternalContext.Provider value={workspaceContext}>
      <AppOutlineContext.Provider value={{ outline: [{
        view_id: 'database-container', layout: ViewLayout.Grid, name: 'Product meetings',
        extra: { is_database_container: true, is_space: false }, icon: null, is_private: false, is_published: false,
        children: [{
          view_id: 'database-view', parent_view_id: 'database-container', layout: ViewLayout.Grid, name: 'Grid',
          extra: { database_id: 'database', is_space: false }, children: [], icon: null, is_private: false, is_published: false,
        }],
      }, {
        view_id: 'second-database', layout: ViewLayout.Grid, name: 'Planning' + 'a'.repeat(240),
        extra: { database_id: 'second', is_space: false }, children: [], icon: null, is_private: false, is_published: false,
      }, {
        view_id: 'revoked-folder', layout: ViewLayout.Grid, name: 'Revoked meetings', has_children: true,
        extra: { is_database_container: true, is_space: false }, children: [], icon: null, is_private: false, is_published: false,
      }, {
        view_id: 'locked-folder', layout: ViewLayout.Grid, name: 'Locked meetings', is_locked: true,
        extra: { is_database_container: true, is_space: false }, children: [], icon: null, is_private: false, is_published: false,
      }, {
        view_id: 'long-destination', layout: ViewLayout.Document, name: 'Existing page',
        extra: { is_space: false }, children: [], icon: null, is_private: false, is_published: false,
      }] }}>
        <AppOperationsContext.Provider value={{
          loadViewMeta: (viewId, _, options) => {
            if (!options?.authoritative) throw new Error('Expected a fresh permission check');
            return getView(workspace.id, viewId);
          },
        } as AppOperationsContextType}>
          <section className='mx-auto max-w-3xl bg-surface-primary'>
            <MeetingSettingsFixture />
          </section>
        </AppOperationsContext.Provider>
      </AppOutlineContext.Provider>
      </AuthInternalContext.Provider>
    </AFConfigContext.Provider>
  );
} else if (location.pathname === '/meeting-recording-fixture') {
  const event = {
    id: 'meeting',
    workspaceId: workspace.id,
    connectionId: 'calendar',
    summary: 'Audio capture',
    start: Date.now(),
    meetUrl: '',
    attendees: [],
  };

  root.render(
    <AFConfigContext.Provider value={{
      authenticatedUserId: workspaceContext.userWorkspaceInfo.userId,
      isAuthenticated: true,
      openLoginModal: () => undefined,
      updateCurrentUser: async () => undefined,
    }}>
      <RecordingFixture payload={calendarMeetingPage(event, event.summary, 'Attendees')} />
    </AFConfigContext.Provider>
  );
} else {
  const uid = '626259007224418304';

  root.render(
    <AFConfigContext.Provider value={{
      authenticatedUserId: 'test-user', isAuthenticated: true, openLoginModal: () => undefined, updateCurrentUser: async () => undefined,
      currentUser: { uuid: 'test-user', uid, attributionUid: uid, latestWorkspaceId: workspace.id, avatar: null, name: null, email: null },
    }}>
      <MemoryRouter initialEntries={['/app/workspace/original']}>
        <I18nextProvider i18n={i18nInstance}>
          <Fixture />
        </I18nextProvider>
      </MemoryRouter>
    </AFConfigContext.Provider>
  );
}
