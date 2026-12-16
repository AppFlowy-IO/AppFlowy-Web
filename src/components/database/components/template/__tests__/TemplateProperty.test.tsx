import { fireEvent, render, screen } from '@testing-library/react';
import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs/database.type';
import type { TemplateDraft } from '@/application/database-yjs/template/draft';
import { fieldsKey, templatePage, variablesKey } from '@/application/database-yjs/template/variables';
import { initializeDocumentStructure } from '@/application/slate-yjs/utils/yjs';
import { YDoc } from '@/application/types';

import DateTimeCellPicker from '../../cell/date/DateTimeCellPicker';
import PersonCellMenu from '../../cell/person/PersonCellMenu';
import { TemplateParentContext } from '../TemplateParentContext';
import { TemplatePropertyOptions, TemplatePropertyValue, useTemplateProperty } from '../TemplateProperty';

const mockUpdate = jest.fn();
const mockNotify = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue: string }) => options?.defaultValue ?? key }),
}));
jest.mock('@/application/database-yjs', () => ({
  FieldType: { DateTime: 2 },
  useCellSelector: () => ({}),
  useDatabaseViewId: () => 'view',
  usePrimaryFieldId: () => 'title',
  useDatabaseViewLayout: () => 0,
  useDatabaseContext: () => ({ templateEditingRowId: 'draft' }),
  useFieldSelector: () => ({}),
  getTypeOptions: jest.fn(),
  getFieldDateTimeFormats: () => ({ dateFormat: 0, timeFormat: 0 }),
}));
jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateCellDispatch: () => mockUpdate }));
jest.mock('@/application/services/domains', () => ({ WorkspaceService: { updatePageMention: () => mockNotify() } }));
jest.mock('@/components/app/app.hooks', () => ({ useCurrentWorkspaceId: () => 'workspace' }));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUser: () => undefined }));
jest.mock('../../cell/date/DateTimeFormatMenu', () => () => null);
jest.mock('../../cell/person/useMentionableUsers', () => ({
  useMentionableUsersWithAutoFetch: () => ({ users: [{ name: 'Pat', person_id: 'pat' }] }),
}));

function setup() {
  jest.clearAllMocks();
  const doc = new Y.Doc() as YDoc;

  initializeDocumentStructure(doc, true, doc.guid);
  return {
    documentId: doc.guid,
    databaseId: 'db',
    depth: 1,
    changed: jest.fn(),
    draft: { doc, rowId: 'draft' } as TemplateDraft,
  };
}

it('lets a template switch dates and return to the saved cell without rewriting it', () => {
  const parent = setup();
  const close = jest.fn();
  const read = () => templatePage(parent.draft.doc).data[fieldsKey];

  render(
    <TemplateParentContext.Provider value={parent}>
      <DateTimeCellPicker
        open
        cell={{ data: '1743408000', fieldType: FieldType.DateTime, createdAt: 0, lastModified: 0 }}
        fieldId='date'
        rowId='draft'
        updateCell={mockUpdate}
        onOpenChange={close}
      />
    </TemplateParentContext.Provider>
  );
  expect(screen.queryByTestId('template-mention-@me')).toBeNull();
  const input = screen.getByTestId<HTMLInputElement>('datetime-date-input');
  const saved = input.value;

  expect(saved).not.toBe('');
  for (const token of ['@today', '@now', '@today+7']) {
    fireEvent.click(screen.getByTestId('template-mention-' + token));
    expect(read()).toEqual({ date: token });
    const selected = screen.getByTestId('template-mention-' + token);

    expect(selected.getAttribute('aria-pressed')).toBe('true');
    expect(selected.querySelector('[data-slot="dropdown-menu-tick"]')).toBeTruthy();
    expect(document.querySelectorAll('[data-slot="dropdown-menu-tick"]')).toHaveLength(1);
  }

  fireEvent.click(screen.getByTestId('template-use-saved-value'));
  expect(input.value).toBe(saved);
  expect(read()).toBeUndefined();
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(close).toHaveBeenLastCalledWith(false);
});

