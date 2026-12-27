import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as Y from 'yjs';

import { encodeTemplateDocumentSnapshot } from '@/application/database-yjs/template/document';
import { fieldsKey, templatePage } from '@/application/database-yjs/template/variables';
import type { YjsEditor } from '@/application/slate-yjs';
import { getTextMap, initializeDocumentStructure } from '@/application/slate-yjs/utils/yjs';
import { YDatabaseRow, YDoc, YjsEditorKey } from '@/application/types';
import { RowActionsMenu } from '@/components/database/row-peek/RowActionsMenu';

import { ApplyTemplate } from '../ApplyTemplate';
import { RowTemplateMenuProvider } from '../RowTemplateMenu';

const mockTemplate = { templateId: 'id', name: 'Weekly review', defaultCells: {}, icon: '', cover: '' };
const mockTemplates: (typeof mockTemplate & { isDocumentEmpty: boolean; documentData?: number[] })[] = [];
const mockUpdateRelation = jest.fn();
const mockDatabase = { get: () => new Map(), databaseDoc: {}, readOnly: false, canWrite: true };
const mockCommit = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue: string }) => options?.defaultValue ?? key }),
}));
jest.mock('@/application/database-yjs/context', () => ({
  useDatabase: () => mockDatabase,
  useDatabaseContext: () => mockDatabase,
  useReadOnly: () => mockDatabase.readOnly,
}));
jest.mock('@/application/database-yjs/dispatch/cell', () => ({ useUpdateAnyCellDispatch: jest.fn() }));
jest.mock('@/application/database-yjs/dispatch/relation', () => ({
  useUpdateRelationCellDispatch: () => mockUpdateRelation,
}));
jest.mock('@/application/database-yjs/dispatch/row', () => ({ useUpdateRowMetaDispatch: jest.fn() }));
jest.mock('@/application/database-yjs/template', () => ({
  ...jest.requireActual('@/application/database-yjs/template/decoration'),
  sanitizeTemplateCells: (_database: unknown, cells: unknown) => cells,
  useHasDatabaseRowTemplates: () => mockTemplates.length > 0,
  useDatabaseRowTemplates: (enabled: boolean) => ({
    templates: enabled ? mockTemplates : [],
    store: { read: () => ({ templates: mockTemplates }) },
  }),
}));
jest.mock('@/application/database-yjs/template/apply', () => ({
  ...jest.requireActual('@/application/database-yjs/template/apply'),
  captureTemplateDestination: (doc: Y.Doc) => ({
    empty: doc.getMap('data').has('document'),
    assertCurrent: jest.fn(),
    commit: mockCommit,
  }),
}));
jest.mock('@/application/database-yjs/template/apply-views', () => ({}));
jest.mock('@/application/db', () => ({}));
jest.mock('@/application/services/js-services/cache', () => ({}));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUserOptional: () => undefined }));

function mountPage(doc: Y.Doc) {
  const editor = { sharedRoot: { doc }, flushLocalChanges: jest.fn() } as unknown as YjsEditor;

  render(
    <RowTemplateMenuProvider>
      <RowActionsMenu rowId='row'>{null}</RowActionsMenu>
      <ApplyTemplate
        doc={doc}
        row={doc.getMap('row') as YDatabaseRow}
        rowId='row'
        documentId={doc.guid}
        workspaceId='workspace'
        editorRef={{ current: editor }}
      />
    </RowTemplateMenuProvider>
  );
  return editor;
}

function openMenu() {
  const button = screen.getByRole('button', { name: 'grid.rowPage.moreRowActions' });

  fireEvent.keyDown(button, { key: 'Enter' });
  return button;
}

function chooseApply() {
  const button = openMenu();

  fireEvent.click(screen.getByRole('menuitem', { name: 'Apply template' }));
  return button;
}

function open(template: (typeof mockTemplates)[number]) {
  mockTemplates.splice(0, mockTemplates.length, template);
  mountPage(new Y.Doc());
  chooseApply();
}

it('hides inline actions while typing and restores them when the body is cleared', () => {
  const doc = new Y.Doc() as YDoc;

  initializeDocumentStructure(doc, true, doc.guid);
  const { blocks, page } = templatePage(doc);
  const paragraph = Array.from(blocks.values()).find((block) => block !== page)!;
  const text = new Y.Text();

  paragraph.set(YjsEditorKey.block_external_id, 'text');
  getTextMap(doc.getMap(YjsEditorKey.data_section)).set('text', text);
  mockTemplates.splice(0, mockTemplates.length, { ...mockTemplate, isDocumentEmpty: false });
  mountPage(doc);
  expect(screen.getByTestId('blank-page-new-template')).toBeTruthy();
  expect(screen.queryByTestId('apply-template')).toBeNull();
  act(() => text.insert(0, 'My notes'));
  expect(screen.queryByTestId('blank-page-templates')).toBeNull();
  expect(screen.queryByTestId('apply-template')).toBeNull();
  act(() => text.delete(0, text.length));
  expect(screen.getByRole('button', { name: 'Apply Weekly review' })).toBeTruthy();
  expect(screen.getByTestId('blank-page-new-template')).toBeTruthy();
  chooseApply();
  expect(screen.getByTestId('apply-template-source')).toBeTruthy();
});

