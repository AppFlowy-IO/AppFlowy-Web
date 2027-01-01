import type { AggregateSnapshot } from '@/application/integrations/meeting-aggregate';

import { columnWidth, queryMeetings, visibleFields } from '../meeting-query';

import type { MeetingRecord } from '../meeting-source-rows';

const now = new Date(2026, 11, 30, 9);
const meeting = (id: string, databaseId: string, title: string, d = 30): MeetingRecord => ({
  databaseId,
  viewId: 'view-' + databaseId,
  rowId: id,
  title,
  createdTime: new Date(2026, 11, d, 8).getTime(),
  filedIn: 'Same name',
  attendees: ['Ada', 'John'],
  canTrash: true,
});
const records = [
  meeting('b', 'one', 'Zebra'),
  meeting('a', 'two', 'Alpha'),
  meeting('c', 'one', 'Solo', 29),
  meeting('a', 'two', 'Alpha'),
];
const query = (settings: AggregateSnapshot['settings'], filters: AggregateSnapshot['filters'] = {}, search = '') =>
  queryMeetings(
    records,
    { settings, filters },
    search,
    'en',
    now,
    'Today',
    'Yesterday'
  );

it('combines and deduplicates sources before applying a stable global sort and relative date grouping', () => {
  expect(query({}).map((g) => [g.label, g.rows.map((r) => r.rowId)])).toEqual([
    ['Today', ['a', 'b']],
    ['Yesterday', ['c']],
  ]);
  expect(query({ group: 'none', sort: { field: 'title', descending: false } })[0].rows.map((r) => r.rowId)).toEqual([
    'a',
    'c',
    'b',
  ]);
  expect(query({ group: 'filedIn' }).map((g) => g.id)).toEqual(['one', 'two']);
  expect(query({ group: 'month' })).toHaveLength(1);
});

it('distinguishes no selection from all, matches one attendee, filing IDs and local dates exactly', () => {
  expect(query({ selected: [] })).toEqual([]);
  expect(query({ selected: ['one'] }, { filedIn: 'two' })).toEqual([]);
  expect(query({}, { filedIn: 'two', attendees: 'Ada', createdTime: '2026-12-30' })[0].rows.map((r) => r.rowId)).toEqual(
    ['a']
  );
  expect(query({}, { attendees: 'Ad' })).toEqual([]);
  expect(query({ columns: ['title'] }, {}, ' john ')).toEqual([]);
  expect(query({}, {}, ' JOHn ')).toHaveLength(2);
});

it('keeps title first and ignores future columns without mutating the saved layout', () => {
  expect(visibleFields(['editedTime', 'future', 'title', 'editedTime'])).toEqual(['title', 'editedTime']);
  expect(visibleFields()).toEqual(['title', 'attendees', 'createdTime', 'filedIn']);
  expect([columnWidth('title', 20), columnWidth('filedIn', 1500)]).toEqual([120, 1200]);
});

it('ignores saved visit history conditions until web has per-row visit timestamps', () => {
  const settings = { columns: ['title', 'visitedTime'], sort: { field: 'visitedTime', descending: false } };

  expect(visibleFields(settings.columns)).toEqual(['title']);
  expect(query(settings, { visitedTime: '2026-12-30' })).toEqual(query({}));
});

it('unions local and indexed matches only for visible rows, then honors selection, filters and sort', () => {
  const indexed = new Map([
    ['one', new Set(['c', 'b', 'missing'])],
    ['other', new Set(['a'])],
  ]);
  const run = (search: string, selected?: string[], filters: Record<string, string> = {}) =>
    queryMeetings(
      records,
      {
        settings: { selected, group: 'none', sort: { field: 'title', descending: false } },
        filters,
      },
      search, 'en', now, 'Today', 'Yesterday', indexed
    ).flatMap((group) => group.rows.map((row) => row.rowId));

  expect(run('Alpha')).toEqual(['a', 'c', 'b']);
  expect(run('transcript')).toEqual(['c', 'b']);
  expect(run('transcript', ['two'])).toEqual([]);
  expect(run('transcript', [])).toEqual([]);
  expect(run('transcript', ['one'], { title: 'Solo' })).toEqual(['c']);
  expect(run('transcript', ['one'], { attendees: 'unknown' })).toEqual([]);
});

it('uses the server database and row ID tie-breakers when creation times match', () => {
  const rows = [meeting('a', 'two', 'A'), meeting('z', 'one', 'B'), meeting('b', 'two', 'C')];
  const groups = queryMeetings(rows, { settings: {}, filters: {} }, '', 'en', now, 'Today', 'Yesterday');

  expect(groups[0].rows.map(({ rowId }) => rowId)).toEqual(['b', 'a', 'z']);
});

it.each([
  ['ja-JP', '会議ガイド', '会議ｶﾞｲﾄﾞ'],
  ['ko-KR', '회의록', '회의'.normalize('NFD')],
  ['zh-CN', '产品Ａ组', '产品a'],
  ['zh-TW', '產品Ｂ組', '產品b'],
])('matches %s input variants without changing the title', (locale, title, search) => {
  const note = meeting('id', 'one', title);
  const groups = queryMeetings([note], { settings: {}, filters: {} }, search, locale, now, 'Today', 'Yesterday');

  expect(groups.flatMap((group) => group.rows.map((row) => row.title))).toEqual([title]);
});
