import type { AggregateSnapshot } from '@/application/integrations/meeting-aggregate';
import type { MeetingMatches } from '@/application/services/domains/search';

import type { MeetingRecord } from './meeting-source-rows';

export const fields = [
  'title',
  'attendees',
  'createdTime',
  'filedIn',
  'createdBy',
  'editedTime',
  'editedBy',
] as const;

export type Field = (typeof fields)[number];

export function isField(name: string): name is Field {
  return fields.some((field) => field === name);
}

export function visibleFields(columns?: string[]) {
  return Array.from(new Set<Field>(['title', ...(columns?.filter(isField) ?? fields.slice(0, 4))]));
}

export function columnWidth(field: Field, width?: number) {
  return Math.max(field === 'attendees' ? 140 : 120, Math.min(1200, width ?? (field === 'title' ? 320 : 210)));
}

function localDate(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function fieldText(row: MeetingRecord, field: Field) {
  const value = row[field];

  if (typeof value === 'number') return localDate(new Date(value));
  return Array.isArray(value) ? value.join(', ') : value ?? '';
}

// These are the same exact-match values used by Desktop. Display names can
// change and two different databases can share a name.
export function filterValues(row: MeetingRecord, field: Field) {
  if (field === 'filedIn') return [row.databaseId];
  if (field === 'attendees' && row.attendees.length) return row.attendees;
  return [fieldText(row, field)];
}

export function sortSetting({ sort }: AggregateSnapshot['settings']) {
  if (!sort || !isField(sort.field)) return { field: 'createdTime' as const, descending: true };
  return {
    field: sort.field,
    descending: sort.descending,
  };
}

function compare(a: number | string, b: number | string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface MeetingGroup {
  id: string;
  label: string;
  rank: number;
  rows: MeetingRecord[];
}

// Match input-method variants (e.g. half-width kana and decomposed Hangul)
// without changing the displayed text or stored filter values.
export function normalizeMeetingSearch(value: string) {
  return value.normalize('NFKC').toLowerCase();
}

// Apply one query to the union. Source view sorting, filtering and row order
// are independent of the member's aggregate settings.
export function queryMeetings(
  records: MeetingRecord[],
  snapshot: Pick<AggregateSnapshot, 'settings' | 'filters'>,
  search: string,
  locale: string,
  now: Date,
  today: string,
  yesterday: string,
  indexed?: MeetingMatches
) {
  const { settings, filters } = snapshot;
  const columns = visibleFields(settings.columns);
  const { field, descending } = sortSetting(settings);
  const groups = new Map<string, MeetingGroup>();
  const seen = new Set<string>();
  const needle = normalizeMeetingSearch(search.trim());
  const month = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short' });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const previous = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const active = Object.keys(filters).filter(isField);
  const selected = settings.selected && new Set(settings.selected);
  const currentDay = localDate(start);
  const lastDay = localDate(previous);

  for (const row of records) {
    if (selected && !selected.has(row.databaseId)) continue;
    if (seen.has(row.rowId) || active.some((key) => !filterValues(row, key).includes(filters[key]))) continue;
    // Only match an already visible source row. A search hit cannot supply
    // missing records, bypass the member's filters or confer access.
    if (
      needle &&
      !indexed?.get(row.databaseId)?.has(row.rowId) &&
      !columns.some((key) => {
        const value = row[key];

        return (
          normalizeMeetingSearch(fieldText(row, key)).includes(needle) ||
          (typeof value === 'number' && normalizeMeetingSearch(date.format(value)).includes(needle))
        );
      })
    )
      continue;
    seen.add(row.rowId);

    const created = new Date(row.createdTime);
    const day = localDate(created);
    const [id, rank] =
      settings.group === 'none'
        ? (['all', 0] as const)
        : settings.group === 'filedIn'
        ? ([row.databaseId, 0] as const)
        : settings.group !== 'month' && day === currentDay
        ? (['today', start.getTime()] as const)
        : settings.group !== 'month' && day === lastDay
        ? (['yesterday', previous.getTime()] as const)
        : ([day.slice(0, 7), new Date(created.getFullYear(), created.getMonth(), 1).getTime()] as const);
    let group = groups.get(id);

    if (!group) {
      const label =
        id === 'all'
          ? ''
          : id === 'today'
          ? today
          : id === 'yesterday'
          ? yesterday
          : settings.group === 'filedIn'
          ? row.filedIn
          : month.format(created);

      group = { id, label, rank, rows: [] };
      groups.set(id, group);
    }

    group.rows.push(row);
  }

  const value = (row: MeetingRecord) => {
    const cell = row[field];

    return typeof cell === 'number' ? cell : fieldText(row, field).toLowerCase();
  };

  for (const group of groups.values()) {
    group.rows.sort((a, b) => {
      const left = value(a);
      const right = value(b);

      if ((left === '') !== (right === '')) return left === '' ? 1 : -1;
      // Keep ties in server cursor order when a page ends within one timestamp.
      if (left === right && field === 'createdTime' && descending)
        return compare(b.databaseId, a.databaseId) || compare(b.rowId, a.rowId);
      return (descending ? -1 : 1) * compare(left, right) || compare(a.rowId, b.rowId);
    });
  }

  return Array.from(groups.values()).sort((a, b) => {
    const order =
      settings.group === 'filedIn'
        ? compare(a.label.toLowerCase(), b.label.toLowerCase())
        : (field === 'createdTime' && !descending ? 1 : -1) * (a.rank - b.rank);

    return order || compare(a.id, b.id);
  });
}
