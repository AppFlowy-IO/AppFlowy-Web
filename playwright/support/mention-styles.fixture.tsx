import EventEmitter from 'events';

import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import * as Y from 'yjs';

import { APP_EVENTS } from '@/application/constants';
import { DatabaseContext, type DatabaseContextState } from '@/application/database-yjs/context';
import { FieldType, RowMetaKey } from '@/application/database-yjs/database.type';
import { readRichTextFromCell } from '@/application/database-yjs/fields/text/rich-text';
import { getMetaIdMap } from '@/application/database-yjs/row_meta';
import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { slateContentInsertToYData } from '@/application/slate-yjs/utils/convert';
import { getDocument, initializeDocumentStructure } from '@/application/slate-yjs/utils/yjs';
import { setCurrentSession } from '@/application/sync-outbox';
import {
  BlockType,
  MentionPersonRole,
  MentionType,
  Role,
  type View,
  type YDatabaseCell,
  type YDoc,
  YjsEditorKey,
} from '@/application/types';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { AuthInternalContext } from '@/components/app/contexts/AuthInternalContext';
import DatabaseRowSubDocument from '@/components/database/components/database-row/DatabaseRowSubDocument';
import RowPropertyCell from '@/components/database/components/database-row/RowPropertyCell';
import Title from '@/components/database/components/header/Title';
import { Editor } from '@/components/editor';
import { AFConfigContext } from '@/components/main/app.hooks';
import AppTheme from '@/components/main/AppTheme';

import '@/i18n/config';
import '@/styles/global.css';

const workspaceId = '2f8365f8-ce19-4376-8ba0-2b4948ed0f4a';
const pageId = 'd996a5f3-0bca-40ed-96b7-5938de6cdd5d';
const rowId = '60bc40a0-04ad-4104-a58f-0c180ec49996';
const databaseDoc = new Y.Doc() as YDoc;
const rowDoc = new Y.Doc() as YDoc;
const fields = new Y.Map();
const cells = new Y.Map<YDatabaseCell>();
const params = new URLSearchParams(location.search);
const body = params.get('body');
const profile = params.get('profile');
// Only the isolated Playwright route seeds a local session for writable row bodies.
const readOnly = params.has('readonly') || (body === 'row' && location.pathname !== '/mentions');

if (body === 'row' && !readOnly) setCurrentSession({ userId: 'fixture-reader', workspaceId });

const profileRole =
  profile === 'guest'
    ? MentionPersonRole.Guest
    : profile === 'contact' || profile === 'invited'
    ? MentionPersonRole.Contact
    : MentionPersonRole.Member;
const page = {
  view_id: 'page',
  name: 'Design tasks',
  layout: 0,
  children: [],
  icon: null,
  extra: { is_space: false, cover: { type: 'built_in', value: '2' } },
  is_published: false,
  is_private: false,
} as View;
const trash = { ...page, view_id: 'trash', name: 'Archived brief', deleted_at: '2026-12-07T12:00:00' };
const long =
  'Q4_2026_Global_Marketing_Strategy_And_Campaign_Execution_Plan_Final_Revised_Draft_v12_Final_For_Review_Do_Not_Delete_20261209_Updated.docx';
const entries = [
  { type: 'date', date: '2026-12-08T09:00:00', label: '@Today' },
  {
    type: 'date',
    date: '2026-12-09T09:00:00',
    include_time: true,
    reminder_id: 'next',
    reminder_option: 'atTimeOfEvent',
    label: '@Tomorrow 9:00 AM',
  },
  {
    type: 'date',
    date: '2026-12-07T09:00:00',
    include_time: true,
    reminder_id: 'past',
    reminder_option: 'atTimeOfEvent',
    label: '@Yesterday 9:00 AM',
  },
  { type: 'person', person_id: 'andrew', person_name: 'Andrew', label: '@Andrew' },
  { type: 'person', person_id: 'former', person_name: 'Former', label: '@Former' },
  ...[page, trash, { view_id: 'missing', name: 'Missing' }, { view_id: 'long', name: long }].map(
    ({ view_id, name }) => ({ type: 'page', page_id: view_id, label: name, data: { title: name } })
  ),
  { type: 'page', database_id: 'tasks-db', database_view_id: 'tasks-grid', label: 'Tasks', data: { title: 'Tasks' } },
];
// Older Desktop cells used a dollar placeholder, JSON-string attributes and the reminder type.
const legacy = params.has('legacy');
const delta = [
  { insert: 'Review ' },
  ...entries.flatMap((entry) => {
    const { label: _label, ...fields } = entry;
    const mention = legacy
      ? JSON.stringify('reminder_id' in fields ? { ...fields, type: 'reminder' } : fields)
      : entry;

    return [{ insert: legacy ? '$' : '@', attributes: { mention } }, { insert: ' ' }];
  }),
  { insert: 'together' },
];
const text = 'Review ' + entries.map((entry) => entry.label).join(' ') + ' together';

for (const id of ['title', 'notes']) {
  fields.set(
    id,
    new Y.Map<unknown>([
      ['id', id],
      ['name', id],
      ['ty', FieldType.RichText],
      ['is_primary', id === 'title'],
    ])
  );
  const saved = sessionStorage.getItem(id);

  cells.set(
    id,
    new Y.Map(
      Object.entries(
        saved
          ? JSON.parse(saved)
          : {
              data: text,
              field_type: FieldType.RichText,
              rich_text: JSON.stringify({ v: 1, text, delta }),
            }
      )
    ) as YDatabaseCell
  );
}