it('opens Apply from a populated row with the keyboard and restores focus on dismissal', async () => {
  mockTemplates.splice(0, mockTemplates.length, { ...mockTemplate, isDocumentEmpty: false });
  mountPage(new Y.Doc());
  expect(screen.queryByTestId('blank-page-templates')).toBeNull();
  expect(screen.queryByTestId('apply-template')).toBeNull();
  const button = openMenu();
  const item = screen.getByRole('menuitem', { name: 'Apply template' });

  fireEvent.keyDown(item, { key: 'Enter' });
  const dialog = screen.getByRole('dialog', { name: 'Apply template' });

  expect(dialog.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(dialog, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(button));
  expect(mockCommit).not.toHaveBeenCalled();
});

it('offers only New template when no saved templates exist', () => {
  const doc = new Y.Doc() as YDoc;

  initializeDocumentStructure(doc, true, doc.guid);
  mockTemplates.splice(0);
  mountPage(doc);
  expect(screen.getByTestId('blank-page-new-template')).toBeTruthy();
  openMenu();
  expect(screen.queryByTestId('apply-template')).toBeNull();
});

it('moves focus to Cancel before a destructive replacement and restores the previous controls', () => {
  open({ ...mockTemplate, isDocumentEmpty: false });
  const replace = screen.getByRole('button', { name: 'Replace content' });
  const append = screen.getByRole('button', { name: 'Append content' });

  expect(screen.queryByRole('radio')).toBeNull();
  expect(within(replace.parentElement!).getAllByRole('button')).toEqual([
    replace,
    screen.getByRole('button', { name: 'button.cancel' }),
    append,
  ]);
  const checkbox = screen.getByRole('checkbox', { name: 'Apply saved properties' });

  fireEvent.click(checkbox);
  expect(document.getElementById(checkbox.getAttribute('aria-describedby') ?? '')?.textContent).toContain('title');
  replace.focus();
  fireEvent.click(replace);
  const confirmation = screen.getByRole('alertdialog', { name: 'Replace this page’s content?' });
  const cancel = within(confirmation).getByRole('button', { name: 'button.cancel' });

  expect(document.activeElement).toBe(cancel);
  expect(document.getElementById(confirmation.getAttribute('aria-describedby') ?? '')?.textContent).toContain(
    'all current blocks'
  );
  expect(confirmation.contains(append)).toBe(false);
  fireEvent.click(cancel);
  const restored = screen.getByRole('button', { name: 'Replace content' });

  expect(document.activeElement).toBe(restored);
  expect(screen.getByRole('checkbox', { name: 'Apply saved properties', checked: true })).toBeTruthy();
  fireEvent.click(restored);
  fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Replace content' }));
  expect(mockCommit).not.toHaveBeenCalled();
});

it('closes a replacement warning back to the selected options, then dismisses Apply without writing', () => {
  open({ ...mockTemplate, isDocumentEmpty: false });
  fireEvent.click(screen.getByRole('button', { name: 'Replace content' }));
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Close' }));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Replace content' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mockCommit).not.toHaveBeenCalled();
});

