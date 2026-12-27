import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast } from 'sonner';
import * as Y from 'yjs';

import { assertAtomicCreationAvailable } from '@/application/atomic-creation';
import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { createCloudRow, type CloudRowCreationIntent } from '@/application/database-yjs/creation/create-row';
import { FieldType, RowMetaKey } from '@/application/database-yjs/database.type';
import { getMetaIdMap, getRowKey } from '@/application/database-yjs/row_meta';
import { DatabaseRowTemplateStore } from '@/application/database-yjs/template';
import ownedGrid from '@/application/database-yjs/template/__tests__/fixtures/desktop_owned_grid.json';
import templateInterop from '@/application/database-yjs/template/__tests__/fixtures/row_template_interop.json';
import { parseDatabaseRowTemplate } from '@/application/database-yjs/template/codec';
import { TemplateDraft } from '@/application/database-yjs/template/draft';
import { getCachedProviderDoc } from '@/application/db';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { templateScheduleRequest } from '@/application/services/js-services/http/template-schedule-api';
import { ensureAtomicTemplateDocument } from '@/application/row-document/template-document';
import type { YjsEditor } from '@/application/slate-yjs';
import { initializeDocumentStructure } from '@/application/slate-yjs/utils/yjs';
import {
  DatabaseViewLayout,
  YDatabase,
  YDatabaseField,
  YDatabaseRow,
  YDatabaseView,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';
import { AFConfigContext } from '@/components/main/app.hooks';
import { getErrorMessage } from '@/utils/errors';

import NumberCellEditing from '../../cell/number/NumberCellEditing';
import TextCellEditing from '../../cell/text/TextCellEditing';
import { DatabaseRowProperties } from '../../database-row/DatabaseRowProperties';
import { ApplyTemplate } from '../ApplyTemplate';
import { DatabaseTemplateButton } from '../DatabaseTemplateButton';
import { TemplateParentContext } from '../TemplateParentContext';

import type { ReactNode } from 'react';

jest.unmock('lodash-es/isEqual');
jest.mock('@/application/services/js-services/http/template-schedule-api', () => ({
  templateScheduleRequest: jest.fn(),
}));
jest.mock('@/application/database-yjs/creation/create-row', () => ({
  ...jest.requireActual('@/application/database-yjs/creation/create-row'),
  createCloudRow: jest.fn(),
}));
jest.mock('@/application/atomic-creation', () => ({
  captureAtomicCreationOwner: jest.fn((_workspace: string, assertCurrent?: () => void) => ({
    assertCurrent: () => assertCurrent?.(),
  })),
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

let mockDescription = false;
let mockAmount = false;
let mockRow: YDoc;
let mockBody: YDoc;
let mockFlush: (() => void) | undefined;

jest.mock('@/components/editor', () => ({
  Editor: ({
    doc,
    contentPadding,
    rowMap,
    templateEditingRowId,
    onEditorConnected,
  }: {
    doc: YDoc;
    contentPadding: string;
    rowMap: Record<string, YDoc>;
    templateEditingRowId: string;
    onEditorConnected: (editor: { flushLocalChanges: () => void }) => void;
  }) => {
    mockRow = rowMap[templateEditingRowId];
    mockBody = doc;
    onEditorConnected({ flushLocalChanges: () => mockFlush?.() });
    return (
      <div data-testid='mock-template-document' data-content-padding={contentPadding}>
        {doc.guid}
      </div>
    );
  },
}));

jest.mock('@/components/database/components/database-row', () => ({
  DatabaseRowProperties: ({ rowId, templateStyle }: { rowId: string; templateStyle?: boolean }) => (
    <div data-testid='mock-template-properties' data-template-style={String(Boolean(templateStyle))}>
      {rowId}
      {mockDescription && <TextCellEditing rowId={rowId} fieldId='description' templateStyle={templateStyle} />}
      {mockAmount && <NumberCellEditing rowId={rowId} fieldId='amount' defaultValue='' />}
    </div>
  ),
}));

jest.mock('../TemplateRepeatDialog', () => ({
  TemplateRepeatDialog: ({ scope }: { scope: { viewId: string } }) => (
    <div data-testid='mock-repeat-dialog'>{scope.viewId}</div>
  ),
}));

jest.mock('../../database-row/RowProperty', () => ({
  __esModule: true,
  default: ({ fieldId, isActive }: { fieldId: string; isActive: boolean }) => (
    <div data-testid={isActive ? 'editing-property' : undefined}>{fieldId}</div>
  ),
}));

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
    if (!intent.isTemplateSource)
      databaseDoc.transact(() => {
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
    mockFlush = undefined;
    mockDescription = false;
    mockAmount = false;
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

  it('names the database in the menu and banner when the tab has a different label', async () => {
    const { Wrapper } = setup();

    render(<DatabaseTemplateButton databaseName='Editorial planning' />, { wrapper: Wrapper });
    await openMenu();
    expect(await screen.findByText('Templates for Editorial planning')).toBeTruthy();
    fireEvent.click(screen.getByTestId('database-template-create'));
    const banner = await screen.findByTestId('database-template-editor-banner');

    expect(banner.textContent).toBe("You're editing a template in Editorial planning");
  });

  it.each([
    ['text', 'Escape'],
    ['text', 'backdrop'],
    ['number', 'Escape'],
    ['number', 'backdrop'],
  ])('saves a focused %s property before dismissal by %s', async (type, dismiss) => {
    const { Wrapper, database } = setup();
    const field = new Y.Map() as YDatabaseField;
    const isNumber = type === 'number';
    const fieldId = isNumber ? 'amount' : 'description';
    const value = isNumber ? '42' : 'Final draft';

    field.set(YjsDatabaseKey.id, fieldId);
    field.set(YjsDatabaseKey.type, isNumber ? FieldType.Number : FieldType.RichText);
    database.get(YjsDatabaseKey.fields).set(fieldId, field);
    mockAmount = isNumber;
    mockDescription = !isNumber;
    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openMenu();
    fireEvent.click(screen.getByTestId('database-template-create'));
    const editor = await screen.findByTestId('database-template-editor');
    const input = within(editor).getByRole('textbox');

    act(() => input.focus());
    fireEvent.change(input, { target: { value } });
    if (dismiss === 'Escape') fireEvent.keyDown(input, { key: 'Escape' });
    else fireEvent.pointerDown(document.querySelector('.bg-surface-overlay')!, { pointerType: 'mouse' });

    await waitFor(() => expect(screen.queryByTestId('database-template-editor')).toBeNull());
    const saved = new DatabaseRowTemplateStore(database).read().templates[0];

    expect(saved.defaultCells[fieldId]).toEqual({ type, value });
  });

  it('opens a private template draft without publishing a row or document', async () => {
    const { Wrapper, context, database, view, rows, createRowDocument } = setup();
    const loadViewMeta = jest.fn().mockRejectedValue(new Error('new templates must not need a view lookup'));

    context.loadViewMeta = loadViewMeta;

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openMenu();

    const menu = screen.getByTestId('database-template-menu');

    expect(menu.className).toContain('w-[300px]');
    expect(menu.className).toContain('p-2');
    expect(menu.className).toContain('shadow-menu');
    expect(screen.getByTestId('database-template-split-button').className).toContain('h-7');
    expect((await screen.findByText('Templates for Tasks')).parentElement?.className).toContain('text-xs');
    expect(screen.getByText('No templates yet').className).toContain('text-sm');
    expect(screen.getByTestId('database-template-create-icon')).toBeTruthy();
    expect(screen.queryByTestId('database-template-document-icon')).toBeNull();
    expect(screen.getByTestId('database-template-create').className).toContain('text-text-action');
    fireEvent.click(screen.getByTestId('database-template-create'));

    const editor = await screen.findByTestId('database-template-editor');
    const editorPaper = editor.closest('[data-slot="dialog-content"]') as HTMLElement;

    expect(editorPaper).toBeTruthy();
    expect(editorPaper.className).toContain('h-[70vh]');
    expect(editorPaper.className).toContain('w-[70vw]');
    expect(editorPaper.className).toContain('rounded-500');
    expect(screen.getByTestId('database-template-editor-banner').textContent).toBe("You're editing a template in Tasks");
    expect(screen.getByTestId('mock-template-header').getAttribute('data-template-style')).toBe('true');
    expect(screen.getByTestId('mock-template-properties').getAttribute('data-template-style')).toBe('true');
    expect(screen.getByTestId('mock-template-document').getAttribute('data-content-padding')).toBe('template');
    const state = new DatabaseRowTemplateStore(database).read();

    expect(state.templates).toHaveLength(1);
    expect(state.templates[0].name).toBe('New template');
    expect(rows.size).toBe(0);
    expect(mockBody.guid).toBe(state.templates[0].docViewId);
    expect(state.templates[0].documentData?.length).toBeGreaterThan(0);
    expect(createCloudRow).not.toHaveBeenCalled();
    expect(view.get(YjsDatabaseKey.row_orders)).toHaveLength(0);
    expect(createRowDocument).not.toHaveBeenCalled();
    expect(ensureAtomicTemplateDocument).not.toHaveBeenCalled();
    expect(loadViewMeta).not.toHaveBeenCalled();
  });

  it('creates successive templates from an empty page without changing its document or row', async () => {
    const { Wrapper, database, context, createRow, createRowDocument } = setup();
    const doc = new Y.Doc() as YDoc;

    initializeDocumentStructure(doc, true, doc.guid);
    const rowDoc = new Y.Doc();
    const row = rowDoc.getMap('row') as YDatabaseRow;

    row.set(YjsDatabaseKey.id, 'existing');
    const before = Y.encodeStateAsUpdate(doc);
    const rowBefore = Y.encodeStateAsUpdate(rowDoc);
    const current = { sharedRoot: { doc }, flushLocalChanges: jest.fn() } as unknown as YjsEditor;

    context.loadViewMeta = jest
      .fn()
      .mockResolvedValueOnce({ view_id: viewId, name: 'Grid', parent_view_id: 'parent' })
      .mockResolvedValue({ view_id: 'parent', name: 'Team plans', extra: { is_database_container: true } });
    render(
      <ApplyTemplate
        doc={doc}
        documentId={doc.guid}
        row={row}
        rowId='existing'
        workspaceId={context.workspaceId}
        editorRef={{ current }}
      />,
      { wrapper: Wrapper }
    );
    expect(screen.queryByTestId('apply-template')).toBeNull();
    const store = new DatabaseRowTemplateStore(database);

    for (const count of [1, 2]) {
      fireEvent.click(screen.getByTestId('blank-page-new-template'));
      await screen.findByText("You're editing a template in Team plans");
      expect(mockBody.guid).not.toBe(doc.guid);
      expect(mockRow.guid).not.toBe('existing');
      fireEvent.click(screen.getByTestId('database-template-editor-close'));
      await waitFor(() => expect(screen.queryByTestId('database-template-editor')).toBeNull());
      expect(store.read().templates).toHaveLength(count);
      expect(within(screen.getByTestId('blank-page-templates')).getAllByRole('button')).toHaveLength(count + 1);
      expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
      expect(Y.encodeStateAsUpdate(rowDoc)).toEqual(rowBefore);
    }

    expect(new Set(store.read().templates.map((item) => item.templateId)).size).toBe(2);
    expect(createRow).not.toHaveBeenCalled();
    expect(createRowDocument).not.toHaveBeenCalled();
    expect(createCloudRow).not.toHaveBeenCalled();
  });

  it('adds a real database field from the draft and opens its property menu without creating a row', async () => {
    const { Wrapper, database, view, createRow } = setup();

    view.set(YjsDatabaseKey.field_orders, new Y.Array());
    view.set(YjsDatabaseKey.field_settings, new Y.Map());
    render(<DatabaseRowProperties templateStyle rowId='draft' />, { wrapper: Wrapper });
    fireEvent.click(screen.getByTestId('template-new-property'));
    const id = (await screen.findByTestId('editing-property')).textContent!;

    expect(view.get(YjsDatabaseKey.field_orders).toArray()).toEqual([{ id }]);
    expect(database.get(YjsDatabaseKey.fields).get(id)?.get(YjsDatabaseKey.type)).toBe(FieldType.RichText);
    expect(view.get(YjsDatabaseKey.row_orders)).toHaveLength(0);
    expect(createRow).not.toHaveBeenCalled();
  });

  it.each([{ readOnly: true }, { canWrite: false }])('hides the template property action with %o', (permissions) => {
    const { Wrapper, context } = setup();

    Object.assign(context, permissions);
    render(<DatabaseRowProperties templateStyle rowId='draft' />, { wrapper: Wrapper });
    expect(screen.queryByTestId('template-new-property')).toBeNull();
  });

  it.each(['Discard my changes', 'Retry'])(
    'respects %s after a failed close without an extra cleanup save',
    async (action) => {
      const { Wrapper } = setup();

      render(<DatabaseTemplateButton />, { wrapper: Wrapper });
      await openMenu();
      fireEvent.click(screen.getByTestId('database-template-create'));
      const editor = await screen.findByTestId('database-template-editor');
      const save = jest.spyOn(TemplateDraft.prototype, 'save').mockImplementationOnce(() => {
        throw new Error('Stale draft');
      });

      try {
        fireEvent.click(within(editor).getByTestId('database-template-editor-close'));
        const alert = await within(editor).findByRole('alert');

        expect(editor.querySelector('.appflowy-scroll-container')?.contains(alert)).toBe(false);
        fireEvent.click(within(alert).getByRole('button', { name: action }));
        await waitFor(() => expect(screen.queryByTestId('database-template-editor')).toBeNull());
        expect(save).toHaveBeenCalledTimes(action === 'Retry' ? 2 : 1);
      } finally {
        save.mockRestore();
      }
    }
  );

  it('rejects offline template creation before creating registry or hidden Row state', async () => {
    const { Wrapper, database, createRow } = setup();

    jest.mocked(assertAtomicCreationAvailable).mockImplementationOnce(() => {
      throw new Error('offline');
    });
    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openMenu();
    fireEvent.click(screen.getByTestId('database-template-create'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(new DatabaseRowTemplateStore(database).read().templates).toHaveLength(0);
    expect(createRow).not.toHaveBeenCalled();
    expect(ensureAtomicTemplateDocument).not.toHaveBeenCalled();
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

  it.each([false, true])(
    'flushes pending edits on unmount unless a collaborator deleted the template (deleted=%s)',
    async (deleted) => {
      const { Wrapper, database } = setup();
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

      const rowDoc = mockRow;
      const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

      act(() => {
        row.get(YjsDatabaseKey.cells).get(nameFieldId)?.set(YjsDatabaseKey.data, 'Saved during cleanup');
        if (deleted) store.delete(template.templateId);
      });
      rendered.unmount();

      if (deleted) expect(store.read().templates).toHaveLength(0);
      else expect(store.read().templates[0].name).toBe('Saved during cleanup');
    }
  );

  it.each([
    ['paragraph', '', true],
    ['paragraph', 'authored content', false],
    ['paragraph', ' ', true],
    ['heading', '', true],
    ['todo_list', '', true],
    ['callout', '', true],
  ] as const)('saves template content emptiness for %s with text %j', async (type, text, empty) => {
    const { Wrapper, database } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const templateId = '11111111-1111-4111-8111-111111111111';
    const docViewId = rowDocumentIdFromRowId(templateId);

    store.upsert({
      templateId,
      name: 'Properties only',
      docViewId,
      isDocumentEmpty: true,
      embeddedDatabases: [],
      defaultCells: {},
      createdAtMs: 1,
      updatedAtMs: 1,
    });
    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openTemplateActions(templateId);
    fireEvent.click(await screen.findByText('Edit'));
    await screen.findByTestId('database-template-editor');
    const body = mockBody;
    const document = body.getMap(YjsEditorKey.data_section).get('document');
    const texts = document.get('meta').get('text_map') as Y.Map<Y.Text>;
    const blocks = document.get('blocks') as Y.Map<Y.Map<unknown>>;

    mockFlush = () => {
      Array.from(texts.values())[0].insert(0, text);
      blocks.forEach((block, id) => {
        if (id !== document.get('page_id')) block.set('ty', type);
      });
    };

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Edit database template' }), { key: 'Escape' });
    expect(store.read().templates[0].isDocumentEmpty).toBe(empty);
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
    expect(navigateToRow).toHaveBeenCalledWith(rowId, undefined, { source: 'new_row' });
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

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'The selected row template content is unavailable. Choose Empty row to create without a template.'
      )
    );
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
    expect(navigateToRow).toHaveBeenCalledWith(rowId, undefined, { source: 'new_row' });
  });

  it('saves the icon in template metadata without an orphan page update', async () => {
    const { Wrapper, database, updatePage } = setup();

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openMenu();
    fireEvent.click(screen.getByTestId('database-template-create'));

    await screen.findByTestId('database-template-editor');
    const template = new DatabaseRowTemplateStore(database).read().templates[0];
    const rowDoc = mockRow;
    const meta = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.meta) as Y.Map<unknown>;
    const iconId = getMetaIdMap(template.templateId).get(RowMetaKey.IconId) as string;

    meta.set(iconId, '🐞');
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Edit database template' }), { key: 'Escape' });

    expect(new DatabaseRowTemplateStore(database).read().templates[0].icon).toBe('🐞');
    expect(updatePage).not.toHaveBeenCalled();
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
    expect(navigateToRow).toHaveBeenCalledWith(rowId, undefined, { source: 'new_row' });
  });

  it.each([viewId, 'widget-view'])('repeats a template of %s through a view that stays', async (activeViewId) => {
    const { Wrapper, context, database } = setup();
    const widgetView = new Y.Map() as YDatabaseView;

    widgetView.set(YjsDatabaseKey.dashboard_owner, 'dashboard-id');
    widgetView.set(YjsDatabaseKey.layout, DatabaseViewLayout.Grid);
    database.get(YjsDatabaseKey.views).set('widget-view', widgetView);
    new DatabaseRowTemplateStore(database).upsert({
      templateId: 'weekly',
      name: 'Weekly',
      docViewId: 'document',
      isDocumentEmpty: true,
      embeddedDatabases: [],
      defaultCells: {},
      createdAtMs: 1,
      updatedAtMs: 1,
    });
    render(
      <DatabaseContext.Provider value={{ ...context, activeViewId }}>
        <DatabaseTemplateButton />
      </DatabaseContext.Provider>,
      { wrapper: Wrapper }
    );
    await openTemplateActions('weekly');
    fireEvent.click(await screen.findByTestId('database-template-repeat-weekly'));
    expect((await screen.findByTestId('mock-repeat-dialog')).textContent).toBe(viewId);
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

    expect(within(actionMenu).getAllByRole('menuitem')).toHaveLength(6);
    expect(within(actionMenu).getByTestId('database-template-view-default-first')).toBeTruthy();
    expect(within(actionMenu).getByTestId('database-template-repeat-first')).toBeTruthy();
    expect(within(actionMenu).getByTestId('database-template-edit-icon')).toBeTruthy();
    expect(within(actionMenu).getByTestId('database-template-duplicate-icon')).toBeTruthy();
    expect(within(actionMenu).getByTestId('database-template-default-icon').getAttribute('data-icon-style')).toBe(
      'outlined'
    );
    const deleteAction = within(actionMenu).getByTestId(`database-template-delete-${first.templateId}`);

    expect(within(deleteAction).getByTestId('database-template-delete-icon')).toBeTruthy();
    expect(deleteAction.className).toContain('hover:text-text-error');
    expect(actionMenu.className).toContain('max-w-[260px]');
    expect(actionMenu.className).toContain('p-2');
    fireEvent.click(await screen.findByText('Set as database default'));

    expect(store.read().defaultTemplateId).toBe(first.templateId);

    await openTemplateActions(first.templateId);
    expect(await screen.findByText('Clear database default')).toBeTruthy();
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

    expect(within(deleteDialog).getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(screen.getByRole('alertdialog', { name: 'Delete template?' })).toBe(deleteDialog);
    expect(within(deleteDialog).getByText(`Are you sure you want to delete "${copy.name}"?`)).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(within(deleteDialog).getByRole('button', { name: 'Cancel' }))
    );
    expect(deleteConfirm.className).toContain('bg-fill-error-thick');
    fireEvent.click(deleteConfirm);
    expect(store.read().templates.map((template) => template.templateId)).toEqual([first.templateId, second.templateId]);
    expect(store.read().defaultTemplateId).toBe(first.templateId);
  });

  it('duplicates an archive without creating live source documents', async () => {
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
      docViewId: ownedGrid[0].doc_view_id,
      documentData: ownedGrid[0].doc_data,
      isDocumentEmpty: false,
      embeddedDatabases: parseDatabaseRowTemplate(ownedGrid[0])!.embeddedDatabases,
      defaultCells: {
        [nameFieldId]: { type: 'text', value: 'Database template' },
        [secondaryFieldId]: { type: 'text', value: 'Preserved secondary title' },
      },
      createdAtMs: 1,
      updatedAtMs: 1,
    });

    context.duplicateRowDocument = jest.fn();
    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openTemplateActions(source.templateId);
    fireEvent.click(await screen.findByText('Duplicate'));
    await waitFor(() => expect(store.read().templates).toHaveLength(2));
    const copy = store.read().templates[1];

    expect(copy.docViewId).not.toBe(source.docViewId);
    expect(copy.embeddedDatabases).toHaveLength(1);
    expect(copy.embeddedDatabases[0].sourceViewId).not.toBe(source.embeddedDatabases[0].sourceViewId);
    expect(copy.embeddedDatabases[0].sourceDatabaseId).not.toBe(source.embeddedDatabases[0].sourceDatabaseId);
    expect(copy.documentData).not.toEqual(ownedGrid[0].doc_data);
    expect(copy.defaultCells[secondaryFieldId]).toEqual(source.defaultCells[secondaryFieldId]);
    expect(rows.size).toBe(0);
    expect(createCloudRow).not.toHaveBeenCalled();
    expect(createRowDocument).not.toHaveBeenCalled();
    expect(context.duplicateRowDocument).not.toHaveBeenCalled();
  });

  it('reopens an existing Web template after Desktop saves its archive', async () => {
    const { Wrapper, context, database, rows } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const templateId = 'web-desktop-roundtrip';
    const oldDocumentId = rowDocumentIdFromRowId(templateId);

    store.upsert({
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
    context.duplicateRowDocument = jest.fn();
    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openTemplateActions(templateId);
    fireEvent.click(await screen.findByText('Edit'));
    await screen.findByTestId('database-template-editor');
    expect(mockBody.guid).toBe(oldDocumentId);
    const row = mockRow.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

    act(() => {
      row.get(YjsDatabaseKey.cells).get(nameFieldId)?.set(YjsDatabaseKey.data, 'Edited on Web');
    });
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Edit database template' }), { key: 'Escape' });
    expect(store.read().templates).toMatchObject([{ templateId, name: 'Edited on Web', docViewId: oldDocumentId }]);
    expect(store.read().defaultTemplateId).toBe(templateId);
    expect(context.duplicateRowDocument).not.toHaveBeenCalled();
    expect(rows.size).toBe(0);
    expect(getCachedProviderDoc).not.toHaveBeenCalled();
  });

  it('leaves an unreadable archive intact', async () => {
    const { Wrapper, database } = setup();
    const store = new DatabaseRowTemplateStore(database);
    const template = store.upsert({
      templateId: 'broken',
      name: 'Archived',
      docViewId: 'document',
      isDocumentEmpty: false,
      documentData: [1, 2, 3],
      embeddedDatabases: [],
      defaultCells: {},
      createdAtMs: 1,
      updatedAtMs: 1,
    });
    const before = store.read();

    render(<DatabaseTemplateButton />, { wrapper: Wrapper });
    await openTemplateActions(template.templateId);
    fireEvent.click(await screen.findByText('Edit'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.queryByTestId('database-template-editor')).toBeNull();
    expect(store.read()).toEqual(before);
    expect(createCloudRow).not.toHaveBeenCalled();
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

  it.each(['New template', 'Duplicate'])('protects a Daily parent before %s writes to an owned grid', async (action) => {
    const { Wrapper, database, context } = setup();
    const parent = new DatabaseRowTemplateStore(database).upsert(parseDatabaseRowTemplate(ownedGrid[0])!);
    const draft = new TemplateDraft(database, parent, jest.fn());
    const activeViewId = parent.embeddedDatabases[0].sourceViewId;
    const databaseDoc = draft.preview(activeViewId)!.doc;
    const child = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
    const store = new DatabaseRowTemplateStore(child);

    if (action === 'Duplicate') {
      store.upsert({ ...parent, templateId: 'child', embeddedDatabases: [], documentData: documentSnapshot });
    }

    const before = store.read();
    const scope = { draft, depth: 1, databaseId, documentId: draft.doc.guid, changed: draft.changed };

    jest
      .mocked(templateScheduleRequest)
      .mockResolvedValueOnce(
        JSON.stringify({ frequency: 'daily', interval: 1, start: '2028-03-01T09:00', timezone: 'UTC' })
      );
    const { unmount } = render(
      <TemplateParentContext.Provider value={scope}>
        <DatabaseContext.Provider value={{ ...context, databaseDoc, activeViewId }}>
          <DatabaseTemplateButton />
        </DatabaseContext.Provider>
      </TemplateParentContext.Provider>,
      { wrapper: Wrapper }
    );

    try {
      if (action === 'New template') await openMenu();
      else await openTemplateActions('child');
      fireEvent.click(await screen.findByText(action));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('daily template')));
      expect(templateScheduleRequest).toHaveBeenCalledWith(
        expect.anything(),
        databaseId,
        parent.templateId,
        expect.any(AbortSignal)
      );
      expect(screen.queryByTestId('database-template-editor')).toBeNull();
      expect(store.read()).toEqual(before);
    } finally {
      unmount();
      draft.dispose();
    }
  });
});
