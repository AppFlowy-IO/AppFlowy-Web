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
    { settings, filters, sources: { one: '1', two: '2' }, widths: {} },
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
