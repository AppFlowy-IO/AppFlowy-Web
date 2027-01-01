import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

import { fetchCalendarEvent, loadUpcomingMeetings } from '@/application/integrations/google-calendar';
import { openCalendarMeeting } from '@/application/integrations/meeting-calendar-launch';
import { MeetingDestinationUnavailable } from '@/application/integrations/meeting-destination-trash';
import { fileCalendarMeeting } from '@/application/integrations/meeting-page';
import { notify } from '@/components/_shared/notify';
import { PageEva } from '@/components/editor/components/blocks/ai-meeting/PageEva';

import { MeetingNotes } from '../MeetingNotes';
import MeetingsPanel from '../MeetingsPanel';

const mockToView = jest.fn();
const mockRestore = jest.fn();
const mockTrash = jest.fn();
const mockPrepare = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({ toView: mockToView, restorePage: mockRestore, loadTrashViews: mockTrash }),
}));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUserOptional: () => undefined }));
jest.mock('@/components/_shared/notify', () => ({ notify: { warning: jest.fn(), error: jest.fn() } }));
jest.mock('@/components/database/row-peek/RowPeekLayout', () => ({
  useRowPeekLayout: () => ({ owner: null, prepareNavigation: mockPrepare }),
}));
jest.mock('@/application/integrations/google-calendar', () => ({
  fetchCalendarEvent: jest.fn(),
  calendarReminderKey: ({ id }: { id: string }) => id,
  loadUpcomingMeetings: jest.fn(async () => ({ connected: true, incomplete: false, events: [], sources: [] })),
}));
jest.mock('@/application/integrations/meeting-calendar-launch', () => ({ openCalendarMeeting: jest.fn() }));
jest.mock('@/application/integrations/meeting-page', () => ({
  calendarMeetingPage: jest.fn(),
  fileCalendarMeeting: jest.fn(),
}));
jest.mock('../MeetingSection', () => ({
  ...jest.requireActual('../MeetingSection'),
  MeetingLabel: ({ title }: { title: string }) => <span>{title}</span>,
}));
jest.mock('@/components/editor/components/blocks/ai-meeting/PageEva', () => ({ PageEva: jest.fn(() => null) }));
jest.mock('../MeetingNotes', () => ({
  MeetingNotes: jest.fn(({ onCreate, busy }: { onCreate: () => void; busy: boolean }) => (
    <button disabled={busy} onClick={onCreate}>
      New meeting
    </button>
  )),
}));

it.each(['notes', 'transcript', 'summary', 'page', 'database'] as const)(
  'opens an authorized %s citation from Meetings in the cited row without copying private content',
  async (meeting_section) => {
    function Route() {
      const { pathname, search } = useLocation();

      return <output>{pathname + search}</output>;
    }

    const home = '/app/work/meetings';
    const source = {
      source_id: 'row', view_id: 'tab', title: 'Private meeting', block_id: 'p&2', meeting_section, revision: 'rev',
    };

    mockPrepare.mockResolvedValueOnce(false).mockResolvedValue(true);
    render(
      <MemoryRouter initialEntries={[home]}>
        <MeetingsPanel workspaceId='work' userId='user' canCreate onSavingChange={jest.fn()} />
        <Route />
      </MemoryRouter>
    );
    await screen.findByText('meetings.noUpcoming');
    const props = jest.mocked(PageEva).mock.calls.at(-1)![0];

    expect(props).toMatchObject({ workspaceId: 'work', sourceId: 'work', readOnly: true });
    const controller = new AbortController();

    await act(async () => { await props.openMeetingSource!(source, controller.signal); });
    expect(screen.getByText(home)).toBeTruthy();
    controller.abort();
    await act(async () => { await props.openMeetingSource!(source, controller.signal); });
    expect(screen.getByText(home)).toBeTruthy();
    await act(async () => { await props.openMeetingSource!(source, new AbortController().signal); });
    const anchor = meeting_section === 'database' ? '' : '&blockId=p%262';

    expect(screen.getByText('/app/work/tab?r=row' + anchor)).toBeTruthy();
  }
);

