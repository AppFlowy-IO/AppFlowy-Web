import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { Calendar } from '../FullCalendar';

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
let mockReadOnly = true;
let mockCalendarWrite = false;

jest.mock('@/application/database-yjs', () => ({
  useDatabaseContext: () => ({
    navigateToRow: mockOpen,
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
