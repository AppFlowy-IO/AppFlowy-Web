import { addDays, formatISO, startOfDay, startOfWeek } from 'date-fns';

import type { MeetingNote, MeetingOrder } from '@/application/integrations/meeting-history';

export type GroupBy = 'none' | 'title' | 'attendees' | 'createdTime';
export type DateBy = 'relative' | 'day' | 'week' | 'month' | 'year';
export type MeetingPerson = { id: string; name: string; avatar?: string };
export type MeetingRow = { note: MeetingNote; title: string; createdAt: number; people: MeetingPerson[] };
export type MeetingGroup = { id: string; label: string; rows: MeetingRow[] };

interface GroupOptions {
  groupBy: GroupBy;
  dateBy: DateBy;
  order: MeetingOrder;
  locale: string;
  today: Date;
  todayLabel: string;
  yesterdayLabel: string;
  noAttendeesLabel: string;
}

// Groups follow the first matching row in the selected order, even when pages arrive out of order.
export function groupMeetingRows(rows: MeetingRow[], options: GroupOptions): MeetingGroup[] {
  const sorted = [...rows].sort((a, b) => {
    const byId = a.note.meeting_id < b.note.meeting_id ? -1 : a.note.meeting_id > b.note.meeting_id ? 1 : 0;
    const order = a.createdAt - b.createdAt || byId;

    return options.order === 'newest' ? -order : order;
  });

  if (options.groupBy === 'none') return [{ id: '', label: '', rows: sorted }];

  const groups = new Map<string, MeetingGroup>();
  const dateGroup = options.groupBy === 'createdTime' ? createDateGrouper(options) : undefined;

  function add(row: MeetingRow, id: string, label: string) {
    const group = groups.get(id);

    if (group) group.rows.push(row);
    else groups.set(id, { id, label, rows: [row] });
  }

  for (const row of sorted) {
    if (dateGroup) {
      add(row, ...dateGroup(row.createdAt));
    } else if (options.groupBy === 'title') {
      add(row, `title:${row.title}`, row.title);
    } else if (!row.people.length) {
      add(row, 'unassigned', options.noAttendeesLabel);
    } else {
      const seen = new Set<string>();

      for (const person of row.people) {
        const id = person.id ? `user:${person.id}` : `guest:${person.name}`;

        if (seen.has(id)) continue;
        seen.add(id);
        add(row, id, person.name);
      }
    }
  }

  return Array.from(groups.values());
}

// Use local calendar dates for identity so a folded Today stays folded when it becomes Yesterday.
function createDateGrouper({ dateBy, locale, today, todayLabel, yesterdayLabel }: GroupOptions) {
  const start = startOfDay(today);
  const yesterday = addDays(start, -1);
  const year = new Intl.DateTimeFormat(locale, { year: 'numeric' });
  const month = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short' });
  const week = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' });
  const day = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' });

  return (createdAt: number): [id: string, label: string] => {
    const date = startOfDay(createdAt);

    if (dateBy === 'year') return [`year:${date.getFullYear()}`, year.format(date)];
    if (dateBy === 'month' || (dateBy === 'relative' && date < yesterday)) {
      return [`${dateBy}:${date.getFullYear()}-${date.getMonth() + 1}`, month.format(date)];
    }

    if (dateBy === 'week') {
      const monday = startOfWeek(date, { weekStartsOn: 1 });
      const sunday = addDays(monday, 6);
      const label = week.formatRange?.(monday, sunday) ?? `${week.format(monday)} – ${week.format(sunday)}`;

      return [`week:${formatISO(monday, { representation: 'date' })}`, label];
    }

    const id = `${dateBy}:${formatISO(date, { representation: 'date' })}`;

    if (dateBy === 'relative') {
      if (date.getTime() === start.getTime()) return [id, todayLabel];
      if (date.getTime() === yesterday.getTime()) return [id, yesterdayLabel];
    }

    return [id, day.format(date)];
  };
}
