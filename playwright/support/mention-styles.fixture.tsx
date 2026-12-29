import EventEmitter from 'events';

import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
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
  ViewLayout,
  type View,
  type YDatabaseCell,
  type YDoc,
  YjsEditorKey,
} from '@/application/types';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { AuthInternalContext } from '@/components/app/contexts/AuthInternalContext';
import RowBodyEditor from '@/components/database/components/database-row/DatabaseRowSubDocument';
import RowPropertyCell from '@/components/database/components/database-row/RowPropertyCell';
import GridVirtualColumn from '@/components/database/components/grid/grid-column/GridVirtualColumn';
import { GridColumnType } from '@/components/database/components/grid/grid-column/useRenderFields';
import { RenderRowType } from '@/components/database/components/grid/grid-row/useRenderRows';
import RowTitle from '@/components/database/components/header/Title';
import { createGridInteractionStore, GridInteractionContext } from '@/components/database/grid/useGridContext';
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
const grid = params.has('grid');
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
  parent_view_id: 'space',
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
const copied = params.has('layouts') ? copiedBlock() : undefined;
const layoutMentions = copied
  ? [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12].map((layout) => ({
      type: MentionType.PageRef,
      page_id: 'layout-' + layout,
      ...(layout === 12 && { block_id: copied.id }),
      ...(layout === 1 && { database_id: 'db', database_view_id: 'layout-1', data: { title: 'Grid' } }),
    }))
  : [];
const standardEntries = [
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
  ...(grid && params.has('permissions') ? [{
    type: 'page',
    database_id: 'tasks-db',
    database_view_id: 'tasks-grid',
    row_id: 'task-1',
    label: 'Launch checklist',
    data: { title: 'Launch checklist' },
  }] : []),
  {
    type: 'page', database_id: 'tasks-db', database_view_id: 'tasks-grid',
    ...(params.has('titlelessTab') ? { label: '' } : { label: 'Tasks', data: { title: 'Tasks' } }),
  },
];
const entries = grid && copied
  ? layoutMentions.map((mention) => ({ ...mention, label: mention.page_id }))
  : standardEntries;

// Older Desktop cells used a dollar placeholder, JSON-string attributes and the reminder type.
const legacy = params.has('legacy');
const delta = [
  { insert: 'Review ' },
  ...entries.flatMap((entry) => {
    const { label: _label, ...fields } = entry;
    const mention = legacy
      ? JSON.stringify('reminder_id' in fields ? { ...fields, type: 'reminder' } : fields)
      : entry.label ? entry : fields;

    return [{ insert: legacy ? '$' : '@', attributes: { mention } }, { insert: ' ' }];
  }),
  { insert: 'together' },
];
const text = 'Review ' + entries.map((entry) => entry.label).join(' ') + ' together';

const fieldIds = ['title', 'notes'];
// A copied block receives a new id with its source document on each load.
// Keep these examples independent of edits saved in the other cell fixtures.
const cellStorage = copied ? undefined : sessionStorage;
const storageKey = (id: string) => grid ? `grid${location.search}:${id}` : id;

