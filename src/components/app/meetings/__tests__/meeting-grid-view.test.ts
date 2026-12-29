import { groupMeetingRows, type MeetingRow } from '../meeting-grid-view';

const options = {
  groupBy: 'createdTime',
  dateBy: 'relative',
  order: 'newest',
  locale: 'en-US',
  today: new Date(2026, 2, 9, 15),
  todayLabel: 'Today',
  yesterdayLabel: 'Yesterday',
  noAttendeesLabel: 'No attendees',
} as const;

function meeting(id: string, date: Date, overrides: Partial<MeetingRow> = {}): MeetingRow {
  return {
    note: {
      meeting_id: id,
      title: id,
      started_at_ms: 0,
      filing_label: '',
      target: { view_id: id, document_id: id, block_id: id },
    },
    createdAt: date.getTime(),
    title: id,
    people: [],
    ...overrides,
  };
}

describe('groupMeetingRows', () => {
  it('orders by creation time and then meeting ID in both directions without reordering the source', () => {
    const a = meeting('a', options.today);
    const b = meeting('b', options.today);
    const older = meeting('z', new Date(2026, 2, 9, 8));
    const rows = [a, older, b];
    const ungrouped = { ...options, groupBy: 'none' } as const;

    expect(groupMeetingRows(rows, ungrouped)).toEqual([{ id: '', label: '', rows: [b, a, older] }]);
    expect(groupMeetingRows(rows, { ...ungrouped, order: 'oldest' })[0].rows).toEqual([older, a, b]);
    expect(rows).toEqual([a, older, b]);
    expect(groupMeetingRows([], ungrouped)).toEqual([{ id: '', label: '', rows: [] }]);
    expect(groupMeetingRows([], options)).toEqual([]);
  });

  it('groups by the displayed title in order of first appearance', () => {
    const first = meeting('1', new Date(2026, 0, 1), { title: 'Sync' });
    const middle = meeting('2', new Date(2026, 0, 2), { title: 'Review' });
    const last = meeting('3', new Date(2026, 0, 3), { title: 'Sync' });

    expect(groupMeetingRows([middle, first, last], { ...options, groupBy: 'title' })).toEqual([
      { id: 'title:Sync', label: 'Sync', rows: [last, first] },
      { id: 'title:Review', label: 'Review', rows: [middle] },
    ]);
  });

  it('lists each note once per attendee and keeps users, guests and unassigned notes distinct', () => {
    const alex = { id: 'a', name: 'Alex' };
    const guest = { id: '', name: 'Alex' };
    const shared = meeting('3', options.today, { people: [alex, guest, alex, guest, { id: 'b', name: 'Alex' }] });
    const solo = meeting('2', options.today, { people: [{ id: 'a', name: 'Older name' }] });
    const unassigned = meeting('1', options.today);

    expect(groupMeetingRows([solo, unassigned, shared], { ...options, groupBy: 'attendees' })).toEqual([
      { id: 'user:a', label: 'Alex', rows: [shared, solo] },
      { id: 'guest:Alex', label: 'Alex', rows: [shared] },
      { id: 'user:b', label: 'Alex', rows: [shared] },
      { id: 'unassigned', label: 'No attendees', rows: [unassigned] },
    ]);
  });

  it('uses local calendar days for relative labels and groups older notes by creation month', () => {
    const future = meeting('future', new Date(2026, 2, 10));
    const today = meeting('today', new Date(2026, 2, 9, 0, 1));
    const yesterday = meeting('yesterday', new Date(2026, 2, 8, 23, 59));
    const earlier = meeting('earlier', new Date(2026, 2, 7, 23, 59));
    const first = meeting('first', new Date(2026, 2, 1));

    expect(groupMeetingRows([first, earlier, yesterday, today, future], options)).toEqual([
      { id: 'relative:2026-03-10', label: 'Tue, Mar 10, 2026', rows: [future] },
      { id: 'relative:2026-03-09', label: 'Today', rows: [today] },
      { id: 'relative:2026-03-08', label: 'Yesterday', rows: [yesterday] },
      { id: 'relative:2026-3', label: 'Mar 2026', rows: [earlier, first] },
    ]);
  });

  it('preserves relative group IDs at midnight and distinguishes explicit day groups', () => {
    const row = meeting('note', options.today);
    const [today] = groupMeetingRows([row], options);
    const [tomorrow] = groupMeetingRows([row], { ...options, today: new Date(2026, 2, 10) });
    const [day] = groupMeetingRows([row], { ...options, dateBy: 'day' });

    expect(tomorrow).toEqual({ ...today, label: 'Yesterday' });
    expect(day).toEqual({ id: 'day:2026-03-09', label: 'Mon, Mar 9, 2026', rows: [row] });
  });

  it('uses localized Monday to Sunday week ranges across years', () => {
    const monday = meeting('monday', new Date(2025, 11, 29));
    const sunday = meeting('sunday', new Date(2026, 0, 4, 23, 59));
    const next = meeting('next', new Date(2026, 0, 5));
    const groups = groupMeetingRows([sunday, next, monday], { ...options, dateBy: 'week', locale: 'fr-FR' });
    const formatter = new Intl.DateTimeFormat('fr-FR', { year: 'numeric', month: 'short', day: 'numeric' });

    expect(groups[0].rows).toEqual([next]);
    expect(groups[1]).toEqual({
      id: 'week:2025-12-29',
      label: formatter.formatRange(monday.createdAt, sunday.createdAt),
      rows: [sunday, monday],
    });
  });

  it('keeps calendar months and years distinct in oldest-first order', () => {
    const prior = meeting('prior', new Date(2025, 0, 1));
    const jan = meeting('jan', new Date(2026, 0, 31));
    const feb = meeting('feb', new Date(2026, 1, 1));
    const rows = [feb, jan, prior];
    const oldest = { ...options, order: 'oldest' } as const;

    expect(groupMeetingRows(rows, { ...oldest, dateBy: 'month' }).map((group) => group.label)).toEqual([
      'Jan 2025',
      'Jan 2026',
      'Feb 2026',
    ]);
    expect(groupMeetingRows(rows, { ...oldest, dateBy: 'year' })).toEqual([
      { id: 'year:2025', label: '2025', rows: [prior] },
      { id: 'year:2026', label: '2026', rows: [jan, feb] },
    ]);
  });
});