it('skips notes renders during calendar updates but reflects creation permissions', async () => {
  jest.clearAllMocks();
  const events = Array.from({ length: 5 }, (_, index) => ({
    id: String(index),
    workspaceId: 'work',
    connectionId: 'calendar',
    summary: `Event ${index}`,
    start: Date.now() + 60_000 * index,
    meetUrl: 'https://meet.google.com/abc-defg-hij',
    attendees: [],
  }));

  jest.mocked(loadUpcomingMeetings).mockImplementationOnce(async (_, __, preview) => {
    preview?.(events.slice(0, 2));
    return { connected: true, incomplete: false, events, sources: [] };
  });
  const props = { workspaceId: 'work', userId: 'user', onSavingChange: jest.fn() };
  const { rerender } = render(<MeetingsPanel {...props} canCreate />, { wrapper: MemoryRouter });

  fireEvent.click(await screen.findByText('dashboard.picker.showMore'));
  expect(screen.getByText('Event 4')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'meetings.refresh' }));
  await screen.findByText('meetings.noUpcoming');
  expect(MeetingNotes).toHaveBeenCalledTimes(1);

  rerender(<MeetingsPanel {...props} canCreate={false} />);
  expect(screen.getByText('New meeting').hasAttribute('disabled')).toBe(true);
});

it.each(['before', 'during', 'never'])('guards a draft that blocks navigation %s creation', async (veto) => {
  jest.clearAllMocks();
  mockPrepare.mockResolvedValueOnce(veto !== 'before').mockResolvedValue(veto !== 'during');
  jest.mocked(fileCalendarMeeting).mockResolvedValue({ viewId: 'database', rowId: 'row', documentId: 'note' });
  render(
    <MemoryRouter>
      <MeetingsPanel workspaceId='work' userId='user' canCreate onSavingChange={jest.fn()} />
    </MemoryRouter>
  );

  await act(async () => { fireEvent.click(screen.getByText('New meeting')); });
  expect(mockPrepare).toHaveBeenCalledTimes(veto === 'before' ? 1 : 2);
  expect(fileCalendarMeeting).toHaveBeenCalledTimes(veto === 'before' ? 0 : 1);
  expect(notify.error).not.toHaveBeenCalled();
  if (veto === 'during') expect(notify.warning).toHaveBeenCalledWith('meetings.savedWithoutOpening');
  if (veto === 'never') expect(mockToView).toHaveBeenCalledWith('database', 'row');
  else expect(mockToView).not.toHaveBeenCalled();
});

