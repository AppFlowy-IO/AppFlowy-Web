import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { AggregateSnapshot } from '@/application/integrations/meeting-aggregate';
import { useAppLocale } from '@/i18n/useAppLocale';

import { type MeetingGroup, queryMeetings } from './meeting-query';
// Vite provides the default URL export for ?worker&url.
// eslint-disable-next-line import/default
import workerUrl from './meeting-query.worker?worker&url';

import type { MeetingRecord } from './meeting-source-rows';

type Request = Parameters<typeof queryMeetings>;
type GroupOrder = Omit<MeetingGroup, 'rows'> & { ids: string[] };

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

export function useMeetingQuery(rows: MeetingRecord[], snapshot: AggregateSnapshot, search: string) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const day = useLocalDay();
  const today = t('meetings.today');
  const yesterday = t('meetings.yesterday');
  const [result, setResult] = useState<{ request: Request; groups: MeetingGroup[] }>();
  const [fallback, setFallback] = useState(false);
  const request = useMemo<Request>(
    () => [rows, snapshot, search, locale, new Date(day), today, yesterday],
    [rows, snapshot, search, locale, day, today, yesterday]
  );
  const offload = rows.length >= 500 && !fallback && typeof Worker !== 'undefined';
  const immediate = useMemo(() => (offload ? undefined : queryMeetings(...request)), [offload, request]);

  useEffect(() => {
    if (!offload) return;
    // Coalesce source batches and cancel work superseded by a new query.
    // Never render rows from an earlier permission snapshot while waiting.
    let worker: Worker | undefined;
    const timer = setTimeout(() => {
      try {
        worker = new Worker(workerUrl, { type: 'module' });
        worker.onmessage = ({ data }: MessageEvent<GroupOrder[]>) => {
          const byId = new Map(rows.map((row) => [row.rowId, row]));
          const groups = data.map(({ ids, ...group }) => ({ ...group, rows: ids.map((id) => byId.get(id)!) }));

          setResult({ request, groups });
          worker?.terminate();
        };

        worker.onerror = () => setFallback(true);
        worker.postMessage(request);
      } catch {
        setFallback(true);
      }
    }, 50);

    return () => {
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [offload, request, rows]);

  return immediate ?? (result?.request === request ? result.groups : undefined);
}
