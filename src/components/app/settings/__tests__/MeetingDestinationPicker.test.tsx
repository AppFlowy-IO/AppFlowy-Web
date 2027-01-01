import { fireEvent, render, screen } from '@testing-library/react';

import { meetingDestinationForView } from '@/application/integrations/meeting-filing';
import { type View, ViewLayout } from '@/application/types';
import { useAppOutline } from '@/components/app/app.hooks';
import { useWorkspaceDatabases } from '@/components/database/dashboard/hooks/useWorkspaceDatabases';

import { MeetingDestinationOptions, MeetingDestinationPicker } from '../MeetingDestinationPicker';

const mockTab = { kind: 'database' as const, id: 'tab', databaseId: 'db', name: 'Planning' };

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/hooks/useMeetingDatabaseCreation', () => ({
  useMeetingDatabaseCreation: () => ({ enabled: true }),
}));
jest.mock('../MeetingDatabaseDialog', () => ({
  MeetingDatabaseDialog: ({ onCreated }: { onCreated: (destination: typeof mockTab) => void }) => (
    <button onClick={() => onCreated(mockTab)}>Finish creating</button>
  ),
}));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({ loadViewMeta: jest.fn() }),
  useCurrentWorkspaceId: () => 'work',
  useAppOutline: jest.fn(() => [{ view_id: 'container', name: 'Planning', extra: { is_database_container: true } }]),
}));
jest.mock('@/application/integrations/meeting-filing', () => ({
  meetingDestinationForView: jest.fn(() => mockTab),
  sameMeetingDestination: () => false,
}));
jest.mock('@/application/db', () => ({}));
jest.mock('@/application/services/js-services/http/view-api', () => ({}));
jest.mock('@/application/services/domains/view', () =>
  jest.requireActual('@/application/services/js-services/workspace-database-catalog')
);
jest.mock('@/application/integrations/meeting-settings', () => ({}));
jest.mock('@/components/database/dashboard/hooks/useWorkspaceDatabases', () => ({
  useWorkspaceDatabases: jest.fn(() => ({ databases: [], loading: false })),
}));

it('defers outline and catalog work until opened and keeps a saved container selected', async () => {
  const onChange = jest.fn();
  const props = { value: { ...mockTab, id: 'container' }, container: null, disabled: false, onChange };
  const view = render(<MeetingDestinationPicker {...props} />);

  view.rerender(<MeetingDestinationPicker {...props} />);
  expect(useAppOutline).not.toHaveBeenCalled();
  expect(useWorkspaceDatabases).not.toHaveBeenCalled();
  expect(meetingDestinationForView).not.toHaveBeenCalled();
  const trigger = screen.getByRole('button');

  expect(trigger.textContent).toContain('Planning');
  fireEvent.click(trigger);
  const selected = await screen.findByRole('button', { pressed: true });

  expect(selected.textContent).toContain('Planning');
  expect(meetingDestinationForView).toHaveBeenCalled();
  fireEvent.click(selected);
  expect(onChange).toHaveBeenCalledWith(mockTab);
  jest.mocked(meetingDestinationForView).mockClear();
  view.rerender(<MeetingDestinationPicker {...props} />);
  expect(meetingDestinationForView).not.toHaveBeenCalled();
});

it('explains the existing database requirement without replacing a saved page in an empty workspace', async () => {
  jest.mocked(useAppOutline).mockReturnValue([]);
  const onChange = jest.fn();

  render(
    <MeetingDestinationPicker
      value={{ kind: 'page', id: 'legacy', name: 'Legacy page' }}
      container={null}
      disabled={false}
      onChange={onChange}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: /Legacy page/ }));
  expect((await screen.findByRole('status')).textContent).toBe('settings.meetingNotes.noDatabases');
  expect(onChange).not.toHaveBeenCalled();
});