describe('recovering the meeting note location', () => {
  const destination = { kind: 'database' as const, id: 'tab', databaseId: 'db', name: 'Old name' };
  const container = {
    view_id: 'container',
    name: 'My meetings',
    extra: { database_id: 'db', is_database_container: true },
    children: [],
    has_children: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrepare.mockResolvedValue(true);
    mockTrash.mockResolvedValue([container]);
    mockRestore.mockResolvedValue(undefined);
    jest.mocked(fileCalendarMeeting)
      .mockRejectedValueOnce(new MeetingDestinationUnavailable(destination, true))
      .mockResolvedValue({ viewId: 'tab', rowId: 'row', documentId: 'note' });
  });

  async function start() {
    const panel = render(
      <MeetingsPanel workspaceId='work' userId='user' canCreate onSavingChange={jest.fn()} />,
      { wrapper: MemoryRouter }
    );

    fireEvent.click(screen.getByText('New meeting'));
    await screen.findByRole('dialog');
    expect(notify.error).not.toHaveBeenCalled();
    expect(mockRestore).not.toHaveBeenCalled();
    return panel;
  }

  it('restores only the named container and retries once for the original tab', async () => {
    await start();
    expect(screen.getByText('meetings.restoreLocation')).toBeTruthy();
    const restore = screen.getByText('meetings.restoreAndRetry');

    fireEvent.click(restore);
    fireEvent.click(restore);
    await waitFor(() => expect(mockToView).toHaveBeenCalledWith('tab', 'row'));
    expect(mockRestore).toHaveBeenCalledTimes(1);
    expect(mockRestore).toHaveBeenCalledWith('container');
    expect(fileCalendarMeeting).toHaveBeenCalledTimes(2);
    expect(jest.mocked(fileCalendarMeeting).mock.calls[1][8]).toEqual(destination);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('refreshes the calendar invitation and starts a new launch after restoring', async () => {
    const invitation = {
      id: 'invite',
      workspaceId: 'work',
      connectionId: 'google',
      summary: 'Planning',
      start: Date.now() + 60_000,
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      attendees: [],
    };

    jest.mocked(loadUpcomingMeetings).mockResolvedValueOnce({
      events: [invitation], connected: true, incomplete: false, sources: [],
    });
    jest.mocked(fetchCalendarEvent).mockResolvedValue(invitation);
    jest.mocked(openCalendarMeeting).mockImplementation(async (_, __, create) => ({
      status: 'created', page: await create(jest.fn()),
    }));
    render(<MeetingsPanel workspaceId='work' userId='user' canCreate onSavingChange={jest.fn()} />, {
      wrapper: MemoryRouter,
    });
    fireEvent.click(await screen.findByText('meetings.prepare'));
    fireEvent.click(await screen.findByText('meetings.restoreAndRetry'));
    await waitFor(() => expect(mockToView).toHaveBeenCalledWith('tab', 'row'));
    expect(fetchCalendarEvent).toHaveBeenCalledTimes(2);
    expect(openCalendarMeeting).toHaveBeenCalledTimes(2);
    expect(mockRestore).toHaveBeenCalledTimes(1);
    expect(jest.mocked(fileCalendarMeeting).mock.calls[1][8]).toEqual(destination);
  });

  it('cancels without restoring or filing', async () => {
    await start();
    fireEvent.click(screen.getByText('button.cancel'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockRestore).not.toHaveBeenCalled();
    expect(fileCalendarMeeting).toHaveBeenCalledTimes(1);
  });

  it('keeps settings available if Trash cannot be read', async () => {
    mockTrash.mockRejectedValueOnce(new Error('offline'));
    await start();
    expect(screen.queryByText('meetings.restoreAndRetry')).toBeNull();
    expect(screen.getByText('meetings.filingFailed')).toBeTruthy();
    fireEvent.click(screen.getByText('meetings.settings'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it('does not restore ambiguous database copies', async () => {
    mockTrash.mockResolvedValueOnce([container, { ...container, view_id: 'another' }]);
    await start();
    expect(screen.queryByText('meetings.restoreAndRetry')).toBeNull();
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it('does not file if the restore fails', async () => {
    mockRestore.mockRejectedValueOnce(new Error('denied'));
    await start();
    fireEvent.click(screen.getByText('meetings.restoreAndRetry'));
    expect((await screen.findByRole('alert')).textContent).toBe('meetings.restoreFailed');
    expect(fileCalendarMeeting).toHaveBeenCalledTimes(1);
    expect(mockToView).not.toHaveBeenCalled();
  });

  it('does not loop on stale Trash metadata', async () => {
    await start();
    jest.mocked(fileCalendarMeeting).mockRejectedValueOnce(new MeetingDestinationUnavailable(destination, true));
    fireEvent.click(screen.getByText('meetings.restoreAndRetry'));
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('meetings.filingFailed'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockTrash).toHaveBeenCalledTimes(1);
    expect(fileCalendarMeeting).toHaveBeenCalledTimes(2);
  });

  it('stops before retrying after leaving the workspace', async () => {
    let finish!: () => void;

    mockRestore.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    const panel = await start();

    fireEvent.click(screen.getByText('meetings.restoreAndRetry'));
    await waitFor(() => expect(mockRestore).toHaveBeenCalledWith('container'));
    panel.unmount();
    await act(async () => { finish(); });
    expect(fileCalendarMeeting).toHaveBeenCalledTimes(1);
    expect(mockToView).not.toHaveBeenCalled();
  });
});
