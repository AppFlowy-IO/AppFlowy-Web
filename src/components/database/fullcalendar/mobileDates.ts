import dayjs, { Dayjs } from 'dayjs';

import type { CalendarEvent } from '@/application/database-yjs/selector';
import { dateToUnixTimestamp } from '@/utils/time';

export const dateKey = 'YYYY-MM-DD';

// The selector stores inclusive all-day ends. A timed range ending at
// midnight contributes no time on the next day. Ignore synthetic ends.
export function monthAgenda(events: CalendarEvent[], month: Dayjs) {
  const days = new Map<string, CalendarEvent[]>();
  const first = month.startOf('month');
  const last = month.endOf('month');
  const compare = (a: CalendarEvent, b: CalendarEvent) =>
    Number(b.allDay) - Number(a.allDay) || a.start!.getTime() - b.start!.getTime();

  for (const event of events) {
    if (!event.start) continue;
    const start = dayjs(event.start);
    const end = event.isRange && event.end ? dayjs(event.end).subtract(event.allDay ? 0 : 1, 'ms') : start;
    const through = end.isAfter(start) ? end : start;
    let day = start.isBefore(first) ? first : start.startOf('day');

    // Clip very long ranges to the displayed month.
    while (day.isValid() && !day.isAfter(through) && !day.isAfter(last)) {
      const key = day.format(dateKey);
      const items = days.get(key) ?? [];

      items.push(event);
      days.set(key, items);
      day = day.add(1, 'day');
    }
  }

  for (const items of days.values()) items.sort(compare);
  return days;
}

export function moveCalendarEvent(event: CalendarEvent, fieldId: string, date: Dayjs) {
  // Move each endpoint by calendar days. A fixed 24-hour offset shifts
  // local start and end times when the clocks change.
  const start = event.start ? dayjs(event.start) : date.startOf('day');
  const days = date.startOf('day').diff(start.startOf('day'), 'day');
  const nextStart = start.add(days, 'day');
  const end = event.isRange && event.end ? dayjs(event.end) : undefined;
  let nextEnd = end?.add(days, 'day');

  // A time inside the spring gap rolls forward, possibly past the other
  // endpoint. Keep the original elapsed duration when a wall time is missing.
  const clock = 'HH:mm:ss';

  if (end && nextEnd && !event.allDay && (
    nextStart.format(clock) !== start.format(clock) || nextEnd.format(clock) !== end.format(clock)
  )) {
    nextEnd = nextStart.add(end.diff(start), 'ms');
  }

  return {
    rowId: event.rowId,
    fieldId,
    startTimestamp: dateToUnixTimestamp(nextStart.toDate()),
    endTimestamp: nextEnd ? dateToUnixTimestamp(nextEnd.toDate()) : undefined,
    isAllDay: event.allDay,
  };
}
