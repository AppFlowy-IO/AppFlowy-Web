import { EventDropArg } from '@fullcalendar/core';
import { renderHook } from '@testing-library/react';

import { useCalendarEvents } from '../useCalendarEvents';

const mockUpdate = jest.fn();

jest.mock('@/application/database-yjs', () => ({
  useCalendarLayoutSetting: () => ({ fieldId: 'schedule' }),
  useCreateCalendarEvent: () => jest.fn(),
  useUpdateStartEndTimeCell: () => mockUpdate,
}));

const seconds = (date: Date) => String(Math.floor(date.getTime() / 1000));

function drop(start: Date, end: Date | null, allDay: boolean, isRange: boolean) {
  const { result } = renderHook(() => useCalendarEvents());
  const original = { allDay, extendedProps: { isRange } };

  return result.current.handleEventDrop({
    oldEvent: original,
    event: { ...original, id: 'train', start, end },
    revert: jest.fn(),
  } as unknown as EventDropArg);
}

describe('Calendar drag', () => {
  beforeEach(() => {
    mockUpdate.mockReset();
  });

  it.each([new Date(2026, 11, 18), null])('keeps a single all-day cell without a range for a display end of %s', async (end) => {
    const start = new Date(2026, 11, 17);

    await drop(start, end, true, false);
    expect(mockUpdate).toHaveBeenCalledWith('train', 'schedule', seconds(start), undefined, true);
  });

  it('converts an explicit all-day range back to the last included day', async () => {
    const start = new Date(2026, 11, 17);

    await drop(start, new Date(2026, 11, 20), true, true);
    expect(mockUpdate).toHaveBeenCalledWith(
      'train', 'schedule', seconds(start), seconds(new Date(2026, 11, 19, 23, 59)), true
    );
  });

  it('keeps the exact end time for timed events', async () => {
    const start = new Date(2026, 11, 17, 13, 30);
    const end = new Date(2026, 11, 17, 14, 15);

    await drop(start, end, false, true);
    expect(mockUpdate).toHaveBeenCalledWith('train', 'schedule', seconds(start), seconds(end), false);
  });
});