it('reveals only a truncated template label after keyboard focus and hides it on blur', () => {
  jest.useFakeTimers();
  try {
    open({ ...mockTemplate, isDocumentEmpty: false });
    const select = screen.getByTestId('apply-template-source');
    const label = within(select).getByText(mockTemplate.name);
    const cancel = screen.getByRole('button', { name: 'button.cancel' });

    act(() => select.focus());
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => cancel.focus());
    Object.defineProperties(label, { scrollWidth: { value: 320 }, clientWidth: { value: 180 } });
    act(() => select.focus());
    act(() => {
      jest.advanceTimersByTime(499);
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(screen.getByRole('tooltip').textContent).toBe(mockTemplate.name);
    act(() => cancel.focus());
    expect(screen.queryByRole('tooltip')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

it('explains why a completely blank template cannot be applied', () => {
  open({ ...mockTemplate, isDocumentEmpty: true });
  expect(screen.getByRole('status').textContent).toContain('no content');
  expect(screen.queryByRole('button', { name: 'Replace content' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Append content' })).toBeNull();
  expect(screen.getByTestId('confirm-apply-template').hasAttribute('disabled')).toBe(true);
});

it('allows dynamic properties on an otherwise empty template', () => {
  const doc = new Y.Doc() as YDoc;

  initializeDocumentStructure(doc, true, doc.guid);
  templatePage(doc).page.set(YjsEditorKey.block_data, JSON.stringify({ [fieldsKey]: { date: '@today' } }));
  open({ ...mockTemplate, isDocumentEmpty: true, documentData: encodeTemplateDocumentSnapshot(doc) });
  expect(screen.queryByRole('status')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: /Apply saved properties/ }));
  expect(screen.getByTestId('confirm-apply-template').hasAttribute('disabled')).toBe(false);
});

it('opens options for the chosen property-only template without writing the title', async () => {
  const doc = new Y.Doc() as YDoc;

  initializeDocumentStructure(doc, true, doc.guid);
  mockTemplates.splice(
    0,
    mockTemplates.length,
    { ...mockTemplate, isDocumentEmpty: false },
    {
      ...mockTemplate,
      templateId: 'next',
      name: 'Team notes',
      isDocumentEmpty: true,
      defaultCells: { title: { type: 'text', value: 'Team notes' } },
    }
  );
  mountPage(doc);
  fireEvent.click(screen.getByRole('button', { name: 'Apply Team notes' }));
  const source = await screen.findByTestId<HTMLButtonElement>('apply-template-source');

  expect(source.dataset.value).toBe('next');
  expect(screen.getByRole('checkbox', { name: /Apply saved properties/, checked: false })).toBeTruthy();
  expect(screen.getByTestId('confirm-apply-template').hasAttribute('disabled')).toBe(true);
  expect(mockCommit).not.toHaveBeenCalled();
});

it('checks the live editor again after flushing local typing from an empty page', () => {
  const doc = new Y.Doc() as YDoc;

  initializeDocumentStructure(doc, true, doc.guid);
  mockTemplates.splice(0, mockTemplates.length, { ...mockTemplate, isDocumentEmpty: false });
  const editor = mountPage(doc);

  jest.mocked(editor.flushLocalChanges).mockImplementationOnce(() => {
    const { blocks, page } = templatePage(doc);
    const paragraph = Array.from(blocks.values()).find((block) => block !== page)!;

    paragraph.set(YjsEditorKey.block_type, 'heading');
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply ' + mockTemplate.name }));
  expect(screen.queryByTestId('blank-page-templates')).toBeNull();
  expect(screen.queryByTestId('apply-template-source')).toBeNull();
  expect(mockCommit).not.toHaveBeenCalled();
});

it.each(['readOnly', 'canWrite'] as const)('hides all template actions when %s denies editing', (permission) => {
  const doc = new Y.Doc() as YDoc;

  initializeDocumentStructure(doc, true, doc.guid);
  mockTemplates.splice(0, mockTemplates.length, { ...mockTemplate, isDocumentEmpty: false });
  mockDatabase[permission] = permission === 'readOnly';
  try {
    mountPage(doc);
    expect(screen.queryByTestId('blank-page-new-template')).toBeNull();
    openMenu();
    expect(screen.queryByTestId('apply-template')).toBeNull();
    expect(screen.queryByTestId('blank-page-templates')).toBeNull();
  } finally {
    mockDatabase[permission] = permission === 'canWrite';
  }
});

it('hides New template when pending typing makes the page nonempty before the click', () => {
  const doc = new Y.Doc() as YDoc;

  initializeDocumentStructure(doc, true, doc.guid);
  mockTemplates.splice(0);
  const editor = mountPage(doc);

  jest.mocked(editor.flushLocalChanges).mockImplementationOnce(() => {
    const { blocks, page } = templatePage(doc);

    Array.from(blocks.values())
      .find((block) => block !== page)!
      .set(YjsEditorKey.block_type, 'heading');
  });
  fireEvent.click(screen.getByTestId('blank-page-new-template'));
  expect(screen.queryByTestId('blank-page-templates')).toBeNull();
  expect(screen.queryByTestId('database-template-editor')).toBeNull();
  expect(mockCommit).not.toHaveBeenCalled();
});

it('keeps native checkbox semantics and clears choices when switching templates in the menu', async () => {
  mockTemplates.splice(
    0,
    mockTemplates.length,
    { ...mockTemplate, isDocumentEmpty: false },
    { ...mockTemplate, templateId: 'second', name: 'Team notes', isDocumentEmpty: false }
  );
  mountPage(new Y.Doc());
  chooseApply();
  fireEvent.click(screen.getByRole('checkbox', { name: /Apply saved properties/ }));
  expect(screen.getByTestId('checkbox-checked-icon')).toBeTruthy();
  const source = screen.getByRole('button', { name: 'Template' });

  fireEvent.keyDown(source, { key: 'Enter' });
  expect(await screen.findByRole('menuitemradio', { name: 'Weekly review', checked: true })).toBeTruthy();
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Team notes' }));
  expect(source.textContent).toContain('Team notes');
  expect(screen.getByRole('button', { name: 'Append content' })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: /Apply saved properties/, checked: false })).toBeTruthy();
  expect(screen.queryByTestId('checkbox-checked-icon')).toBeNull();
});

it('keeps Apply open if a two-way target is unavailable', async () => {
  mockUpdateRelation.mockResolvedValueOnce('cancelled');
  open({ ...mockTemplate, isDocumentEmpty: true, defaultCells: { links: { type: 'relation', value: ['missing'] } } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Apply saved properties/ }));
  fireEvent.click(screen.getByTestId('confirm-apply-template'));
  expect((await screen.findByRole('alert')).textContent).toContain('Your page is unchanged');
  expect(mockUpdateRelation).toHaveBeenCalledWith('row', 'links', { insertedRowIds: ['missing'], removedRowIds: [] });
  expect(screen.getByRole('dialog')).toBeTruthy();
});
