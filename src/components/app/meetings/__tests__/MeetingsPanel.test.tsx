import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { loadUpcomingMeetings } from '@/application/integrations/google-calendar';
import { fileCalendarMeeting } from '@/application/integrations/meeting-page';
import { notify } from '@/components/_shared/notify';

import { MeetingNotes } from '../MeetingNotes';
import MeetingsPanel from '../MeetingsPanel';

const mockToView = jest.fn();
const mockPrepare = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@/components/app/app.hooks', () => ({ useAppOperations: () => ({ toView: mockToView }) }));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUserOptional: () => undefined }));
jest.mock('@/components/_shared/notify', () => ({ notify: { warning: jest.fn(), error: jest.fn() } }));
jest.mock('@/components/database/row-peek/RowPeekLayout', () => ({
  useRowPeekLayout: () => ({ owner: null, prepareNavigation: mockPrepare }),
}));
jest.mock('@/application/integrations/google-calendar', () => ({
  calendarReminderKey: ({ id }: { id: string }) => id,
  loadUpcomingMeetings: jest.fn(async () => ({ connected: true, incomplete: false, events: [], sources: [] })),
}));
jest.mock('@/application/integrations/meeting-page', () => ({
  calendarMeetingPage: jest.fn(),
  fileCalendarMeeting: jest.fn(),
}));
jest.mock('../MeetingSection', () => ({
  ...jest.requireActual('../MeetingSection'),
  MeetingLabel: ({ title }: { title: string }) => <span>{title}</span>,
}));
jest.mock('../MeetingNotes', () => ({
  MeetingNotes: jest.fn(({ onCreate, busy }: { onCreate: () => void; busy: boolean }) => (
    <button disabled={busy} onClick={onCreate}>
      New meeting
    </button>
  )),
}));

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