databaseDoc.getMap(YjsEditorKey.data_section).set(
  YjsEditorKey.database,
  new Y.Map<unknown>([
    ['id', 'mentions'],
    ['fields', fields],
    ['views', new Y.Map()],
  ])
);
rowDoc.getMap(YjsEditorKey.data_section).set(
  YjsEditorKey.database_row,
  new Y.Map<unknown>([
    ['id', rowId],
    ['database_id', 'mentions'],
    ['cells', cells],
    ['created_at', '0'],
    ['last_modified', '0'],
  ])
);
rowDoc.on('update', () => cells.forEach((cell, id) => sessionStorage.setItem(id, JSON.stringify(cell.toJSON()))));
const eventEmitter = new EventEmitter();

function bodyDocument(id: string) {
  const doc = new Y.Doc({ guid: id }) as YDoc;

  initializeDocumentStructure(doc, true);
  const rootId = getDocument(doc.getMap(YjsEditorKey.data_section)).get(YjsEditorKey.page_id) as string;

  slateContentInsertToYData(
    rootId,
    0,
    [
      {
        type: BlockType.Paragraph,
        data: {},
        children: [
          {
            type: 'text',
            children: [
              { text: 'Review with ' },
              { text: '@', mention: { type: MentionType.Person, person_id: 'andrew', person_name: 'Saved name' } },
              { text: ' today' },
            ],
          },
        ],
      },
    ],
    doc
  );
  return doc;
}

const meta = getMetaIdMap(rowId);

rowDoc
  .getMap(YjsEditorKey.data_section)
  .set(YjsEditorKey.meta, new Y.Map([[meta.get(RowMetaKey.IsDocumentEmpty)!, false]]));
const content = body ? bodyDocument(body === 'row' ? meta.get(RowMetaKey.DocumentId)! : pageId) : null;
const context: DatabaseContextState = {
  loadRowDocument: async () => content,
  databaseDoc,
  rowMap: { [rowId]: rowDoc },
  activeViewId: pageId,
  databasePageId: pageId,
  workspaceId,
  eventEmitter,
  readOnly,
  canWrite: !readOnly,
  ensureRow: async () => rowDoc,
  navigateToView: async (id) => {
    document.body.dataset.opened = id;
  },
  loadViewMeta: async (id) => {
    if (id === 'trash') throw new ViewMetadataError('in_trash');
    if (id === 'missing') throw new ViewMetadataError('not_found');
    return id === 'long' ? { ...page, view_id: id, name: long } : page;
  },
};
const title = cells.get('title')!;
const auth = {
  currentWorkspaceId: workspaceId,
  isAuthenticated: true,
  onChangeWorkspace: async () => undefined,
  userWorkspaceInfo: {
    userId: 'reader',
    selectedWorkspace: {
      id: workspaceId,
      role: profile === 'restricted' ? Role.Guest : Role.Member,
      name: 'Product',
      icon: '',
      memberCount: 2,
      databaseStorageId: 'test',
      createdAt: '',
    },
    workspaces: [],
  },
};

let memberName = 'Andrew';
const getMentionUser = async (id: string) =>
  id === 'former'
    ? undefined
    : {
        uid: 1,
        person_id: id,
        name: memberName,
        email: 'andrew@example.org',
        description: profile === 'guest' ? null : 'Love **open source** 🚀\nBuilding [appflowy](appflowy.com)',
        role: profileRole,
        avatar_url: null,
        cover_image_url: 'image://asset-image?path=assets/images/profile_banner/banner_yellow.png',
        custom_image_url: null,
        invited: profile === 'invited',
        last_mentioned_at: null,
      };

createRoot(document.getElementById('root')!).render(
  <AppTheme>
    <MemoryRouter>
      <AFConfigContext.Provider
        value={{
          isAuthenticated: false,
          openLoginModal: () => undefined,
          updateCurrentUser: async () => undefined,
        }}
      >
        <AuthInternalContext.Provider value={auth}>
          <AppOutlineContext.Provider
            value={{
              outline: [{ ...page, view_id: 'space', name: 'Product', children: [page] }],
              trashList: [trash],
              getMentionUser,
            }}
          >
            <DatabaseContext.Provider value={context}>
              <main className='min-h-screen bg-surface-primary pt-10 text-text-primary'>
                <section className='mx-auto w-[860px]'>
                  {body === 'row' ? (
                    <DatabaseRowSubDocument rowId={rowId} />
                  ) : content ? (
                    <Editor
                      doc={content}
                      workspaceId={workspaceId}
                      viewId={pageId}
                      readOnly={readOnly}
                      getMentionUser={getMentionUser}
                      eventEmitter={eventEmitter}
                    />
                  ) : (
                    <>
                      <Title
                        rowId={rowId}
                        fieldId='title'
                        name={String(title.get('data'))}
                        richText={readRichTextFromCell(title)}
                        hasCover={false}
                      />
                      <div data-testid='property' className='mx-24 mt-8 flex items-start gap-6'>
                        <span className='py-2 text-sm font-medium'>Text</span>
                        <RowPropertyCell fieldId='notes' rowId={rowId} />
                      </div>
                    </>
                  )}
                </section>
                {params.has('roster') && (
                  <button
                    onClick={() => {
                      memberName = 'Alex';
                      eventEmitter.emit(APP_EVENTS.WORKSPACE_MEMBER_PROFILE_CHANGED, { userUuid: 'andrew' });
                    }}
                  >
                    Update profile
                  </button>
                )}
                <button
                  className='sr-only'
                  onClick={() => eventEmitter.emit(APP_EVENTS.VIEW_META_CHANGED, { ...page, name: 'Renamed' })}
                >
                  Rename
                </button>
              </main>
            </DatabaseContext.Provider>
          </AppOutlineContext.Provider>
        </AuthInternalContext.Provider>
      </AFConfigContext.Provider>
    </MemoryRouter>
  </AppTheme>
);