it('selects a newly created tab as a draft only when the caller offers creation', async () => {
  const onChange = jest.fn();

  render(<MeetingDestinationPicker allowCreate disabled={false} container={null} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button'));
  fireEvent.click(await screen.findByRole('button', { name: 'settings.meetingNotes.createDatabase' }));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Finish creating' }));
  expect(onChange).toHaveBeenCalledWith(mockTab);
});

it('offers only linked or dedicated databases in the meeting-only destination picker', () => {
  const onChange = jest.fn();

  jest.mocked(useAppOutline).mockReturnValue([
    { view_id: 'container', name: 'Planning', extra: { is_database_container: true, database_kind: 'meeting' } },
    { view_id: 'linked', name: 'Linked' },
    { view_id: 'ordinary', name: 'Ordinary' },
  ] as View[]);
  jest.mocked(meetingDestinationForView).mockImplementation((view) => ({
    ...mockTab,
    id: view.view_id + '-tab',
    databaseId: view.view_id,
    name: view.name,
  }));
  render(<MeetingDestinationOptions purpose='move' sources={{ linked: 'linked-tab' }} onChange={onChange} />);
  expect(meetingDestinationForView).toHaveBeenCalledWith(
    expect.objectContaining({ view_id: 'linked' }), undefined, undefined, 'move'
  );
  expect(screen.queryByRole('button', { name: /Ordinary/ })).toBeNull();
  expect(screen.getByRole('button', { name: /Linked/ })).toBeTruthy();
  expect(
    screen.getByRole('button', { name: /Planning/ }).contains(screen.getByTestId('meeting-note-database-icon'))
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Planning/ }));
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'container-tab', databaseId: 'container' }));
});

it('offers the saved secondary tab and rejects a fallback when that tab is locked', () => {
  const onChange = jest.fn();
  const options = () => (
    <MeetingDestinationOptions purpose='move' value={mockTab} sources={{ other: 'secondary' }} onChange={onChange} />
  );
  const tab = { layout: ViewLayout.Grid, parent_view_id: 'folder', extra: { database_id: 'other' } };
  const outline = (locked: boolean) => [{
    view_id: 'folder', name: 'Roadmap', layout: ViewLayout.Grid,
    extra: { is_database_container: true, database_id: 'other' },
    children: [{ ...tab, view_id: 'primary' }, { ...tab, view_id: 'secondary', is_locked: locked }],
  }] as View[];

  jest.mocked(useAppOutline).mockReturnValue(outline(false));
  jest.mocked(meetingDestinationForView).mockImplementation(
    jest.requireActual('@/application/integrations/meeting-filing').meetingDestinationForView
  );
  const { rerender } = render(options());

  fireEvent.click(screen.getByRole('button', { name: /Roadmap/ }));
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ databaseId: 'other', id: 'secondary' }));
  jest.mocked(useAppOutline).mockReturnValue(outline(true));
  rerender(options());
  expect(screen.queryByRole('button', { name: /Roadmap/ })).toBeNull();
});

it('finds unlinked meeting containers from the catalog with collapsed and shallow outlines', () => {
  const common = { layout: ViewLayout.Grid, embedded: false, icon: null };
  const databases = ['Collapsed', 'Shallow', 'Ordinary'].map((name) => ({
    database_id: name,
    views: [
      {
        ...common,
        view_id: name,
        name,
        is_container: true,
        parent_view_id: 'space',
        database_kind: name === 'Ordinary' ? undefined : 'meeting',
      },
      { ...common, view_id: name + '-tab', name: 'Grid', is_container: false, parent_view_id: name },
    ],
  }));

  jest.mocked(useAppOutline).mockReturnValue([
    { view_id: 'Shallow', name: 'Shallow', extra: { is_database_container: true } },
  ] as View[]);
  jest.mocked(useWorkspaceDatabases).mockReturnValue({ databases, loading: false, error: null });
  jest.mocked(meetingDestinationForView).mockImplementation((view) => ({
    ...mockTab,
    id: view.view_id + '-tab',
    databaseId: view.view_id,
    name: view.name,
  }));
  render(<MeetingDestinationOptions purpose='move' onChange={jest.fn()} />);
  expect(screen.getByRole('button', { name: /Collapsed/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Shallow/ })).toBeTruthy();
  expect(screen.getAllByTestId('meeting-note-database-icon')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: /Ordinary/ })).toBeNull();
});
