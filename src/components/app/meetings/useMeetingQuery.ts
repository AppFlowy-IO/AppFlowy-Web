import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { AggregateSnapshot } from '@/application/integrations/meeting-aggregate';
import type { MeetingMatches } from '@/application/services/domains/search';
import { useAppLocale } from '@/i18n/useAppLocale';

import { type MeetingGroup, queryMeetings } from './meeting-query';
// Vite provides the default URL export for ?worker&url.
// eslint-disable-next-line import/default
import workerUrl from './meeting-query.worker?worker&url';

import type { MeetingRecord } from './meeting-source-rows';

type GroupOrder = Omit<MeetingGroup, 'rows'> & { indices: number[] };

// Preserve the last ordering while a live batch is being sorted. Only the
// current source can supply row data and actions, including write permission.
function refreshGroups(groups: MeetingGroup[], rows: MeetingRecord[]) {
  const current = new Map<string, MeetingRecord>();
  const refreshed: MeetingGroup[] = [];

  for (const row of rows) current.set(row.rowId, row);
  for (const group of groups) {
    const visible: MeetingRecord[] = [];

    for (const previous of group.rows) {
      const row = current.get(previous.rowId);

      if (row?.databaseId === previous.databaseId && row.viewId === previous.viewId) visible.push(row);
    }

    if (visible.length) refreshed.push({ ...group, rows: visible });
  }

  return refreshed.length ? refreshed : undefined;
}

function localDay() {
  return new Date().setHours(0, 0, 0, 0);
}

// A new day changes the groups even if no source has changed. Use calendar
// midnight so short and long days at daylight-saving boundaries work too.
function useLocalDay() {
  const [day, setDay] = useState(localDay);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(timer);
      const now = new Date();
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);

      setDay(localDay());
      timer = setTimeout(schedule, next.getTime() - now.getTime());
    };

    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, []);
  return day;
}

export function useMeetingQuery(
  rows: MeetingRecord[],
  snapshot: AggregateSnapshot,
  search: string,
  indexed?: MeetingMatches
) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const day = useLocalDay();
  const today = t('meetings.today');
  const yesterday = t('meetings.yesterday');
  const [fallback, setFallback] = useState(false);
  const { settings, filters } = snapshot;
  const criteria = useMemo(
    () => [{ settings, filters }, search, locale, new Date(day), today, yesterday, indexed] as const,
    [settings, filters, search, locale, day, today, yesterday, indexed]
  );
  const [result, setResult] = useState<{ rows: MeetingRecord[]; criteria: typeof criteria; groups: MeetingGroup[] }>();
  const offload = rows.length >= 500 && !fallback && typeof Worker !== 'undefined';

  useEffect(() => {
    if (!offload) return;
    // Coalesce source batches and cancel work superseded by a new query.
    // Never render rows from an earlier permission snapshot while waiting.
    let worker: Worker | undefined;
    const timer = setTimeout(() => {
      try {
        worker = new Worker(workerUrl, { type: 'module' });
        worker.onmessage = ({ data }: MessageEvent<GroupOrder[]>) => {
          const groups = data.map(({ indices, ...group }) => ({ ...group, rows: indices.map((i) => rows[i]) }));

          setResult({ rows, criteria, groups });
          worker?.terminate();
        };

        worker.onerror = () => setFallback(true);
        worker.postMessage([rows, ...criteria]);
      } catch {
        setFallback(true);
      }
    }, 50);

    return () => {
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [offload, criteria, rows]);

  return useMemo(() => {
    if (!offload) return { groups: queryMeetings(rows, ...criteria), grouping: false };
    if (result?.criteria !== criteria) return { groups: undefined, grouping: true };
    if (result.rows === rows) return { groups: result.groups, grouping: false };
    return { groups: refreshGroups(result.groups, rows), grouping: true };
  }, [offload, rows, criteria, result]);
}
