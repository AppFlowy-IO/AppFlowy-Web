import { act, fireEvent, render, screen } from '@testing-library/react';
import { toast } from 'sonner';

import { notifyConnectionsChanged } from '@/application/integrations/connection-events';
import { type CalendarEvent, CalendarReminders, fetchCalendarEvent } from '@/application/integrations/google-calendar';
import { fileCalendarMeeting } from '@/application/integrations/meeting-page';
import { requestMeetingStart } from '@/application/integrations/meeting-start';
import { RowPeekGuardRefContext } from '@/components/database/row-peek/RowPeekGuards';

import { GoogleCalendarIntegration } from '../GoogleCalendarIntegration';

let mockT = (key: string) => key;
let mockWorkspace = 'work';
let mockAvailable: boolean | undefined = true;
const mockToView = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));
jest.mock('sonner', () => ({ toast: { warning: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/application/integrations/google-calendar', () => ({
  CALENDAR_REMINDER_LEAD_MS: 90_000,
  calendarReminderKey: (event: CalendarEvent) => event.id + event.start,
  CalendarReminders: jest.fn(() => ({
    start: jest.fn(),
    setAvailable: jest.fn(),
    connectionsChanged: jest.fn(),
    refresh: jest.fn(),
    dispose: jest.fn(),
    dismiss: jest.fn(),
  })),
  fetchCalendarEvent: jest.fn(),
  reminderWindowEnd: (event: CalendarEvent) => event.end ?? Infinity,
}));
jest.mock('@/application/integrations/meeting-page', () => ({
  calendarMeetingPage: jest.fn(),
  fileCalendarMeeting: jest.fn(),
}));
jest.mock('@/application/integrations/meeting-start', () => ({ requestMeetingStart: jest.fn() }));
jest.mock('@/components/app/hooks/useMeetingEnabled', () => ({ useMeetingAvailability: () => mockAvailable }));
jest.mock('@/utils/server-info', () => ({
  ...jest.requireActual('@/utils/server-info'),
  getServerInfoSnapshot: () => ({ info: { enable_meeting: true } }),
}));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({ toView: mockToView }),
  useCurrentWorkspaceId: () => mockWorkspace,
  useUserWorkspaceInfo: () => ({ userId: 'alice', selectedWorkspace: { role: 1 } }),
}));

const event: CalendarEvent = {
  id: 'event',
  summary: 'Planning',
  start: 0,
  attendees: [],
  connectionId: 'calendar',
  workspaceId: 'work',
  meetUrl: 'https://meet.google.com/abc-defg-hij',
};

