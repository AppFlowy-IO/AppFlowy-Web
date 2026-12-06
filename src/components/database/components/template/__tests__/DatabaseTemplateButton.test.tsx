import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast } from 'sonner';
import * as Y from 'yjs';

import { assertAtomicCreationAvailable } from '@/application/atomic-creation';
import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { createCloudRow, type CloudRowCreationIntent } from '@/application/database-yjs/creation/create-row';
import { FieldType, RowMetaKey } from '@/application/database-yjs/database.type';
import { getMetaIdMap, getRowKey } from '@/application/database-yjs/row_meta';
import { DatabaseRowTemplateStore } from '@/application/database-yjs/template';
import templateInterop from '@/application/database-yjs/template/__tests__/fixtures/row_template_interop.json';
import { decodeTemplateDocumentSnapshot, encodeTemplateDocumentSnapshot } from '@/application/database-yjs/template/document';
import { getCachedProviderDoc } from '@/application/db';
import { createFirstBodyDraft } from '@/application/row-document/first-body-actions';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { ensureAtomicTemplateDocument } from '@/application/row-document/template-document';
import {
  DatabaseViewLayout,
  ViewIconType,
  ViewLayout,
  YDatabase,
  YDatabaseField,
  YDatabaseRow,
  YDatabaseView,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';
import { desktopReminderButton, FreshDesktopReminder } from '@/components/feature-prompts/__tests__/desktopReminder';
import { AFConfigContext } from '@/components/main/app.hooks';
import { getErrorMessage } from '@/utils/errors';

import { DatabaseTemplateButton } from '../DatabaseTemplateButton';

import type { ReactNode } from 'react';

jest.unmock('lodash-es/isEqual');
jest.mock('@/application/database-yjs/creation/create-row', () => ({
  ...jest.requireActual('@/application/database-yjs/creation/create-row'),
  createCloudRow: jest.fn(),
}));
jest.mock('@/application/atomic-creation', () => ({
  captureAtomicCreationOwner: jest.fn((_workspace: string, assertCurrent?: () => void) => ({ assertCurrent: () => assertCurrent?.() })),
  assertAtomicCreationAvailable: jest.fn(),
}));
jest.mock('@/application/row-document/template-document', () => ({
  ensureAtomicTemplateDocument: jest.fn(async () => undefined),
}));

const documentSnapshot = Array.from(Buffer.from(templateInterop.document_snapshot, 'base64'));

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
  },
}));

jest.mock('@/application/db', () => ({
  deleteCollabDB: jest.fn(),
  getCachedProviderDoc: jest.fn(),
  openCollabDB: jest.fn(async () => new Y.Doc()),
}));

jest.mock('@/components/database/components/header/DatabaseRowHeader', () => ({
  __esModule: true,
  default: ({ rowId, templateStyle }: { rowId: string; templateStyle?: boolean }) => (
    <div data-testid='mock-template-header' data-template-style={String(Boolean(templateStyle))}>
      {rowId}
    </div>
  ),
}));

let mockPendingDocumentMetaFlush: (() => void) | undefined;

jest.mock('@/components/database/components/database-row', () => {
  const React = jest.requireActual<typeof import('react')>('react');

  return {
    DatabaseRowProperties: ({ rowId, templateStyle }: { rowId: string; templateStyle?: boolean }) => (
      <div data-testid='mock-template-properties' data-template-style={String(Boolean(templateStyle))}>
        {rowId}
      </div>
    ),
    RowSubDocument: ({
      rowId,
      contentPadding,
      onRegisterPendingMetaFlush,
    }: {
      rowId: string;
      contentPadding?: string;
      onRegisterPendingMetaFlush?: (flush: (() => void) | null) => void;
    }) => {
      React.useEffect(() => {
        const flush = () => mockPendingDocumentMetaFlush?.();

        onRegisterPendingMetaFlush?.(flush);
        return () => onRegisterPendingMetaFlush?.(null);
      }, [onRegisterPendingMetaFlush]);

      return (
        <div data-testid='mock-template-document' data-content-padding={contentPadding}>
          {rowId}
        </div>
      );
    },
  };
});

const databaseId = 'database-id';
const databaseDocId = '40000000-0000-4000-8000-000000000004';
const viewId = 'grid-view';
const nameFieldId = 'name-field';

function setup() {
  const databaseDoc = new Y.Doc({ guid: databaseDocId }) as YDoc;
  const database = new Y.Map() as YDatabase;
  const fields = new Y.Map<YDatabaseField>();
  const nameField = new Y.Map() as YDatabaseField;
  const views = new Y.Map<YDatabaseView>();
  const view = new Y.Map() as YDatabaseView;

  nameField.set(YjsDatabaseKey.id, nameFieldId);
  nameField.set(YjsDatabaseKey.name, 'Name');
  nameField.set(YjsDatabaseKey.type, FieldType.RichText);
  nameField.set(YjsDatabaseKey.is_primary, true);
  fields.set(nameFieldId, nameField);
  view.set(YjsDatabaseKey.name, 'Tasks');
  view.set(YjsDatabaseKey.layout, DatabaseViewLayout.Grid);
  view.set(YjsDatabaseKey.row_orders, new Y.Array());
  view.set(YjsDatabaseKey.filters, new Y.Array());
  view.set(YjsDatabaseKey.layout_settings, new Y.Map());
  views.set(viewId, view);
  database.set(YjsDatabaseKey.id, databaseId);
  database.set(YjsDatabaseKey.fields, fields);
  database.set(YjsDatabaseKey.views, views);
  database.set(YjsDatabaseKey.metas, new Y.Map());
  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);

  const rows = new Map<string, YDoc>();
  const createRow = jest.fn(async (key: string) => {
    const existing = rows.get(key);

    if (existing) return existing;
    const row = new Y.Doc({ guid: key }) as YDoc;

    rows.set(key, row);
    return row;
  });
  const createRowDocument = jest.fn(async () => new Uint8Array([1]));
  const updatePage = jest.fn(async () => undefined);
  const navigateToRow = jest.fn();
  const context: DatabaseContextState = {
    readOnly: false,
    databaseDoc,
    databasePageId: viewId,
    activeViewId: viewId,
    rowMap: {},
    workspaceId: 'workspace-id',
    createRow,
    createRowDocument,
    checkIfRowDocumentExists: jest.fn(async () => false),
    updatePage,
    navigateToRow,
  };
  const commitRow = async (intent: CloudRowCreationIntent) => {
    intent.assertCurrent();
    const rowDoc = await intent.registerRow();

    Y.applyUpdate(rowDoc, Y.encodeStateAsUpdate(intent.rowDoc));
    if (!intent.isTemplateSource) databaseDoc.transact(() => {
      const orders = view.get(YjsDatabaseKey.row_orders);
      const position = intent.position;
      const index =
        position.kind === 'after'
          ? orders.toArray().findIndex((order) => order.id === position.row_id) + 1
          : position.kind === 'end'
          ? orders.length
          : 0;

      orders.insert(index, [{ id: intent.rowId, height: 36 }]);
    }, 'remote');
    return intent.rowId;
  };

  jest.mocked(createCloudRow).mockImplementation(commitRow);

  const Wrapper = ({ children }: { children: ReactNode }) => (
    <AFConfigContext.Provider
      value={{ isAuthenticated: true, updateCurrentUser: async () => undefined, openLoginModal: () => undefined }}
    >
      <DatabaseContext.Provider value={context}>{children}</DatabaseContext.Provider>
    </AFConfigContext.Provider>
  );

  return { Wrapper, context, database, view, rows, createRow, createRowDocument, updatePage, navigateToRow, commitRow };
}

