import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ColoredRows } from '@/components/database/components/conditional-color/__tests__/ColoredRows';

import { Calendar } from '../FullCalendar';
import { MobileCalendar } from '../MobileCalendar';

const mockOpen = jest.fn();
const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockUndo = jest.fn();
const mockRetry = jest.fn();
const mockRendered = jest.fn();
const mockData = {
  loading: false,
  failed: false,
  retry: mockRetry,
  events: [
    ...Array.from({ length: 30 }, (_, index) => ({
      rowId: String(index),
      title: 'Deadline ' + (index + 1),
      start: new Date(2026, 11, 18),
      allDay: true,
      isRange: false,
    })),
    {
      rowId: 'range',
      title: 'Lab',
      start: new Date(2026, 11, 17),
      end: new Date(2026, 11, 19),
      allDay: true,
      isRange: true,
    },
  ],
  emptyEvents: [{ rowId: 'pending', title: 'Unscheduled task', allDay: true }],
};
let mockView = 'calendar';
let mockWorkspace = 'team';
let mockReadOnly = true;
let mockCalendarWrite = false;

jest.mock('@/application/database-yjs', () => ({
  useDatabaseContext: () => ({
    navigateToRow: mockOpen,
    activeViewId: mockView,
    workspaceId: mockWorkspace,
    databasePageId: 'course',
    onRendered: mockRendered,
    readOnly: mockReadOnly,
    canWrite: !mockReadOnly || mockCalendarWrite,
    canEditMobileCalendar: mockCalendarWrite,
  }),
  useCalendarEventsSelector: () => mockData,
  useCalendarLayoutSetting: () => ({ fieldId: 'due', firstDayOfWeek: 1 }),
  useCreateCalendarEvent: () => mockCreate,
  useFieldSelector: () => ({ field: { get: () => 2 } }),
  FieldType: { DateTime: 2 },
}));
jest.mock('@/application/database-yjs/dispatch/cell', () => ({ useUpdateStartEndTimeCells: () => mockUpdate }));
jest.mock('@/application/database-yjs/history', () => ({
  useDatabaseHistory: () => ({ canUndo: true, undo: mockUndo }),
}));
jest.mock('@/utils/platform', () => ({ getPlatform: () => ({ isMobile: true }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_: string, fallback: string) => fallback }) }));
jest.mock('../StickyCalendarToolbar', () => ({ StickyCalendarToolbar: () => null }));
jest.mock('../StickyWeekHeader', () => ({ StickyWeekHeader: () => null }));
jest.mock('../CalendarContent', () => ({ CalendarContent: () => null }));

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 11, 18, 12));
  jest.clearAllMocks();
  mockView = 'calendar';
  mockWorkspace = expect.getState().currentTestName ?? 'team';
  mockReadOnly = true;
  mockCalendarWrite = false;
  mockData.loading = false;
  mockData.failed = false;
});

afterEach(() => jest.useRealTimers());

const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

it('offers event actions while the surrounding editor stays read-only on mobile', () => {
  mockCalendarWrite = true;
  render(<Calendar />);
  expect(screen.getByRole('button', { name: 'Add event' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
});

it('browses a crowded day, a three-day range and an undated row without write controls', () => {
  render(<Calendar />);
  expect(mockRendered).toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /December 18, 2026.*31/ }).getAttribute('aria-current')).toBe('date');
  tap(/Deadline 30/);
  expect(mockOpen).toHaveBeenCalledWith('29');
  tap(/December 19, 2026/);
  expect(screen.getAllByText('Lab')).toHaveLength(1);
  expect(screen.queryByText('Deadline 30')).toBeNull();
  tap(/December 17, 2026/);
  expect(screen.getAllByText('Lab')).toHaveLength(1);
  tap('Unscheduled task');
  expect(mockOpen).toHaveBeenCalledWith('pending');
  expect(screen.queryByText('Add event')).toBeNull();
  expect(screen.queryByLabelText(/Move/)).toBeNull();
  expect(screen.queryByText('Undo')).toBeNull();
});

it('shows events in the color of their row, but not what has no date', () => {
  const colorOf = (title: string) => screen.getByText(title).closest('li')?.getAttribute('data-row-color');

  render(
    <ColoredRows color='Aqua'>
      <MobileCalendar />
    </ColoredRows>
  );
  expect(colorOf('Deadline 1')).toBe('Aqua');
  expect(colorOf('Unscheduled task')).toBeNull();
});

