import { addDays, startOfDay } from 'date-fns';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import isEmail from 'validator/lib/isEmail';

import type { MeetingOrder } from '@/application/integrations/meeting-history';
import type { MentionablePerson } from '@/application/types';
import { useMentionableUsersWithAutoFetch } from '@/components/database/components/cell/person/useMentionableUsers';
import { useAppLocale } from '@/i18n/useAppLocale';

import { groupMeetingRows, type DateBy, type GroupBy, type MeetingGroup, type MeetingPerson } from './meeting-grid-view';
import { useMeetingHistory } from './useMeetingHistory';

export const columns = ['title', 'attendees', 'createdTime', 'location'] as const;
export type Column = (typeof columns)[number];
export type MeetingView = {
  groupBy: GroupBy;
  dateBy: DateBy;
  order: MeetingOrder;
  location?: string;
  hideEmpty: boolean;
  hiddenColumns: Set<Column>;
  showGroups: boolean;
  exceptions: Set<string>;
};

const initialView: MeetingView = {
  groupBy: 'createdTime',
  dateBy: 'relative',
  order: 'newest',
  hideEmpty: true,
  hiddenColumns: new Set(),
  showGroups: true,
  exceptions: new Set(),
};

export function toggled<T>(values: Set<T>, value: T) {
  const next = new Set(values);

  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

// Meeting history carries the same "Name (email)" or plain email as calendarAttendees.
// Resolve members once per list. Guests never need a lookup or an external avatar.
export function meetingPeople(labels: string[], roster: Map<string, MentionablePerson>) {
  const people = new Map<string, MeetingPerson>();

  for (const label of labels) {
    const split = label.lastIndexOf(' (');
    const named = split > 0 && label.endsWith(')');
    const address = (named ? label.slice(split + 2, -1) : label).trim();
    const key = address.toLowerCase();

    if (!isEmail(address) || people.has(key)) continue;
    const member = roster.get(key);
    const name = member?.name.trim() || (named && label.slice(0, split).trim()) || address;

    people.set(key, { id: member?.person_id || key, name, avatar: member?.avatar_url || undefined });
  }

  return Array.from(people.values());
}

function useToday() {
  const [today, setToday] = useState(() => startOfDay(new Date()));

  useEffect(() => {
    const timer = setTimeout(() => setToday(startOfDay(new Date())), addDays(today, 1).getTime() - Date.now());

    return () => clearTimeout(timer);
  }, [today]);

  return today;
}

type Scope = { workspaceId: string; supported: boolean; refresh: number; revalidate: number };
type Choices = { groups: { id: string; label: string }[]; locations: string[]; scope: string; grouping: string };

// The combined history has no single source database whose field or group settings it can edit.
export function useMeetingGrid(scope: Scope, query: string) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const today = useToday();
  const [view, setView] = useState(initialView);
  const { groupBy, dateBy, location, order, hideEmpty } = view;
  const history = useMeetingHistory({ ...scope, query, order, location });
  const { notes, loading, failed } = history;
  const { users } = useMentionableUsersWithAutoFetch(notes.some((note) => !!note.attendees?.length));
  const groups = useMemo(() => {
    const roster = new Map(users.map((user) => [user.email.trim().toLowerCase(), user]));
    const rows = notes.map((note) => ({
      note,
      title: note.title || t('document.aiMeeting.titleDefault'),
      createdAt: note.created_at_ms ?? note.started_at_ms,
      people: meetingPeople(note.attendees ?? [], roster),
    }));

    return groupMeetingRows(rows, {
      groupBy,
      dateBy,
      order,
      locale,
      today,
      todayLabel: t('relativeDates.today'),
      yesterdayLabel: t('relativeDates.yesterday'),
      noAttendeesLabel: t('meetings.noAttendees'),
    });
  }, [notes, users, groupBy, dateBy, order, locale, today, t]);

  // Preserve the unfiltered headings for "Hide empty groups", never the underlying rows.
  // Drop them on refresh or failure because workspace access may have changed.
  const filtered = !!query.trim() || location !== undefined;
  const [choices, setChoices] = useState<Choices>();
  const choiceScope = JSON.stringify([scope.workspaceId, scope.refresh, scope.revalidate]);
  const grouping = JSON.stringify([groupBy, dateBy, locale, today, order]);

  useEffect(() => {
    if (failed || !scope.supported) setChoices(undefined);
    else if (!filtered && !loading) {
      setChoices({
        scope: choiceScope,
        grouping,
        groups: groups.map(({ id, label }) => ({ id, label })),
        locations: Array.from(new Set(notes.map((note) => note.filing_label))),
      });
    }
  }, [scope.supported, failed, filtered, loading, notes, groups, choiceScope, grouping]);

  const known = filtered && choices?.scope === choiceScope && !failed ? choices : undefined;
  const locations = new Set(known?.locations);

  for (const note of notes) locations.add(note.filing_label);
  if (!failed && location !== undefined) locations.add(location);

  // Seed the original order so an empty Today stays above a matching older group.
  const allGroups = new Map<string, MeetingGroup>();

  if (known?.grouping === grouping) {
    for (const group of known.groups) allGroups.set(group.id, { ...group, rows: [] });
  }

  for (const group of groups) allGroups.set(group.id, group);

  const isVisible = (id: string) => view.showGroups !== view.exceptions.has(id);
  const visibleGroups = Array.from(allGroups.values()).filter(
    (group) => isVisible(group.id) && (group.rows.length || (!hideEmpty && groupBy !== 'none' && !loading))
  );
  const filed = visibleGroups.some((group) => group.rows.some((row) => row.note.filing_label));
  const availableColumns = useMemo(() => columns.filter((column) => column !== 'location' || filed), [filed]);
  const visibleColumns = useMemo(
    () => availableColumns.filter((column) => !view.hiddenColumns.has(column)),
    [availableColumns, view.hiddenColumns]
  );

  function update(changes: Partial<MeetingView>) {
    setView((previous) => {
      const next = { ...previous, ...changes };

      // A hide-all choice applies to subsequent pages, until the grouping itself changes.
      if (next.groupBy !== previous.groupBy || next.dateBy !== previous.dateBy) {
        next.showGroups = true;
        next.exceptions = new Set();
      } else if (changes.showGroups !== undefined) next.exceptions = new Set();
      return next;
    });
  }

  return {
    history,
    view,
    update,
    filtered,
    availableColumns,
    visibleGroups,
    locations: Array.from(locations).sort((a, b) => a.localeCompare(b, locale)),
    groupChoices: Array.from(allGroups.values(), ({ id, label }) => ({
      id,
      label,
      isDefault: false,
      visible: isVisible(id),
    })),
    visibleColumns,
  };
}

export type MeetingGridState = ReturnType<typeof useMeetingGrid>;
