import dayjs from 'dayjs';

import { monthAgenda, moveCalendarEvent } from '../mobileDates';

const base = { id: 'lab', rowId: 'lab', title: 'Lab report', allDay: false };

it('includes an all-day end and excludes a timed midnight end', () => {
  const range = { ...base, start: new Date(2026, 1, 28), end: new Date(2026, 2, 2), isRange: true };
  const month = dayjs('2026-03-10');

  expect([...monthAgenda([range], month).keys()]).toEqual(['2026-03-01']);
  expect([...monthAgenda([{ ...range, allDay: true }], month).keys()]).toEqual(['2026-03-01', '2026-03-02']);
});

it('moves both ends in local time across a daylight-saving weekend', () => {
  const event = { ...base, start: new Date(2026, 2, 6, 23), end: new Date(2026, 2, 7, 3), isRange: true };
  const move = moveCalendarEvent(event, 'due', dayjs('2026-03-09'));

  expect(Number(move.startTimestamp) * 1000).toBe(new Date(2026, 2, 9, 23).getTime());
  expect(Number(move.endTimestamp) * 1000).toBe(new Date(2026, 2, 10, 3).getTime());
});

it('ignores the synthetic end and sorts by time after all-day events', () => {
  const event = { ...base, start: new Date(2026, 2, 6, 23, 45), end: new Date(2026, 2, 7, 0, 15), isRange: false };
  const early = { ...event, rowId: 'morning', start: new Date(2026, 2, 6, 9) };
  const allDay = { ...event, rowId: 'all', allDay: true };
  const agenda = monthAgenda([event, early, allDay], dayjs('2026-03-06'));

  expect(agenda.size).toBe(1);
  expect(agenda.get('2026-03-06')?.map((item) => item.rowId)).toEqual(['all', 'morning', 'lab']);
  expect(moveCalendarEvent(event, 'due', dayjs('2026-03-09')).endTimestamp).toBeUndefined();
});

it('preserves duration when an endpoint falls into a spring-forward gap', () => {
  const event = { ...base, start: new Date(2026, 2, 7, 2, 30), end: new Date(2026, 2, 7, 3), isRange: true };
  const move = moveCalendarEvent(event, 'due', dayjs('2026-03-08'));

  expect(Number(move.endTimestamp) - Number(move.startTimestamp)).toBe(30 * 60);
});