it('returns to the selected day and scroll position once the agenda has loaded', () => {
  const first = render(<Calendar />);

  tap(/December 19, 2026/);
  screen.getByRole('region').scrollTop = 216;
  tap(/Lab/);
  first.unmount();

  mockData.loading = true;
  const reopened = render(<MobileCalendar />);

  expect(screen.getByRole('button', { name: /December 19, 2026/ }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('region').scrollTop).toBe(0);
  mockData.loading = false;
  reopened.rerender(<MobileCalendar />);
  expect(screen.getByRole('region').scrollTop).toBe(216);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /Lab/ }));
  reopened.unmount();
  render(<Calendar />);
  expect(screen.getByText('Deadline 30')).toBeTruthy();
});

it.each(['view', 'workspace'])('does not restore another %s’s calendar position', (scope) => {
  const first = render(<Calendar />);

  tap(/December 19, 2026/);
  tap(/Lab/);
  first.unmount();
  if (scope === 'view') mockView = 'other';
  else mockWorkspace = 'other';
  render(<Calendar />);
  expect(screen.getByText('Deadline 30')).toBeTruthy();
});

it('uses a single tab stop and arrow keys across weeks and months', () => {
  render(<Calendar />);
  const day = screen.getByRole('button', { name: /December 18, 2026/ });

  day.focus();
  expect(screen.getByRole('button', { name: /December 19, 2026/ }).tabIndex).toBe(-1);
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
    fireEvent.keyDown(document.activeElement!, { key });
  }

  const january = screen.getByRole('button', { name: /January 1, 2027/ });

  expect(document.activeElement).toBe(january);
  expect(january.tabIndex).toBe(0);
  expect(january.getAttribute('aria-pressed')).toBe('true');
});

it('crosses the year boundary and returns to today', () => {
  render(<Calendar />);
  tap('Next month');
  expect(screen.getByText('January 2027')).toBeTruthy();
  tap('Previous month');
  expect(screen.getByText('December 2026')).toBeTruthy();
  tap(/December 21, 2026/);
  expect(screen.getByText('No events')).toBeTruthy();
  tap('Today');
  expect(screen.getByText('Deadline 30')).toBeTruthy();
});

it('moves a single date without writing a range, undoes and adds on the selected date', async () => {
  mockReadOnly = false;
  mockUpdate.mockResolvedValue(true);
  mockCreate.mockResolvedValue('new');
  render(<Calendar />);
  fireEvent.change(screen.getByLabelText('Move Deadline 1'), { target: { value: '2026-12-21' } });
  const startTimestamp = String(new Date(2026, 11, 21).getTime() / 1000);

  await waitFor(() =>
    expect(mockUpdate).toHaveBeenCalledWith([
      { rowId: '0', fieldId: 'due', startTimestamp, endTimestamp: undefined, isAllDay: true },
    ])
  );
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /December 21, 2026/ }).getAttribute('aria-pressed')).toBe('true')
  );
  tap('Undo');
  expect(mockUndo).toHaveBeenCalledTimes(1);
  tap(/December 21, 2026/);
  tap('Add event');
  await waitFor(() => expect(mockOpen).toHaveBeenCalledWith('new'));
  expect(mockCreate).toHaveBeenCalledWith({ startTimestamp, includeTime: false });
});

it('offers retry for an incomplete read and reports a refused move', async () => {
  mockReadOnly = false;
  mockData.failed = true;
  mockUpdate.mockResolvedValue(false);
  render(<Calendar />);
  tap('Retry');
  expect(mockRetry).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText('Move Lab'), { target: { value: '2026-12-22' } });
  expect(await screen.findByText(/Could not save/)).toBeTruthy();
});

it('announces loading without claiming that the day is empty', () => {
  mockData.loading = true;
  render(<Calendar />);
  tap(/December 21, 2026/);
  expect(screen.getByRole('status').textContent).toBe('Loading…');
  expect(screen.queryByText('No events')).toBeNull();
});

it('does not claim that the day is empty after a failed read', () => {
  mockData.failed = true;
  render(<Calendar />);
  tap(/December 21, 2026/);
  expect(screen.getByRole('alert').textContent).toContain('Some events could not be loaded.');
  expect(screen.queryByText('No events')).toBeNull();
});

it('locks the edit actions while saving, stays on the day when adding is refused and clears the error on retry', async () => {
  let finish!: (rowId: string | null) => void;

  mockReadOnly = false;
  mockCreate.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  render(<Calendar />);
  // Not today, so that going back to today would show.
  tap(/December 17, 2026/);
  tap('Add event');
  for (const name of ['Add event', 'Undo']) {
    expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true);
  }

  expect(screen.getByLabelText<HTMLInputElement>('Move Lab').disabled).toBe(true);
  await act(async () => finish(null));
  expect(screen.getByRole('alert').textContent).toContain('Could not save the event.');
  expect(mockOpen).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /December 17, 2026/ }).getAttribute('aria-pressed')).toBe('true');
  mockCreate.mockResolvedValueOnce('new');
  await act(async () => tap('Add event'));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(mockOpen).toHaveBeenCalledWith('new');
});
