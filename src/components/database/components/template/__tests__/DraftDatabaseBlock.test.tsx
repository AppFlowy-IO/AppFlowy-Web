import { act, render, renderHook } from '@testing-library/react';
import { createEditor } from 'slate';
import { Slate, withReact } from 'slate-react';
import { v4 as uuid } from 'uuid';
import * as Y from 'yjs';

import { DatabaseContext, type DatabaseContextState } from '@/application/database-yjs/context';
import { createCloudRow, type CloudRowCreationIntent } from '@/application/database-yjs/creation/create-row';
import { databaseDocument } from '@/application/database-yjs/creation/row-template-graph-data';
import { useNewRowDispatch } from '@/application/database-yjs/dispatch/row';
import { createRelationField } from '@/application/database-yjs/fields/relation/utils';
import { initialDatabaseRow } from '@/application/database-yjs/row';
import { getRowKey } from '@/application/database-yjs/row_meta';
import templateInterop from '@/application/database-yjs/template/__tests__/fixtures/row_template_interop.json';
import { DraftDatabase } from '@/application/database-yjs/template/draft-database';
import { TemplateDraft } from '@/application/database-yjs/template/draft';
import { blankTemplateDatabase } from '@/application/database-yjs/template/draft-layout';
import { DatabaseRowTemplateStore } from '@/application/database-yjs/template/store';
import {
  BlockType,
  DatabaseViewLayout as Layout,
  YDatabase,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';
import { useCalendarDraft } from '@/components/database/fullcalendar/draft/useCalendarDraft';
import type { Database2Props } from '@/components/database/Database';

import { DraftDatabaseBlock } from '../DraftDatabaseBlock';

jest.unmock('lodash-es/isEqual');
jest.mock('@/components/main/app.hooks', () => ({
  useCurrentUser: () => undefined,
  useCurrentUserOptional: () => undefined,
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const mockGrid = jest.fn((_props: Database2Props) => null);
const mockEditor = jest.fn();
const mockLoader = jest.fn();

jest.mock('@/components/database', () => ({ Database: (props: Database2Props) => mockGrid(props) }));
jest.mock('@/components/editor/EditorContext', () => ({ useEditorContext: () => mockEditor() }));
jest.mock('@/components/editor/components/blocks/database/hooks/useDocumentLoader', () => ({
  useDocumentLoader: () => mockLoader(),
}));
jest.mock('@/components/editor/components/blocks/database/hooks/useEmbeddedDatabasePermissions', () => ({
  EmbeddedDatabasePermissionsResolver: ({ children }: { children: (p: object, s: object) => unknown }) =>
    children({ canWrite: true, readOnly: false }, { settled: true, canRead: true }),
}));
jest.mock('@/application/database-yjs/creation/create-row', () => ({
  ...jest.requireActual('@/application/database-yjs/creation/create-row'),
  createCloudRow: jest.fn(),
}));

function grid(name: string) {
  const archive = blankTemplateDatabase(Layout.Grid, name);
  const doc = databaseDocument(
    archive,
    archive.views,
    archive.database_id,
    new Map(archive.rows.map((row) => [String(row.id), String(row.id)]))
  ) as YDoc;
  const database = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;

  return { doc, database, id: archive.database_id, viewId: archive.views[0].id, row: String(archive.rows[0].id) };
}

test('New in a linked draft loads a legacy body and writes the reciprocal relation on the live target', async () => {
  const source = grid('Reviews');
  const projects = grid('Projects');
  const project = new Y.Doc({ guid: projects.row }) as YDoc;

  initialDatabaseRow(projects.row, projects.id, project);
  source.database.get(YjsDatabaseKey.fields).set(
    'project',
    createRelationField('project', {
      database_id: projects.id,
      is_two_way: true,
      reciprocal_field_id: 'reviews',
    })
  );
  projects.database.get(YjsDatabaseKey.fields).set('reviews', createRelationField('reviews'));
  const store = new DatabaseRowTemplateStore(source.database);
  const template = store.upsert({
    templateId: uuid(),
    docViewId: uuid(),
    name: 'Weekly review',
    isDocumentEmpty: false,
    embeddedDatabases: [],
    defaultCells: { project: { type: 'relation', value: [projects.row] } },
    createdAtMs: 1,
    updatedAtMs: 1,
  });

  store.setDefault(template.templateId);
  // This tab has a new identity. Its permission source's blank override belongs only to that source view.
  store.setViewDefault(source.viewId, '');
  const draft = new TemplateDraft(
    source.database,
    { ...template, templateId: uuid(), docViewId: uuid(), isDocumentEmpty: true },
    jest.fn()
  );
  const id = draft.addLink(source.doc, source.id, source.viewId, Layout.Grid, 'Linked reviews');
  const body = new Y.Doc({ guid: template.docViewId }) as YDoc;

  body.getMap(YjsEditorKey.data_section).set(YjsEditorKey.document, new Y.Map());
  const loadRowDocument = jest.fn(async () => body);
  const getViewIdFromDatabaseId = jest.fn(async () => projects.viewId);
  const context: DatabaseContextState = {
    databaseDoc: source.doc,
    databasePageId: source.viewId,
    activeViewId: source.viewId,
    readOnly: false,
    workspaceId: uuid(),
    rowMap: {},
    loadRowDocument,
    getViewIdFromDatabaseId,
    loadView: async () => projects.doc,
    createRow: async (key) =>
      key === getRowKey(projects.id, projects.row) ? project : (new Y.Doc({ guid: key }) as YDoc),
  };

  mockEditor.mockReturnValue(context);
  mockLoader.mockReturnValue({ doc: source.doc, loading: false });
  const block = render(
    <DatabaseContext.Provider value={context}>
      <Slate editor={withReact(createEditor())} initialValue={[{ children: [{ text: '' }] }]}>
        <DraftDatabaseBlock
          draft={draft}
          node={{ type: BlockType.GridBlock, blockId: uuid(), data: { view_id: id }, children: [] }}
          readOnly={false}
        />
      </Slate>
    </DatabaseContext.Provider>
  );

  // Exercise the real dispatch using only the services passed across the block boundary.
  const props = mockGrid.mock.calls[0][0];

  // Neither deleting a preview field nor opening an empty row may use these live services.
  expect(props.getViewIdFromDatabaseId).toBeUndefined();
  expect(props.loadRowDocument).toBeUndefined();
  const hook = renderHook(() => useNewRowDispatch(), {
    wrapper: ({ children }) => (
      <DatabaseContext.Provider
        value={{
          workspaceId: props.workspaceId,
          databaseDoc: props.doc,
          databasePageId: props.databasePageId,
          activeViewId: props.activeViewId,
          readOnly: !!props.readOnly,
          rowMap: props.initialRowMap ?? {},
          createRow: props.createRow,
          loadView: props.loadView,
          bindViewSync: props.bindViewSync,
          loadRowDocument: props.loadRowDocument,
          getViewIdFromDatabaseId: props.getViewIdFromDatabaseId,
        }}
      >
        {children}
      </DatabaseContext.Provider>
    ),
  });
  const preview = draft.preview(id)!;

  jest.mocked(createCloudRow).mockImplementationOnce(async (input: CloudRowCreationIntent) => {
    const intent = preview.linkedRowIntent(input);

    intent.assertCurrent();
    expect(intent.databaseDoc).toBe(source.doc);
    expect(intent.documentState).toBeInstanceOf(Uint8Array);
    return intent.rowId;
  });
  try {
    await act(async () => {
      await hook.result.current({});
    });
    expect(loadRowDocument).toHaveBeenCalledWith(template.docViewId, { maxAttempts: 1 });
    expect(getViewIdFromDatabaseId).toHaveBeenCalledWith(projects.id);
    const cells = project.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row).get(YjsDatabaseKey.cells);

    expect(cells.get('reviews')?.get(YjsDatabaseKey.data)?.toArray()).toEqual([
      jest.mocked(createCloudRow).mock.calls[0][0].rowId,
    ]);
  } finally {
    hook.unmount();
    block.unmount();
    draft.dispose();
    [body, source.doc, projects.doc, project].forEach((doc) => doc.destroy());
  }
});

test.each(['save', 'source restore'])('linked calendar slots use the current template on %s', async (action) => {
  jest.clearAllMocks();
  const archive = blankTemplateDatabase(Layout.Calendar, 'Releases');
  const id = archive.views[0].id;
  const title = String(archive.fields[0].id);
  const source = databaseDocument(archive, archive.views, archive.database_id, new Map()) as YDoc;
  const database = source.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
  const store = new DatabaseRowTemplateStore(database);
  const preview = new DraftDatabase(archive, uuid(), true, jest.fn());

  preview.setPermission(id, id);
  const release = preview.connectSource(source, id);
  const context: DatabaseContextState = {
    databaseDoc: preview.doc,
    databasePageId: id,
    activeViewId: id,
    readOnly: false,
    workspaceId: uuid(),
    rowMap: {},
    createRow: async (key) => new Y.Doc({ guid: key }) as YDoc,
  };
  const hook = renderHook(() => useCalendarDraft([], []), {
    wrapper: ({ children }) => <DatabaseContext.Provider value={context}>{children}</DatabaseContext.Provider>,
  });
  const selection = { start: new Date(2027, 0, 5), allDay: true };
  const template = store.upsert({
    templateId: uuid(),
    docViewId: uuid(),
    name: 'Release review',
    documentData: Array.from(Buffer.from(templateInterop.document_snapshot, 'base64')),
    isDocumentEmpty: false,
    embeddedDatabases: [],
    defaultCells: { [title]: { type: 'text', value: 'January release' } },
    createdAtMs: 1,
    updatedAtMs: 1,
  });

  try {
    store.setDefault(template.templateId);
    act(() => {
      hook.result.current.startDraft(selection);
    });
    expect(hook.result.current.event?.title).toBe('January release');
    act(() => {
      hook.result.current.discardDraft();
    });
    store.setViewDefault(id, '');
    act(() => {
      hook.result.current.startDraft(selection);
    });
    expect(hook.result.current.event?.title).toBe('');
    act(() => {
      hook.result.current.discardDraft();
    });
    store.setViewDefault(id, template.templateId);
    act(() => {
      hook.result.current.startDraft(selection);
    });
    expect(hook.result.current.event?.title).toBe('January release');
    if (action === 'source restore') {
      source.databaseRestoreId = uuid();
      await act(async () => {
        await expect(hook.result.current.finishDraft(true)).rejects.toThrow('Linked template source changed');
      });
      expect(createCloudRow).not.toHaveBeenCalled();
      return;
    }

    jest.mocked(createCloudRow).mockImplementationOnce(async (input) => {
      const intent = preview.linkedRowIntent(input);

      intent.assertCurrent();
      expect(intent.databaseDoc).toBe(source);
      expect(intent.template?.templateId).toBe(template.templateId);
      expect(intent.documentState).toBeInstanceOf(Uint8Array);
      return intent.rowId;
    });
    const draftId = hook.result.current.draft!.id;

    await act(async () => {
      expect(await hook.result.current.finishDraft(true)).toBe(draftId);
    });
    expect(createCloudRow).toHaveBeenCalledTimes(1);
  } finally {
    hook.unmount();
    release();
    preview.dispose();
    source.destroy();
  }
});