it('shows the fixed choice after converting a date with an existing marker to a person', () => {
  const parent = setup();

  templatePage(parent.draft.doc).page.set('data', JSON.stringify({ [fieldsKey]: { owner: '@now' } }));
  render(
    <TemplateParentContext.Provider value={parent}>
      <PersonCellMenu open fieldId='owner' rowId='draft' onOpenChange={jest.fn()} selectedUserIds={[]} />
    </TemplateParentContext.Provider>
  );
  expect(screen.getByRole('button', { name: 'Use a fixed value', pressed: true })).toBeTruthy();
  expect(screen.queryByText('Now')).toBeNull();
  fireEvent.click(screen.getByTestId('template-mention-@me'));
  expect(templatePage(parent.draft.doc).data[fieldsKey]).toEqual({ owner: '@me' });
});

it('never notifies a draft assignee, and keeps embedded row assignment unchanged', () => {
  const parent = setup();
  const picker = (rowId: string) => (
    <TemplateParentContext.Provider value={parent}>
      <PersonCellMenu open fieldId='owner' rowId={rowId} onOpenChange={jest.fn()} selectedUserIds={[]} />
    </TemplateParentContext.Provider>
  );
  const { rerender } = render(picker('draft'));

  expect(screen.queryByTestId('template-mention-@today')).toBeNull();
  expect(screen.queryByRole('switch')).toBeNull();
  fireEvent.click(screen.getByTestId('template-mention-@me'));
  expect(templatePage(parent.draft.doc).data[fieldsKey]).toEqual({ owner: '@me' });
  expect(mockUpdate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('person-option-pat'));
  expect(templatePage(parent.draft.doc).data[fieldsKey]).toBeUndefined();
  expect(mockUpdate).toHaveBeenCalledWith('["pat"]');
  expect(mockNotify).not.toHaveBeenCalled();

  rerender(picker('embedded'));
  expect(screen.queryByTestId('template-mention-@me')).toBeNull();
  expect(screen.getByRole('switch')).toBeTruthy();
  fireEvent.click(screen.getByTestId('person-option-pat'));
  expect(mockNotify).toHaveBeenCalledTimes(1);
  expect(parent.changed).toHaveBeenCalledTimes(2);
});

it('only offers This row on a self-relation in the template row and keeps other property choices intact', () => {
  const parent = setup();
  const { doc } = parent.draft;

  templatePage(doc).page.set('data', JSON.stringify({ [fieldsKey]: { owner: '@me' } }));
  const close = jest.fn();

  function Picker({ id, target }: { id: string; target: string }) {
    const property = useTemplateProperty(id, 'related', FieldType.Relation, target);

    if (!property) return null;
    return (
      <>
        {property.selected && <TemplatePropertyValue token={property.selected} />}
        <TemplatePropertyOptions property={property} onOpenChange={close} />
      </>
    );
  }

  const picker = (id: string, target: string) => (
    <TemplateParentContext.Provider value={parent}>
      <Picker id={id} target={target} />
    </TemplateParentContext.Provider>
  );
  const { rerender, unmount } = render(picker('ordinary', 'db'));

  expect(screen.queryByRole('button')).toBeNull();
  rerender(picker('draft', 'projects'));
  expect(screen.queryByRole('button')).toBeNull();
  rerender(picker('draft', 'db'));
  const choice = screen.getByRole('button', { name: 'This row' });
  const fixed = screen.getByRole('button', { name: 'Use a fixed value', pressed: true });

  expect(fixed.querySelector('[data-slot="dropdown-menu-tick"]')).toBeTruthy();

  expect(screen.queryByText('@this_page')).toBeNull();
  expect(screen.queryByText('Today')).toBeNull();
  fireEvent.click(choice);
  expect(close).toHaveBeenCalledWith(false);
  expect(choice.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getAllByText('This row')).toHaveLength(2);
  expect(templatePage(doc).data[fieldsKey]).toEqual({ owner: '@me', related: '@this_page' });
  expect(templatePage(doc).data[variablesKey]).toBeUndefined();
  expect(fixed.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(fixed);
  expect(fixed.getAttribute('aria-pressed')).toBe('true');
  expect(choice.getAttribute('aria-pressed')).toBe('false');
  expect(templatePage(doc).data[fieldsKey]).toEqual({ owner: '@me' });
  expect(parent.changed).toHaveBeenCalledTimes(2);
  unmount();
  doc.destroy();
});
