import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import { WorkspaceService } from '@/application/services/domains';
import { YjsDatabaseKey } from '@/application/types';
import { DashboardWidgetContext, WIDGET_VIEW_ID } from '@/components/database/__tests__/DashboardWidgetContext';

import PersonCellMenu from '../PersonCellMenu';

let mockViewId = 'grid-view';
let mockField: { field?: Y.Map<unknown>; clock: number } = { clock: 0 };
const mockUpdate = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/database-yjs', () => ({
  useCellSelector: () => ({ data: 'Roadmap' }),
  useDatabaseViewId: () => mockViewId,
  useFieldSelector: () => mockField,
  usePrimaryFieldId: () => 'title',
}));
jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateCellDispatch: () => mockUpdate }));
jest.mock('@/application/services/domains', () => ({
  WorkspaceService: { updatePageMention: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('@/components/app/app.hooks', () => ({ useCurrentWorkspaceId: () => 'workspace' }));
jest.mock('@/components/database/components/template/TemplateProperty', () => ({
  TemplatePropertyOptions: () => null,
  useTemplateProperty: () => undefined,
}));
jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => ({
  useMentionableUsersWithAutoFetch: () => ({
    loading: false,
    users: [{ person_id: 'alice', name: 'Alice', email: '', avatar_url: '' }],
  }),
}));

const web = { is_single_select: false, fill_with_creator: false, disable_notification: false, persons: '[]' };
const desktop = (settings: object) => ({ content: JSON.stringify({ ...web, persons: [], ...settings }) });

/** A Person property with these settings. */
function personField(settings: object) {
  const field = new Y.Doc().getMap<unknown>('field');

  field.set(YjsDatabaseKey.type, FieldType.Person);
  field.set(YjsDatabaseKey.type_option, new Y.Map([[String(FieldType.Person), new Y.Map(Object.entries(settings))]]));
  return field;
}

beforeEach(() => {
  mockViewId = 'grid-view';
  mockField = { clock: 0 };
  mockUpdate.mockClear();
  jest.mocked(WorkspaceService.updatePageMention).mockClear();
});

it.each([
  ['the current view', 'board-view', 'board-view'],
  ['a tab of the database instead of the view of a widget', WIDGET_VIEW_ID, 'grid-view'],
])('notifies a new assignee with %s', async (_, currentViewId, notifiedViewId) => {
  mockViewId = currentViewId;
  render(
    <DashboardWidgetContext tabId='grid-view'>
      <PersonCellMenu open fieldId='people' rowId='row' selectedUserIds={[]} onOpenChange={jest.fn()} />
    </DashboardWidgetContext>
  );

  fireEvent.click(screen.getByTestId('person-option-alice'));
  await waitFor(() => expect(WorkspaceService.updatePageMention).toHaveBeenCalledTimes(1));
  expect(WorkspaceService.updatePageMention).toHaveBeenCalledWith(
    'workspace',
    notifiedViewId,
    expect.objectContaining({ person_id: 'alice', row_id: 'row', view_name: 'Roadmap' })
  );
});

it.each([
  ['several people', desktop({}), ['bob', 'alice'], true],
  ['one person', desktop({ is_single_select: true }), ['alice'], true],
  ['no notification', desktop({ disable_notification: true }), ['bob', 'alice'], false],
  ['the settings of a property that was added on Web', web, ['bob', 'alice'], true],
  [
    'later settings from the desktop app',
    { ...web, ...desktop({ is_single_select: true, disable_notification: true }) },
    ['alice'],
    false,
  ],
])('follows a property with %s', async (_, settings, saved, notifies) => {
  mockField = { field: personField(settings), clock: 0 };
  render(<PersonCellMenu open fieldId='people' rowId='row' selectedUserIds={['bob']} onOpenChange={jest.fn()} />);
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe(String(notifies));

  fireEvent.click(screen.getByTestId('person-option-alice'));
  await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith(JSON.stringify(saved)));
  expect(WorkspaceService.updatePageMention).toHaveBeenCalledTimes(notifies ? 1 : 0);
});

it('tells people about an unsaved calendar event only once it is saved, unless they are removed again', async () => {
  const waiting = new Map<string, (title: string) => void>();
  const context = {
    notifyOnceSaved: (key, send) => void (send ? waiting.set(key, send) : waiting.delete(key)),
  } as DatabaseContextState;
  const menu = (selectedUserIds: string[]) => (
    <DatabaseContext.Provider value={context}>
      <PersonCellMenu open fieldId='people' rowId='event' selectedUserIds={selectedUserIds} onOpenChange={jest.fn()} />
    </DatabaseContext.Provider>
  );
  const { rerender } = render(menu([]));
  const alice = screen.getByTestId('person-option-alice');

  fireEvent.click(alice);
  expect(mockUpdate).toHaveBeenLastCalledWith('["alice"]');
  expect(waiting.size).toBe(1);
  expect(WorkspaceService.updatePageMention).not.toHaveBeenCalled();

  rerender(menu(['alice']));
  fireEvent.click(alice);
  expect(waiting.size).toBe(0);

  rerender(menu([]));
  fireEvent.click(alice);
  waiting.forEach((send) => send('Kickoff'));
  await waitFor(() => expect(WorkspaceService.updatePageMention).toHaveBeenCalledTimes(1));
  expect(WorkspaceService.updatePageMention).toHaveBeenCalledWith(
    'workspace',
    'grid-view',
    expect.objectContaining({ person_id: 'alice', row_id: 'event', view_name: 'Kickoff' })
  );
});

it('tells nobody who was replaced in an unsaved event with one person', () => {
  const notifyOnceSaved = jest.fn();

  mockField = { field: personField(desktop({ is_single_select: true })), clock: 0 };
  render(
    <DatabaseContext.Provider value={{ notifyOnceSaved } as unknown as DatabaseContextState}>
      <PersonCellMenu open fieldId='people' rowId='event' selectedUserIds={['bob']} onOpenChange={jest.fn()} />
    </DatabaseContext.Provider>
  );
  fireEvent.click(screen.getByTestId('person-option-alice'));
  expect(notifyOnceSaved.mock.calls).toEqual([['people:bob'], ['people:alice', expect.any(Function)]]);
});

it('opens with the switch where the setting puts it', () => {
  const changes = new MutationObserver(jest.fn());

  changes.observe(document.body, { subtree: true, attributeFilter: ['aria-checked'] });
  mockField = { field: personField(desktop({ disable_notification: true })), clock: 0 };
  render(<PersonCellMenu open fieldId='people' rowId='row' selectedUserIds={[]} onOpenChange={jest.fn()} />);
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false');
  expect(changes.takeRecords()).toEqual([]);
  changes.disconnect();
});

it('follows a setting that somebody changes while the menu is open', () => {
  const field = personField(desktop({}));
  const menu = () => (
    <PersonCellMenu open fieldId='people' rowId='row' selectedUserIds={['bob']} onOpenChange={jest.fn()} />
  );

  mockField = { field, clock: 0 };
  const { rerender } = render(menu());

  (field.get(YjsDatabaseKey.type_option) as Y.Map<Y.Map<unknown>>)
    .get(String(FieldType.Person))
    ?.set(YjsDatabaseKey.content, desktop({ is_single_select: true }).content);
  mockField = { field, clock: 1 };
  rerender(menu());
  fireEvent.click(screen.getByTestId('person-option-alice'));
  expect(mockUpdate).toHaveBeenCalledWith('["alice"]');
});