for (const id of fieldIds) {
  fields.set(
    id,
    new Y.Map<unknown>([
      ['id', id],
      ['name', id],
      ['ty', FieldType.RichText],
      ['is_primary', id === 'title'],
    ])
  );
  const saved = cellStorage?.getItem(storageKey(id));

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

const views = new Y.Map();

if (grid) {
  const settings = new Y.Map(fieldIds.map((id) => [id, new Y.Map([['wrap', true]])]));

  views.set(pageId, new Y.Map([['field_settings', settings]]));
}

databaseDoc.getMap(YjsEditorKey.data_section).set(
  YjsEditorKey.database,
  new Y.Map<unknown>([
    ['id', 'mentions'],
    ['fields', fields],
    ['views', views],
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
rowDoc.on('update', () => cells.forEach((cell, id) => cellStorage?.setItem(storageKey(id), JSON.stringify(cell.toJSON()))));
const eventEmitter = new EventEmitter();

function copiedBlock() {
  const doc = new Y.Doc({ guid: 'layout-12' }) as YDoc;

  initializeDocumentStructure(doc, true);
  const rootId = getDocument(doc.getMap(YjsEditorKey.data_section)).get(YjsEditorKey.page_id) as string;
  const [id] = slateContentInsertToYData(
    rootId,
    0,
    [{ type: BlockType.Paragraph, data: {}, children: [{ type: 'text', children: [{ text: 'Block content' }] }] }],
    doc
  );

  return { doc, id };
}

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
            children: params.has('missingPage') ? [
              { text: '@', mention: { type: MentionType.PageRef, page_id: 'missing' } },
            ] : [
              { text: 'Review with ' },
              { text: '@', mention: { type: MentionType.Person, person_id: 'andrew', person_name: 'Saved name' } },
              { text: ' today' },
              ...layoutMentions.flatMap((mention) => [{ text: ' ' }, { text: '@', mention }]),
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
const container = {
  ...page,
  view_id: 'project-container',
  name: params.has('longDb') ? long : 'Project tracker',
  layout: ViewLayout.Grid,
  extra: { ...(grid && params.has('noCover') ? {} : page.extra), is_space: false, is_database_container: true },
};
let failNextTabRead = params.has('retryTab');
let deniedId: string | undefined;
let recheck: 'pending' | 'failed' | undefined;
const cellTab = { ...page, view_id: 'tasks-grid', name: 'Grid', layout: ViewLayout.Grid, parent_view_id: container.view_id };

function changePermission(id?: string, state?: typeof recheck) {
  deniedId = id;
  recheck = state;
  window.dispatchEvent(new Event('finish-recheck'));
  eventEmitter.emit(APP_EVENTS.PERMISSION_CHANGED, { objectId: 'ancestor' });
  eventEmitter.emit(APP_EVENTS.OUTLINE_LOADED, []);
}

const context: DatabaseContextState = {
  loadRowDocument: async () => content,
  loadView: copied ? async () => copied.doc : undefined,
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
    if (id === deniedId) throw Object.assign(new Error('Not allowed'), { httpStatus: 403 });
    if (id === cellTab.view_id || id === 'layout-2') {
      if (recheck === 'pending') {
        await new Promise<void>((resolve) => window.addEventListener('finish-recheck', () => resolve(), { once: true }));
      }

      if (recheck === 'failed') throw new Error('Recheck unavailable');
    }

    if (id === 'space') return { ...page, view_id: id, parent_view_id: workspaceId, name: 'Design', is_space: true };
    if (id === container.view_id) return container;
    if (id.startsWith('layout-')) {
      const index = Number(id.slice(7));

      if (index === 1 && params.has('missingTab')) throw new ViewMetadataError('not_found');
      if (index === 1 && failNextTabRead) {
        failNextTabRead = false;
        throw new Error('Tab metadata unavailable');
      }

      if (index === 1 && params.has('defer')) {
        document.body.dataset.waiting = id;
        await new Promise<void>((resolve) => window.addEventListener('resolve-tab', () => resolve(), { once: true }));
        document.body.dataset.loaded = id;
      }

      return {
        ...page,
        view_id: id,
        parent_view_id: !params.has('standalone') && (index === 1 || index === 2) ? container.view_id : 'page',
        name: index === 12 ? 'Source page' : index === 1 && params.has('standalone') ? 'Current grid' : ViewLayout[index],
        layout: index === 12 ? 0 : index,
        icon: index === 2 ? { ty: 0, value: '📌' } : null,
        extra: index === 0 || params.has('noCover') ? { is_space: false } : page.extra,
      };
    }

    if (id === 'tasks-grid' && params.has('missingTab')) throw new ViewMetadataError('not_found');
    if (id === cellTab.view_id) return cellTab;
    if (id === 'trash') throw new ViewMetadataError('in_trash');
    if (id === 'missing') {
      if (params.has('deny')) throw Object.assign(new Error('Metadata lookup failed'), { httpStatus: 403 });
      if (params.has('login')) throw Object.assign(new Error('Metadata lookup failed'), { httpStatus: 401 });
      if (params.has('retry')) throw Object.assign(new Error('Metadata lookup failed'), { httpStatus: 500 });
      if (params.has('trash')) throw new ViewMetadataError('in_trash');
      throw new ViewMetadataError('not_found');
    }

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

// Use the grid's actual click-to-edit handler, primary cell and clipping boundaries.
function GridCells() {
  const [store] = useState(() => createGridInteractionStore());
  const columns = fieldIds.map((fieldId) => ({
    type: GridColumnType.Field,
    fieldType: FieldType.RichText,
    fieldId,
    isPrimary: fieldId === 'title',
    width: 430,
    wrap: true,
  }));

  return (
    <GridInteractionContext.Provider
      value={{
        store,
        historyScopeId: rowId,
        restoreHistoryFocus: () => undefined,
        setActiveCell: store.setActiveCell,
        setHoverRowKey: store.setHoverRowKey,
      }}
    >
      <div
        className='flex'
        onMouseEnter={() => store.setHoverRowKey(rowId)}
        onMouseLeave={() => store.setHoverRowKey(undefined)}
      >
        {columns.map(({ fieldId, width }, index) => (
          <GridVirtualColumn
            key={fieldId}
            columns={columns}
            rowIndex={0}
            rowData={{ type: RenderRowType.Row, rowId }}
            column={{ key: fieldId, index, start: index * width, end: (index + 1) * width, size: width, lane: 0 }}
          />
        ))}
      </div>
    </GridInteractionContext.Provider>
  );
}

function CurrentRoute() {
  return <output hidden data-testid='current-route'>{useLocation().pathname}</output>;
}

createRoot(document.getElementById('root')!).render(
  <AppTheme>
    <MemoryRouter>
      {params.has('trash') && <CurrentRoute />}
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
              trashList: params.has('trash') ? [{ ...trash, view_id: 'missing' }] : [trash],
              getMentionUser,
            }}
          >
            <DatabaseContext.Provider value={context}>
              <main className='min-h-screen bg-surface-primary pt-10 text-text-primary'>
                <section className='mx-auto w-[860px]'>
                  {grid ? (
                    <GridCells />
                  ) : body === 'row' ? (
                    <RowBodyEditor rowId={rowId} />
                  ) : content ? (
                    <Editor
                      doc={content}
                      loadViewMeta={context.loadViewMeta}
                      navigateToView={context.navigateToView}
                      loadTrashViews={async () => {
                        if (params.has('deferTrash')) {
                          await new Promise<void>((resolve) =>
                            window.addEventListener('resolve-trash', () => resolve(), { once: true })
                          );
                        }

                        return params.has('trash') ? [{ ...trash, view_id: 'missing' }] : [];
                      }}
                      loadView={context.loadView}
                      workspaceId={workspaceId}
                      viewId={pageId}
                      readOnly={readOnly}
                      getMentionUser={getMentionUser}
                      eventEmitter={eventEmitter}
                    />
                  ) : (
                    <>
                      <RowTitle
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
                {params.has('permissions') && (
                  <>
                    <button className='sr-only' onClick={() => changePermission(container.view_id)}>Deny database</button>
                    <button className='sr-only' onClick={() => changePermission(cellTab.view_id)}>Deny tab</button>
                    <button className='sr-only' onClick={() => changePermission(undefined, 'pending')}>Hold access check</button>
                    <button className='sr-only' onClick={() => changePermission(undefined, 'failed')}>Fail access check</button>
                    <button className='sr-only' onClick={() => changePermission()}>Restore access</button>
                    <button
                      className='sr-only'
                      onClick={() => {
                        const stale = deniedId === container.view_id ? container : cellTab;

                        eventEmitter.emit(APP_EVENTS.VIEW_META_CHANGED, { ...stale, name: 'Stale title' });
                      }}
                    >Stale metadata</button>
                  </>
                )}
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
                {params.has('layouts') && (
                  <button
                    className='sr-only'
                    onClick={() => eventEmitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: 'layout-12' })}
                  >
                    Revoke
                  </button>
                )}
                {params.has('layouts') && (
                  <>
                    <button className='sr-only' onClick={() => eventEmitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: page.view_id })}>
                      Restrict parent
                    </button>
                    <button className='sr-only' onClick={() => eventEmitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: page.view_id })}>
                      Restore parent
                    </button>
                    <button className='sr-only' onClick={() => eventEmitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: 'layout-1' })}>
                      Restrict tab
                    </button>
                    <button className='sr-only' onClick={() => eventEmitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: 'layout-1' })}>
                      Restore tab
                    </button>
                    <button className='sr-only' onClick={() => eventEmitter.emit(APP_EVENTS.VIEW_META_CHANGED, { ...container, name: 'Roadmap' })}>
                      Rename database
                    </button>
                    <button className='sr-only' onClick={() => eventEmitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: container.view_id })}>
                      Restrict database
                    </button>
                  </>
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