beforeEach(() => {
  jest.clearAllMocks();
  mockWorkspace = 'work';
  mockAvailable = true;
  mockT = (key: string) => key;
  jest.spyOn(window, 'open').mockReturnValue(null);
  jest.mocked(fileCalendarMeeting).mockResolvedValue({ viewId: 'note', documentId: 'note' });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function beginLaunch(guard?: () => Promise<boolean>) {
  let finish!: (value: CalendarEvent) => void;

  jest.mocked(fetchCalendarEvent).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const view = render(guard
    ? <RowPeekGuardRefContext.Provider value={{ current: guard }}><GoogleCalendarIntegration /></RowPeekGuardRefContext.Provider>
    : <GoogleCalendarIntegration />);
  const show = jest.mocked(CalendarReminders).mock.calls[0][2];

  await act(async () => show(event));
  fireEvent.click(screen.getByText('document.aiMeeting.startTranscribing'));
  const signal = jest.mocked(fetchCalendarEvent).mock.calls[0][1];

  return { view, signal, finish };
}

it.each([false, true])('respects a draft veto before following a reminder (already filed: %s)', async (filed) => {
  const guard = jest.fn().mockResolvedValueOnce(filed).mockResolvedValue(false);
  const tab = { close: jest.fn(), location: { replace: jest.fn() } };

  jest.mocked(window.open).mockReturnValueOnce(tab as unknown as Window);
  const { finish } = await beginLaunch(guard);

  await act(async () => finish(event));
  expect(fileCalendarMeeting).toHaveBeenCalledTimes(filed ? 1 : 0);
  expect(guard).toHaveBeenCalledTimes(filed ? 2 : 1);
  expect(jest.mocked(CalendarReminders).mock.results[0].value.dismiss).not.toHaveBeenCalled();
  expect(requestMeetingStart).not.toHaveBeenCalled();
  expect(mockToView).not.toHaveBeenCalled();
  expect(tab.location.replace).not.toHaveBeenCalled();
  expect(tab.close).toHaveBeenCalledTimes(1);
  if (filed) {
    expect(toast.warning).toHaveBeenCalledWith('meetings.savedWithoutOpening');
    guard.mockResolvedValue(true);
    jest.mocked(fetchCalendarEvent).mockResolvedValueOnce(event);
    await act(async () => { fireEvent.click(screen.getByText('document.aiMeeting.startTranscribing')); });
    expect(fileCalendarMeeting).toHaveBeenCalledTimes(1);
    expect(mockToView).toHaveBeenCalledWith('note', undefined);
    expect(requestMeetingStart).toHaveBeenCalledTimes(1);
  }
});

it('keeps the reminder and pending launch through a change of language', async () => {
  const { view, signal, finish } = await beginLaunch();

  mockT = (key) => 'ja-' + key;
  view.rerender(<GoogleCalendarIntegration />);
  expect(CalendarReminders).toHaveBeenCalledTimes(1);
  expect(signal?.aborted).toBe(false);
  const start = screen.getByText('ja-document.aiMeeting.startTranscribing');

  expect(start.hasAttribute('disabled')).toBe(true);
  await act(async () => finish(event));
  expect(jest.mocked(fileCalendarMeeting).mock.calls[0][4]).toBe('ja-document.aiMeeting.meetingSpace');
  expect(mockToView).toHaveBeenCalledWith('note', undefined);
  expect(start.hasAttribute('disabled')).toBe(false);
});

it('aborts the previous launch when the workspace changes and ignores its late reply', async () => {
  const { view, signal, finish } = await beginLaunch();

  mockWorkspace = 'other';
  view.rerender(<GoogleCalendarIntegration />);
  expect(signal?.aborted).toBe(true);
  await act(async () => finish(event));
  expect(fileCalendarMeeting).not.toHaveBeenCalled();
  expect(mockToView).not.toHaveBeenCalled();
  const show = jest.mocked(CalendarReminders).mock.calls[1][2];

  await act(async () => show({ ...event, workspaceId: 'other' }));
  expect(screen.getByText('document.aiMeeting.startTranscribing').hasAttribute('disabled')).toBe(false);
});

it('ignores a disconnected calendar’s late response and allows a new launch', async () => {
  const { signal, finish } = await beginLaunch();

  act(() => notifyConnectionsChanged('other'));
  expect(signal?.aborted).toBe(false);
  act(() => notifyConnectionsChanged('work'));
  expect(signal?.aborted).toBe(true);
  await act(async () => finish(event));
  expect(fileCalendarMeeting).not.toHaveBeenCalled();
  expect(mockToView).not.toHaveBeenCalled();
  jest.mocked(fetchCalendarEvent).mockResolvedValueOnce(event);
  await act(async () => { fireEvent.click(screen.getByText('document.aiMeeting.startTranscribing')); });
  expect(mockToView).toHaveBeenCalledWith('note', undefined);
});

it('cancels the scoped recording focus request when navigation fails', async () => {
  const cancel = jest.fn();
  const { finish } = await beginLaunch();

  jest.mocked(requestMeetingStart).mockReturnValueOnce(cancel);
  mockToView.mockRejectedValueOnce(new Error('workspace changed'));
  await act(async () => finish(event));
  expect(requestMeetingStart).toHaveBeenCalledWith({ workspaceId: 'work', userId: 'alice', documentId: 'note' });
  expect(cancel).toHaveBeenCalledTimes(1);
});

it('keeps the reminder through a discovery failure but blocks new launches until confirmed', async () => {
  const { view, finish } = await beginLaunch();
  const service = jest.mocked(CalendarReminders).mock.results[0].value;

  mockAvailable = undefined;
  view.rerender(<GoogleCalendarIntegration />);
  await act(async () => finish(event));
  expect(service.setAvailable).toHaveBeenLastCalledWith(false);
  expect(screen.getByText('document.aiMeeting.startTranscribing').hasAttribute('disabled')).toBe(true);
  expect(fileCalendarMeeting).not.toHaveBeenCalled();
  expect(service.dispose).not.toHaveBeenCalled();

  mockAvailable = true;
  view.rerender(<GoogleCalendarIntegration />);
  expect(service.setAvailable).toHaveBeenLastCalledWith(true);
  expect(CalendarReminders).toHaveBeenCalledTimes(1);
  expect(screen.getByText('document.aiMeeting.startTranscribing').hasAttribute('disabled')).toBe(false);

  mockAvailable = false;
  view.rerender(<GoogleCalendarIntegration />);
  expect(service.dispose).toHaveBeenCalled();
  expect(screen.queryByRole('status')).toBeNull();
});

it('dismisses a stale occurrence and refreshes the schedule when Google moves the meeting', async () => {
  const close = jest.fn();

  jest.mocked(window.open).mockReturnValueOnce({ close } as unknown as Window);
  const { finish } = await beginLaunch();
  const service = jest.mocked(CalendarReminders).mock.results[0].value;

  await act(async () => finish({ ...event, start: Date.now() + 24 * 60 * 60_000 }));
  expect(close).toHaveBeenCalled();
  expect(service.dismiss).toHaveBeenCalledWith(event);
  expect(service.refresh).toHaveBeenCalledTimes(1);
  expect(fileCalendarMeeting).not.toHaveBeenCalled();
  expect(requestMeetingStart).not.toHaveBeenCalled();
  expect(mockToView).not.toHaveBeenCalled();
});

it('updates the label at start and expires a visible reminder independently of polling', async () => {
  jest.useFakeTimers();
  render(<GoogleCalendarIntegration />);
  const service = jest.mocked(CalendarReminders).mock.results[0].value;
  const show = jest.mocked(CalendarReminders).mock.calls[0][2];
  const upcoming = { ...event, start: Date.now() + 15_000, end: Date.now() + 25_000 };

  await act(async () => show(upcoming));
  expect(screen.getByText('document.aiMeeting.calendarReminder')).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(15_000); });
  expect(screen.getByText('document.aiMeeting.calendarStarted')).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(service.dismiss).toHaveBeenCalledWith(upcoming);
});