describe('DatabaseTemplateButton', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(createCloudRow).mockReset();
    jest.mocked(getCachedProviderDoc).mockReset();
    mockPendingDocumentMetaFlush = undefined;
  });

  async function openMenu() {
    fireEvent.keyDown(screen.getByTestId('database-template-menu-trigger'), { key: 'ArrowDown' });
    await screen.findByTestId('database-template-menu');
  }

  async function openTemplateActions(templateId: string) {
    await openMenu();
    const trigger = screen.getByTestId(`database-template-actions-${templateId}`);

    fireEvent.focus(trigger);
    fireEvent.keyDown(trigger, { key: 'ArrowRight' });
  }

  it('uses the 24px compact controls requested by the Gallery action bar', () => {
    const { Wrapper } = setup();

    render(<DatabaseTemplateButton compact />, { wrapper: Wrapper });

    expect(screen.getByTestId('database-template-split-button').className).toContain('h-6');
    expect(screen.getByTestId('database-new-row-button').className).toContain('h-6');
    expect(screen.getByTestId('database-template-menu-trigger').className).toContain('h-6');
    expect(screen.getByTestId('database-template-menu-trigger').className).toContain('w-6');
  });

  it('creates a hidden template and opens its editor after atomic document initialization', async () => {
    const { Wrapper, context, database, view, rows, createRowDocument } = setup();
    const loadViewMeta = jest.fn().mockRejectedValue(new Error('new templates must not need a view lookup'));

    context.loadViewMeta = loadViewMeta;

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openMenu();

    const menu = screen.getByTestId('database-template-menu');

    expect(menu.className).toContain('w-[300px]');
    expect(menu.className).toContain('p-[6px]');
    expect(menu.className).toContain('shadow-[var(--shadows-sm)]');
    expect(screen.getByTestId('database-template-split-button').className).toContain('h-7');
    expect((await screen.findByText('Templates for Tasks')).className).toContain('leading-[14px]');
    expect(screen.getByText('No templates yet').className).toContain('leading-4');
    expect(screen.getByTestId('database-template-create-icon')).toBeTruthy();
    expect(screen.queryByTestId('database-template-document-icon')).toBeNull();
    expect(screen.getByTestId('database-template-create').className).toContain('text-text-action');
    fireEvent.click(screen.getByTestId('database-template-create'));

    const editor = await screen.findByTestId('database-template-editor');
    const editorPaper = editor.closest('.MuiDialog-paper') as HTMLElement;

    expect(editorPaper).toBeTruthy();
    expect(editorPaper.className).toContain('h-[70vh]');
    expect(editorPaper.className).toContain('w-[70vw]');
    expect(editorPaper.className).toContain('!rounded-[16px]');
    expect(screen.getByTestId('database-template-editor-banner').textContent).toBe("You're editing a template in Tasks");
    expect(screen.getByTestId('mock-template-header').getAttribute('data-template-style')).toBe('true');
    expect(screen.getByTestId('mock-template-properties').getAttribute('data-template-style')).toBe('true');
    expect(screen.getByTestId('mock-template-document').getAttribute('data-content-padding')).toBe('template');
    const state = new DatabaseRowTemplateStore(database).read();

    expect(state.templates).toHaveLength(1);
    expect(state.templates[0].name).toBe('New template');
    expect(rows.has(getRowKey(databaseDocId, state.templates[0].templateId))).toBe(true);
    expect(view.get(YjsDatabaseKey.row_orders)).toHaveLength(0);
    expect(createRowDocument).not.toHaveBeenCalled();
    expect(ensureAtomicTemplateDocument).toHaveBeenCalledWith(expect.objectContaining({
      documentId: state.templates[0].docViewId,
      source: { database_id: databaseId, database_view_id: viewId, row_id: state.templates[0].templateId },
    }));
    expect(loadViewMeta).not.toHaveBeenCalled();
  });

  it('rejects offline template creation before creating registry or hidden Row state', async () => {
    const { Wrapper, database, createRow } = setup();

    jest.mocked(assertAtomicCreationAvailable).mockImplementationOnce(() => { throw new Error('offline'); });
    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openMenu();
    fireEvent.click(screen.getByTestId('database-template-create'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(new DatabaseRowTemplateStore(database).read().templates).toHaveLength(0);
    expect(createRow).not.toHaveBeenCalled();
    expect(ensureAtomicTemplateDocument).not.toHaveBeenCalled();
  });

  it('keeps block tools unavailable until the template document is initialized', async () => {
    const { Wrapper } = setup();
    let ready!: () => void;

    jest.mocked(ensureAtomicTemplateDocument).mockImplementationOnce(() => new Promise<void>((resolve) => { ready = resolve; }));
    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openMenu();
    fireEvent.click(screen.getByTestId('database-template-create'));
    await waitFor(() => expect(ensureAtomicTemplateDocument).toHaveBeenCalled());
    expect(screen.queryByTestId('database-template-editor')).toBeNull();
    await act(async () => ready());
    expect(await screen.findByTestId('database-template-editor')).not.toBeNull();
  });

  it('does not initialize a template body after the creating component unmounts', async () => {
    const { Wrapper, createRow } = setup();
    let ready!: (doc: YDoc) => void;

    createRow.mockImplementationOnce(() => new Promise<YDoc>((resolve) => { ready = resolve; }));
    const mounted = render(<DatabaseTemplateButton />, { wrapper: Wrapper });

    await openMenu();
    fireEvent.click(screen.getByTestId('database-template-create'));
    await waitFor(() => expect(createRow).toHaveBeenCalled());
    mounted.unmount();
    const row = new Y.Doc() as YDoc;

    await act(async () => ready(row));
    expect(ensureAtomicTemplateDocument).not.toHaveBeenCalled();
    expect(row.getMap('data').size).toBe(0);
    row.destroy();
  });

  it('subscribes to template schema changes only while template UI is active', async () => {
    const { Wrapper, database } = setup();
    const fields = database.get(YjsDatabaseKey.fields);
    const observeFields = jest.spyOn(fields, 'observeDeep');
    const unobserveFields = jest.spyOn(fields, 'unobserveDeep');

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    expect(observeFields).not.toHaveBeenCalled();

    await openMenu();
    await waitFor(() => expect(observeFields).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(screen.getByTestId('database-template-menu'), { key: 'Escape' });

    await waitFor(() => expect(screen.queryByTestId('database-template-menu')).toBeNull());
    expect(unobserveFields).toHaveBeenCalledTimes(1);

    observeFields.mockRestore();
    unobserveFields.mockRestore();
  });

  it('flushes pending row metadata when the template editor unmounts', async () => {
    const { Wrapper, database, rows } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const template = store.upsert({
      templateId: 'flush-on-unmount',
      name: 'Original',
      docViewId: rowDocumentIdFromRowId('flush-on-unmount'),
      isDocumentEmpty: true,
      embeddedDatabases: [],
      defaultCells: { [nameFieldId]: { type: 'text', value: 'Original' } },
      createdAtMs: 1,
      updatedAtMs: 1,
    });
    const rendered = render(<DatabaseTemplateButton />, { wrapper: Wrapper });

    await openTemplateActions(template.templateId);
    fireEvent.click(await screen.findByText('Edit'));
    await screen.findByTestId('database-template-editor');

    const rowDoc = rows.get(getRowKey(databaseDocId, template.templateId)) as YDoc;
    const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

    act(() => {
      row.get(YjsDatabaseKey.cells).get(nameFieldId)?.set(YjsDatabaseKey.data, 'Saved during cleanup');
    });
    rendered.unmount();

    expect(store.read().templates[0].name).toBe('Saved during cleanup');
  });

  it('flushes pending document metadata before taking the final template snapshot', async () => {
    const { Wrapper, database, rows } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const template = store.upsert({
      templateId: 'flush-document-meta-on-close',
      name: 'Document metadata',
      docViewId: rowDocumentIdFromRowId('flush-document-meta-on-close'),
      isDocumentEmpty: true,
      embeddedDatabases: [],
      defaultCells: { [nameFieldId]: { type: 'text', value: 'Document metadata' } },
      createdAtMs: 1,
      updatedAtMs: 1,
    });

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openTemplateActions(template.templateId);
    fireEvent.click(await screen.findByText('Edit'));
    await screen.findByTestId('database-template-editor');
    const rowDoc = rows.get(getRowKey(databaseDocId, template.templateId)) as YDoc;
    const meta = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.meta) as Y.Map<unknown>;
    const isDocumentEmptyId = getMetaIdMap(template.templateId).get(RowMetaKey.IsDocumentEmpty) as string;

    mockPendingDocumentMetaFlush = () => {
      rowDoc.transact(() => meta.set(isDocumentEmptyId, false));
    };

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Edit database template' }), { key: 'Escape' });

    expect(store.read().templates[0].isDocumentEmpty).toBe(false);
  });

  it.each([
    ['paragraph', '', true],
    ['paragraph', 'authored content', false],
    ['paragraph', ' ', false],
    ['heading', '', false],
    ['todo_list', '', false],
    ['callout', '', false],
  ] as const)('saves template content emptiness for %s with text %j', async (type, text, empty) => {
    const { Wrapper, database, rows } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const templateId = '11111111-1111-4111-8111-111111111111';
    const docViewId = rowDocumentIdFromRowId(templateId);
    const body = createFirstBodyDraft(docViewId);
    const document = body.getMap(YjsEditorKey.data_section).get('document');
    const texts = document.get('meta').get('text_map') as Y.Map<Y.Text>;
    const blocks = document.get('blocks') as Y.Map<Y.Map<unknown>>;

    Array.from(texts.values())[0].insert(0, text);
    for (const [id, block] of blocks) {
      if (id !== document.get('page_id')) block.set('ty', type);
    }

    jest.mocked(getCachedProviderDoc).mockReturnValue(body);
    store.upsert({ templateId, name: 'Properties only', docViewId, isDocumentEmpty: true,
      embeddedDatabases: [], defaultCells: {}, createdAtMs: 1, updatedAtMs: 1 });
    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openTemplateActions(templateId);
    fireEvent.click(await screen.findByText('Edit'));
    await screen.findByTestId('database-template-editor');
    const row = rows.get(getRowKey(databaseDocId, templateId))!;
    const meta = row.getMap(YjsEditorKey.data_section).get(YjsEditorKey.meta) as Y.Map<unknown>;

    act(() => { meta.set(getMetaIdMap(templateId).get(RowMetaKey.IsDocumentEmpty)!, false); });
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Edit database template' }), { key: 'Escape' });
    expect(store.read().templates[0].isDocumentEmpty).toBe(empty);
    body.destroy();
  });

  it('does not rewrite database template metadata for document-body changes', async () => {
    const { Wrapper, database, rows } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const template = store.upsert({
      templateId: 'narrow-observer',
      name: 'Narrow observer',
      docViewId: rowDocumentIdFromRowId('narrow-observer'),
      isDocumentEmpty: true,
      embeddedDatabases: [],
      defaultCells: { [nameFieldId]: { type: 'text', value: 'Narrow observer' } },
      createdAtMs: 1,
      updatedAtMs: 1,
    });
    const upsertTemplate = jest.spyOn(DatabaseRowTemplateStore.prototype, 'upsert');

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openTemplateActions(template.templateId);
    fireEvent.click(await screen.findByText('Edit'));
    await screen.findByTestId('database-template-editor');
    upsertTemplate.mockClear();

    const rowDoc = rows.get(getRowKey(databaseDocId, template.templateId)) as YDoc;
    const root = rowDoc.getMap(YjsEditorKey.data_section);

    act(() => {
      const document = new Y.Map<unknown>();

      root.set(YjsEditorKey.document, document);
      document.set('body-change', 'content');
    });
    await new Promise((resolve) => window.setTimeout(resolve, 300));
    expect(upsertTemplate).not.toHaveBeenCalled();

    const row = root.get(YjsEditorKey.database_row) as YDatabaseRow;

    act(() => {
      row.get(YjsDatabaseKey.cells).get(nameFieldId)?.set(YjsDatabaseKey.data, 'Relevant row change');
    });
    await waitFor(() => expect(upsertTemplate).toHaveBeenCalledTimes(1));
    upsertTemplate.mockRestore();
  });

  it('uses the configured default when the main New half is clicked', async () => {
    const { Wrapper, database, view, rows, navigateToRow } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const template = store.upsert({
      templateId: '50000000-0000-4000-8000-000000000005',
      name: 'Default issue',
      docViewId: '60000000-0000-4000-8000-000000000006',
      isDocumentEmpty: true,
      embeddedDatabases: [],
      defaultCells: { [nameFieldId]: { type: 'text', value: 'From default' } },
      createdAtMs: 1,
      updatedAtMs: 1,
    });

    store.setDefault(template.templateId);
    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    fireEvent.click(screen.getByTestId('database-new-row-button'));

    await waitFor(() => expect(view.get(YjsDatabaseKey.row_orders)).toHaveLength(1));
    const rowId = view.get(YjsDatabaseKey.row_orders).get(0).id;
    const rowDoc = rows.get(getRowKey(databaseDocId, rowId)) as YDoc;
    const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

    expect(row.get(YjsDatabaseKey.cells).get(nameFieldId)?.get(YjsDatabaseKey.data)).toBe('From default');
    expect(createCloudRow).toHaveBeenCalledTimes(1);
    expect(createCloudRow).toHaveBeenCalledWith(
      expect.objectContaining({ template: expect.objectContaining({ templateId: template.templateId }) })
    );
    expect(navigateToRow).toHaveBeenCalledWith(rowId);
  });

  it('offers an explicit empty row after a missing default template without changing that default', async () => {
    const { Wrapper, context, database, view, rows, navigateToRow } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const template = store.upsert({
      templateId: '50000000-0000-4000-8000-000000000005',
      name: 'Unavailable default',
      docViewId: '60000000-0000-4000-8000-000000000006',
      isDocumentEmpty: false,
      embeddedDatabases: [],
      defaultCells: { [nameFieldId]: { type: 'text', value: 'From default' } },
      createdAtMs: 1,
      updatedAtMs: 1,
    });

    store.setDefault(template.templateId);
    const before = store.read();
    const loadRowDocument = jest.fn().mockRejectedValue({ code: -2, message: 'Collab not found' });

    context.loadRowDocument = loadRowDocument;
    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    fireEvent.click(screen.getByTestId('database-new-row-button'));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      'The selected row template content is unavailable. Choose Empty row to create without a template.'
    ));
    expect(createCloudRow).not.toHaveBeenCalled();
    expect(view.get(YjsDatabaseKey.row_orders)).toHaveLength(0);
    expect(navigateToRow).not.toHaveBeenCalled();
    expect(store.read()).toEqual(before);

    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Empty row' }));
    await waitFor(() => expect(view.get(YjsDatabaseKey.row_orders)).toHaveLength(1));

    const rowId = view.get(YjsDatabaseKey.row_orders).get(0).id;
    const rowDoc = rows.get(getRowKey(databaseDocId, rowId)) as YDoc;
    const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

    expect(row.get(YjsDatabaseKey.cells).get(nameFieldId)).toBeUndefined();
    expect(createCloudRow).toHaveBeenCalledTimes(1);
    expect(jest.mocked(createCloudRow).mock.calls[0][0].template).toBeUndefined();
    expect(loadRowDocument).toHaveBeenCalledTimes(1);
    expect(loadRowDocument).toHaveBeenCalledWith(template.docViewId, { maxAttempts: 1 });
    expect(store.read()).toEqual(before);
    expect(navigateToRow).toHaveBeenCalledWith(rowId);
  });

  it('syncs the template name and emoji to its orphan view when the editor closes', async () => {
    const { Wrapper, context, database, rows, updatePage } = setup();

    context.loadViewMeta = jest.fn(async (documentViewId) => ({
      view_id: documentViewId,
      name: 'New template',
      icon: null,
      layout: ViewLayout.Document,
      extra: {
        row_document: {
          source: {
            database_id: databaseId,
            database_view_id: viewId,
            row_id: 'template-row',
          },
        },
      },
      children: [],
      is_published: false,
      is_private: false,
    }));

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openMenu();
    fireEvent.click(screen.getByTestId('database-template-create'));

    await screen.findByTestId('database-template-editor');
    const template = new DatabaseRowTemplateStore(database).read().templates[0];
    const rowDoc = rows.get(getRowKey(databaseDocId, template.templateId)) as YDoc;
    const meta = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.meta) as Y.Map<unknown>;
    const iconId = getMetaIdMap(template.templateId).get(RowMetaKey.IconId) as string;

    meta.set(iconId, '🐞');
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Edit database template' }), { key: 'Escape' });

    await waitFor(() =>
      expect(updatePage).toHaveBeenCalledWith(rowDocumentIdFromRowId(template.templateId), {
        name: 'New template',
        icon: { ty: ViewIconType.Emoji, value: '🐞' },
        extra: {
          row_document: {
            source: {
              database_id: databaseId,
              database_view_id: viewId,
              row_id: 'template-row',
            },
          },
          cover: undefined,
          database_row_template: true,
          database_view_id: viewId,
          template_id: template.templateId,
        },
      })
    );
  });

  it('creates a row immediately when a template item is selected', async () => {
    const { Wrapper, database, view, rows, navigateToRow } = setup();
    const template = new DatabaseRowTemplateStore(database).upsert({
      templateId: '55000000-0000-4000-8000-000000000005',
      name: 'Bug report',
      docViewId: '65000000-0000-4000-8000-000000000006',
      isDocumentEmpty: true,
      embeddedDatabases: [],
      defaultCells: { [nameFieldId]: { type: 'text', value: 'From selected template' } },
      createdAtMs: 1,
      updatedAtMs: 1,
    });

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openMenu();
    const templateRow = screen.getByTestId(`database-template-row-${template.templateId}`);
    const templateButton = screen.getByTestId(`database-template-${template.templateId}`);
    const actionsButton = screen.getByTestId(`database-template-actions-${template.templateId}`);

    expect(templateRow.contains(templateButton)).toBe(true);
    expect(templateRow.contains(actionsButton)).toBe(true);
    expect(screen.getByTestId('database-template-drag-handle')).toBeTruthy();
    expect(templateRow.querySelector('[data-testid="database-template-document-icon"]')).toBeTruthy();
    expect(screen.getByTestId('database-template-create-icon')).toBeTruthy();
    fireEvent.click(templateButton);

    await waitFor(() => expect(view.get(YjsDatabaseKey.row_orders)).toHaveLength(1));
    const rowId = view.get(YjsDatabaseKey.row_orders).get(0).id;
    const row = rows
      .get(getRowKey(databaseDocId, rowId))
      ?.getMap(YjsEditorKey.data_section)
      .get(YjsEditorKey.database_row) as YDatabaseRow;

    expect(row.get(YjsDatabaseKey.cells).get(nameFieldId)?.get(YjsDatabaseKey.data)).toBe('From selected template');
    expect(createCloudRow).toHaveBeenCalledTimes(1);
    expect(createCloudRow).toHaveBeenCalledWith(
      expect.objectContaining({ template: expect.objectContaining({ templateId: template.templateId }) })
    );
    expect(navigateToRow).toHaveBeenCalledWith(rowId);
  });

  it('sets defaults, duplicates next to the source, reorders, and deletes templates', async () => {
    const { Wrapper, database } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const base = {
      docViewId: 'document',
      isDocumentEmpty: true,
      embeddedDatabases: [],
      defaultCells: {},
      createdAtMs: 1,
      updatedAtMs: 1,
    };
    const first = store.upsert({ ...base, templateId: 'first', name: 'First' });
    const second = store.upsert({ ...base, templateId: 'second', name: 'Second' });

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openTemplateActions(first.templateId);
    const actionMenu = screen
      .getByTestId(`database-template-edit-${first.templateId}`)
      .closest('[data-slot="dropdown-menu-sub-content"]') as HTMLElement;

    expect(within(actionMenu).getAllByRole('menuitem')).toHaveLength(4);
    expect(within(actionMenu).getByTestId('database-template-edit-icon')).toBeTruthy();
    expect(within(actionMenu).getByTestId('database-template-duplicate-icon')).toBeTruthy();
    expect(within(actionMenu).getByTestId('database-template-default-icon').getAttribute('data-icon-style')).toBe(
      'outlined'
    );
    const deleteAction = within(actionMenu).getByTestId(`database-template-delete-${first.templateId}`);

    expect(within(deleteAction).getByTestId('database-template-delete-icon')).toBeTruthy();
    expect(deleteAction.className).toContain('hover:text-text-error');
    expect(actionMenu.className).toContain('max-w-[200px]');
    expect(actionMenu.className).toContain('p-[6px]');
    fireEvent.click(await screen.findByText('Set as default'));

    expect(store.read().defaultTemplateId).toBe(first.templateId);

    await openTemplateActions(first.templateId);
    expect(await screen.findByText('Clear default')).toBeTruthy();
    expect(screen.getByTestId('database-template-default-icon').getAttribute('data-icon-style')).toBe('filled');
    fireEvent.keyDown(screen.getByTestId(`database-template-actions-${first.templateId}`), { key: 'Escape' });

    await openTemplateActions(first.templateId);
    fireEvent.click(await screen.findByText('Duplicate'));
    await waitFor(() => expect(store.read().templates).toHaveLength(3));

    const afterDuplicate = store.read().templates;
    const copy = afterDuplicate[1];

    expect(afterDuplicate.map((template) => template.name)).toEqual(['First', 'First (Copy)', 'Second']);

    await openMenu();
    const secondDragHandle = screen.getByRole('button', { name: 'Reorder Second' });

    fireEvent.keyDown(secondDragHandle, { key: 'ArrowUp' });
    expect(store.read().templates.map((template) => template.templateId)).toEqual([
      first.templateId,
      second.templateId,
      copy.templateId,
    ]);

    await openTemplateActions(copy.templateId);
    expect(screen.queryByText('Move up')).toBeNull();
    expect(screen.queryByText('Move down')).toBeNull();
    fireEvent.click(await screen.findByText('Delete'));
    expect(store.read().templates).toHaveLength(3);
    const deleteDialog = screen.getByTestId('database-template-delete-dialog');
    const deleteConfirm = await screen.findByTestId('database-template-delete-confirm');

    expect(deleteDialog.className).toContain('MuiDialog-root');
    expect(within(deleteDialog).getByRole('dialog')).toBeTruthy();
    expect(within(deleteDialog).getByText(`Are you sure you want to delete "${copy.name}"?`)).toBeTruthy();
    // NormalModal's footer uses the design-system Button; `danger` maps to the
    // destructive variant's error fill.
    expect(deleteConfirm.className).toContain('bg-fill-error-thick');
    fireEvent.click(deleteConfirm);
    expect(store.read().templates.map((template) => template.templateId)).toEqual([first.templateId, second.templateId]);
    expect(store.read().defaultTemplateId).toBe(first.templateId);
  });

  it.each([
    ['Duplicate', 'live grid'], ['Edit', 'saved grid'], ['Duplicate', 'text'],
  ] as const)('checks the legacy %s action for a %s template before registering any row', async (action, content) => {
    const { Wrapper, context, database, createRow } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const doc = new Y.Doc() as YDoc;

    Y.applyUpdate(doc, Buffer.from(decodeTemplateDocumentSnapshot(documentSnapshot)!.encodedState, 'base64'));
    const blocks = doc.getMap('data').get('document').get('blocks') as Y.Map<Y.Map<unknown>>;

    if (content !== 'text') {
      blocks.get('paragraph')!.set('ty', 'grid');
      blocks.get('paragraph')!.set('data', JSON.stringify({ view_id: 'source-grid', database_id: 'projects' }));
    }

    const template = store.upsert({
      templateId: '85000000-0000-4000-8000-000000000005', name: 'Legacy template',
      docViewId: '86000000-0000-4000-8000-000000000006', isDocumentEmpty: false,
      documentData: content === 'saved grid' ? encodeTemplateDocumentSnapshot(doc) : undefined,
      embeddedDatabases: [], defaultCells: {}, createdAtMs: 1, updatedAtMs: 1,
    });

    context.loadRowDocument = jest.fn(async () => doc);
    context.duplicateRowDocument = jest.fn(async () => undefined);
    const ui = render(<FreshDesktopReminder><DatabaseTemplateButton /></FreshDesktopReminder>, { wrapper: Wrapper });
    const start = async () => {
      await openTemplateActions(template.templateId);
      fireEvent.click(await screen.findByText(action));
    };

    try {
      await start();
      if (content !== 'text') {
        fireEvent.click(await desktopReminderButton('cancel'));
        expect(createRow).not.toHaveBeenCalled();
        expect(context.duplicateRowDocument).not.toHaveBeenCalled();
        expect(store.read().templates).toEqual([template]);
        expect(toast.error).not.toHaveBeenCalled();
        await start();
        fireEvent.click(await desktopReminderButton('continue'));
      }

      await waitFor(() => expect(context.duplicateRowDocument).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole('dialog', { name: /update appflowy desktop/i })).toBeNull();
    } finally {
      ui.unmount();
      doc.destroy();
    }
  });

  it('duplicates a native database archive through the atomic graph SDK', async () => {
    const { Wrapper, context, database, rows, createRowDocument } = setup();
    const secondaryFieldId = 'secondary-title';
    const secondaryField = new Y.Map() as YDatabaseField;

    secondaryField.set(YjsDatabaseKey.id, secondaryFieldId);
    secondaryField.set(YjsDatabaseKey.name, 'Name');
    secondaryField.set(YjsDatabaseKey.type, FieldType.RichText);
    database.get(YjsDatabaseKey.fields).set(secondaryFieldId, secondaryField);
    const store = new DatabaseRowTemplateStore(database);
    const source = store.upsert({
      templateId: 'non-empty-template',
      name: 'Database template',
      docViewId: 'non-empty-template-document',
      documentData: documentSnapshot,
      isDocumentEmpty: false,
      embeddedDatabases: [
        {
          sourceViewId: 'inline-grid',
          sourceDatabaseId: 'inline-database',
          layoutType: 0,
          name: 'Grid',
          rawData: '{"database_id":"inline-database"}',
          isLinked: false,
        },
      ],
      defaultCells: {
        [nameFieldId]: { type: 'text', value: 'Database template' },
        [secondaryFieldId]: { type: 'text', value: 'Preserved secondary title' },
      },
      createdAtMs: 1,
      updatedAtMs: 1,
    });
    const sourceDocument = new Y.Doc({ guid: source.docViewId }) as YDoc;

    sourceDocument.getMap(YjsEditorKey.data_section).set(YjsEditorKey.document, new Y.Map());
    sourceDocument.getMap(YjsEditorKey.data_section).set('copy-marker', 'preserved');
    context.loadRowDocument = jest.fn(async () => sourceDocument);
    context.duplicateRowDocument = jest.fn(async (_databaseId, sourceId, targetId, state, prepareSource) => {
      expect(sourceId).toBe(source.templateId);
      expect(targetId).not.toBe(source.templateId);
      expect(state).toEqual(expect.any(String));
      await prepareSource?.();
    });

    const rendered = render(<FreshDesktopReminder><DatabaseTemplateButton /></FreshDesktopReminder>, { wrapper: Wrapper });

    await openTemplateActions(source.templateId);
    fireEvent.click(await screen.findByText('Duplicate'));
    fireEvent.click(await desktopReminderButton('cancel'));
    expect(store.read().templates).toEqual([source]);
    expect(createCloudRow).not.toHaveBeenCalled();
    expect(context.createRow).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();

    await openTemplateActions(source.templateId);
    fireEvent.click(await screen.findByText('Duplicate'));
    fireEvent.click(await desktopReminderButton('continue'));

    await waitFor(() => expect(store.read().templates).toHaveLength(2));
    const duplicate = store.read().templates[1];

    expect(duplicate).toEqual(
      expect.objectContaining({
        name: 'Database template (Copy)',
        isDocumentEmpty: false,
        docViewId: rowDocumentIdFromRowId(duplicate.templateId),
        documentData: undefined,
        embeddedDatabases: [],
      })
    );
    expect(context.duplicateRowDocument).not.toHaveBeenCalled();
    expect(createCloudRow).toHaveBeenCalledWith(expect.objectContaining({
      isTemplateSource: true, rowId: duplicate.templateId,
      template: expect.objectContaining({ embeddedDatabases: source.embeddedDatabases }),
    }));
    expect(createRowDocument).not.toHaveBeenCalled();
    expect(rows.has(getRowKey(databaseDocId, source.templateId))).toBe(false);
    expect(rows.has(getRowKey(databaseDocId, duplicate.templateId))).toBe(true);

    await openTemplateActions(duplicate.templateId);
    fireEvent.click(await screen.findByText('Edit'));
    await screen.findByTestId('database-template-editor');
    const copiedRowDoc = rows.get(getRowKey(databaseDocId, duplicate.templateId)) as YDoc;
    const iconId = getMetaIdMap(duplicate.templateId).get(RowMetaKey.IconId) as string;

    act(() => {
      copiedRowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.meta).set(iconId, '🐛');
    });
    rendered.unmount();

    const savedCopy = store.read().templates.find((template) => template.templateId === duplicate.templateId);
    const savedSource = store.read().templates.find((template) => template.templateId === source.templateId);

    expect(savedCopy?.name).toBe('Database template (Copy)');
    expect(savedCopy?.defaultCells[nameFieldId]).toEqual({ type: 'text', value: 'Database template (Copy)' });
    expect(savedCopy?.icon).toBe('🐛');
    expect(savedSource?.name).toBe('Database template');
    expect(savedSource?.defaultCells[nameFieldId]).toEqual({ type: 'text', value: 'Database template' });
    expect(savedCopy?.defaultCells[secondaryFieldId]).toEqual({ type: 'text', value: 'Preserved secondary title' });
    expect(savedSource?.defaultCells[secondaryFieldId]).toEqual({ type: 'text', value: 'Preserved secondary title' });
  });

  it('materializes Desktop snapshot metadata without publishing a visible row', async () => {
    const { Wrapper, context, database } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const template = store.upsert({
      templateId: 'desktop-template',
      name: 'Desktop template',
      docViewId: 'desktop-document',
      documentData: documentSnapshot,
      isDocumentEmpty: true,
      embeddedDatabases: [
        {
          sourceViewId: 'snapshot-view',
          sourceDatabaseId: 'snapshot-database',
          layoutType: 0,
          name: 'Projects',
          rawData: '{"database_id":"snapshot-database"}',
          isLinked: false,
        },
      ],
      defaultCells: { [nameFieldId]: { type: 'text', value: 'Desktop template' } },
      createdAtMs: 1,
      updatedAtMs: 1,
    });
    const sourceDocument = new Y.Doc({ guid: template.docViewId }) as YDoc;

    sourceDocument.getMap(YjsEditorKey.data_section).set(YjsEditorKey.document, new Y.Map());
    context.loadRowDocument = jest.fn(async () => sourceDocument);
    let migratedRowId = '';
    const commit = jest.mocked(createCloudRow).getMockImplementation()!;

    jest.mocked(createCloudRow).mockImplementationOnce(async (intent) => {
      migratedRowId = intent.rowId;
      expect(intent.isTemplateSource).toBe(true);
      expect(intent.rowId).not.toBe(template.templateId);
      expect(intent.template?.embeddedDatabases).toEqual(template.embeddedDatabases);
      expect(intent.documentState?.length).toBeGreaterThan(0);
      return commit(intent);
    });
    context.duplicateRowDocument = jest.fn();

    render(<FreshDesktopReminder><DatabaseTemplateButton /></FreshDesktopReminder>, { wrapper: Wrapper });
    await openTemplateActions(template.templateId);
    fireEvent.click(await screen.findByText('Edit'));
    fireEvent.click(await desktopReminderButton('cancel'));
    expect(store.read().templates).toEqual([template]);
    expect(createCloudRow).not.toHaveBeenCalled();
    expect(context.createRow).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();

    await openTemplateActions(template.templateId);
    fireEvent.click(await screen.findByText('Edit'));
    fireEvent.click(await desktopReminderButton('continue'));

    expect(await screen.findByTestId('database-template-editor')).toBeTruthy();
    const migrated = store.read().templates;

    expect(context.loadRowDocument).not.toHaveBeenCalled();
    expect(migrated).toHaveLength(1);
    expect(migrated[0]).toEqual(
      expect.objectContaining({
        templateId: template.templateId,
        docViewId: rowDocumentIdFromRowId(migratedRowId),
        documentData: undefined,
        embeddedDatabases: [],
        isDocumentEmpty: false,
      })
    );
    expect(JSON.parse(String(database.get(YjsDatabaseKey.metas)?.get(YjsDatabaseKey.row_templates)))).not.toContainEqual(
      expect.objectContaining({ name: '' })
    );
  });

  it('reopens an existing Web template after Desktop saves its archive', async () => {
    const { Wrapper, context, database, rows } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const templateId = 'web-desktop-roundtrip';
    const oldDocumentId = rowDocumentIdFromRowId(templateId);
    const template = store.upsert({
      templateId,
      name: 'Roundtrip template',
      docViewId: oldDocumentId,
      documentData: documentSnapshot,
      isDocumentEmpty: false,
      embeddedDatabases: [],
      defaultCells: { [nameFieldId]: { type: 'text', value: 'Roundtrip template' } },
      createdAtMs: 1,
      updatedAtMs: 1,
    });

    store.setDefault(templateId);
    let migratedRowId = '';

    context.duplicateRowDocument = jest.fn(async (_databaseId, _sourceId, targetId, _state, prepareSource) => {
      if (targetId === templateId) {
        throw new Error(`destination row ${templateId} already has a row document collab`);
      }

      migratedRowId ||= targetId;
      await prepareSource?.();
    });

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openTemplateActions(template.templateId);
    fireEvent.click(await screen.findByText('Edit'));

    expect(await screen.findByTestId('database-template-editor')).toBeTruthy();
    expect(store.read().templates).toHaveLength(1);
    const migrated = store.read().templates[0];

    expect(migrated.templateId).toBe(templateId);
    expect(migrated.name).toBe(template.name);
    expect(migrated.docViewId).not.toBe(oldDocumentId);
    expect(store.read().defaultTemplateId).toBe(templateId);
    expect(context.duplicateRowDocument).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();

    context.loadViewMeta = jest.fn(async () => ({
      view_id: migrated.docViewId,
      name: migrated.name,
      icon: null,
      layout: ViewLayout.Document,
      children: [],
      is_published: false,
      is_private: false,
      extra: { row_document: { source: { database_id: databaseId, database_view_id: viewId, row_id: migratedRowId } } },
    }));
    const backing = rows.get(getRowKey(databaseDocId, migratedRowId))!;

    act(() => {
      backing.getMap(YjsEditorKey.data_section).get(YjsEditorKey.meta)
        .set(getMetaIdMap(migratedRowId).get(RowMetaKey.IconId), '📘');
    });
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Edit database template' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('database-template-editor')).toBeNull());
    expect(store.read().templates[0].icon).toBe('📘');

    await openTemplateActions(templateId);
    fireEvent.click(await screen.findByText('Edit'));
    expect(await screen.findByTestId('database-template-editor')).toBeTruthy();
    expect(screen.getByTestId('mock-template-header').textContent).toBe(migratedRowId);
    expect(store.read().templates[0].docViewId).toBe(migrated.docViewId);
    expect(context.duplicateRowDocument).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Edit database template' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('database-template-editor')).toBeNull());
    await openTemplateActions(templateId);
    fireEvent.click(await screen.findByText('Duplicate'));
    await waitFor(() => expect(store.read().templates).toHaveLength(2));
    expect(jest.mocked(context.duplicateRowDocument).mock.calls[1][1]).toBe(migratedRowId);
  });

  it.each(['text', 'database'] as const)('keeps Desktop snapshots intact when %s migration fails', async (kind) => {
    const { Wrapper, context, database } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const template = store.upsert({
      templateId: 'failed-desktop-template',
      name: 'Desktop template',
      docViewId: 'desktop-document',
      documentData: documentSnapshot,
      isDocumentEmpty: false,
      embeddedDatabases: kind === 'database' ? [{
        sourceViewId: 'archived-view', sourceDatabaseId: 'archived-database',
        layoutType: 0, name: 'Archived tasks', rawData: '{}', isLinked: false,
      }] : [],
      defaultCells: {},
      createdAtMs: 1,
      updatedAtMs: 1,
    });
    const sourceDocument = new Y.Doc({ guid: template.docViewId }) as YDoc;

    sourceDocument.getMap(YjsEditorKey.data_section).set(YjsEditorKey.document, new Y.Map());
    context.loadRowDocument = jest.fn(async () => sourceDocument);
    context.duplicateRowDocument = jest.fn(async () => Promise.reject(new Error('copy failed')));
    if (kind === 'database') jest.mocked(createCloudRow).mockRejectedValueOnce(new Error('graph failed'));

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openTemplateActions(template.templateId);
    fireEvent.click(await screen.findByText('Edit'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());

    const preserved = store.read().templates;

    expect(preserved).toHaveLength(1);
    expect(preserved[0].templateId).toBe(template.templateId);
    expect(preserved[0].documentData).toEqual(documentSnapshot);
    expect(preserved[0].embeddedDatabases).toEqual(template.embeddedDatabases);
    expect(screen.queryByTestId('database-template-editor')).toBeNull();
  });

  it('disables row creation and ignores repeated clicks while an action is pending', async () => {
    const { Wrapper, commitRow, createRow, view, navigateToRow } = setup();
    let resolveCreate!: () => void;
    const createGate = new Promise<void>((resolve) => {
      resolveCreate = resolve;
    });

    jest.mocked(createCloudRow).mockImplementationOnce(async (intent) => {
      await createGate;
      return commitRow(intent);
    });

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    const newRowButton = screen.getByTestId('database-new-row-button');

    fireEvent.click(newRowButton);
    fireEvent.click(newRowButton);

    await waitFor(() => expect(createCloudRow).toHaveBeenCalledTimes(1));
    expect(createRow).not.toHaveBeenCalled();
    expect(view.get(YjsDatabaseKey.row_orders)).toHaveLength(0);
    expect(navigateToRow).not.toHaveBeenCalled();
    expect(newRowButton.hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('database-template-split-button').getAttribute('aria-busy')).toBe('true');

    await act(async () => resolveCreate());
    await waitFor(() => expect(view.get(YjsDatabaseKey.row_orders)).toHaveLength(1));
    await waitFor(() => expect(newRowButton.hasAttribute('disabled')).toBe(false));
    expect(createCloudRow).toHaveBeenCalledTimes(1);
    expect(navigateToRow).toHaveBeenCalledTimes(1);
  });

  it('reports row creation failures and resets its pending state', async () => {
    const { Wrapper, createRow, view, navigateToRow } = setup();
    const failure = new Error('create failed');

    jest.mocked(createCloudRow).mockRejectedValueOnce(failure);
    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    const newRowButton = screen.getByTestId('database-new-row-button');

    fireEvent.click(newRowButton);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(getErrorMessage(failure)));
    expect(newRowButton.hasAttribute('disabled')).toBe(false);
    expect(createCloudRow).toHaveBeenCalledTimes(1);
    expect(createRow).not.toHaveBeenCalled();
    expect(view.get(YjsDatabaseKey.row_orders)).toHaveLength(0);
    expect(navigateToRow).not.toHaveBeenCalled();

    fireEvent.click(newRowButton);
    await waitFor(() => expect(view.get(YjsDatabaseKey.row_orders)).toHaveLength(1));
    expect(createCloudRow).toHaveBeenCalledTimes(2);
  });
});
