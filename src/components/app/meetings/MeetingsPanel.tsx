import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import { onConnectionsChanged } from '@/application/integrations/connection-events';
import {
  type CalendarEvent,
  calendarReminderKey,
  fetchCalendarEvent,
  loadUpcomingMeetings,
} from '@/application/integrations/google-calendar';
import { openCalendarMeeting } from '@/application/integrations/meeting-calendar-launch';
import { getMeetingPage, publishMeeting } from '@/application/integrations/meeting-history';
import { calendarMeetingPage, fileCalendarMeeting } from '@/application/integrations/meeting-page';
import type { MeetingSource } from '@/application/integrations/meeting-page-payload';
import {
  isMeetingSettingsUnsupported,
  subscribeMeetingSettingsSupport,
} from '@/application/integrations/meeting-settings';
import { SettingMenuItem } from '@/application/types';
import { throwIfAborted } from '@/application/utils/shared-request';
import { ReactComponent as CalendarIcon } from '@/assets/icons/calendar.svg';
import { ReactComponent as RefreshIcon } from '@/assets/icons/reset.svg';
import { ReactComponent as TimeIcon } from '@/assets/icons/time.svg';
import { notify } from '@/components/_shared/notify';
import { useAppOperations } from '@/components/app/app.hooks';
import { useServerInfoState } from '@/components/app/hooks/useServerInfo';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';

import { focus, MeetingNotes, Tool } from './MeetingNotes';

type Schedule = Awaited<ReturnType<typeof loadUpcomingMeetings>>;
type Props = { workspaceId: string; userId: string; onClose: () => void; onSavingChange: (saving: boolean) => void };

export default function MeetingsPanel({ workspaceId, userId, onClose, onSavingChange }: Props) {
  const { t, i18n } = useTranslation();
  const profile = useCurrentUserOptional();
  const operations = useAppOperations();
  const [, setSearch] = useSearchParams();
  const supported = useServerInfoState().info?.supports_meeting_notes === true;
  const noSettings = useSyncExternalStore(subscribeMeetingSettingsSupport, isMeetingSettingsUnsupported);
  const [schedule, setSchedule] = useState<Schedule>();
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const launch = useRef<AbortController>();
  const refresh = () => setVersion((n) => n + 1);

  useEffect(() => {
    const unsubscribe = onConnectionsChanged(workspaceId, () => {
      launch.current?.abort();
      setSchedule(undefined);
      refresh();
    });

    return () => {
      unsubscribe();
      launch.current?.abort();
      launch.current = undefined;
    };
  }, [workspaceId]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    setFailed(false);
    setSchedule(undefined);
    void loadUpcomingMeetings(workspaceId, signal).then(
      (result) => {
        if (signal.aborted) return;
        setSchedule(result);
        setFailed(result.incomplete);
      },
      () => {
        if (!signal.aborted) setFailed(true);
      }
    );
    return () => controller.abort();
  }, [workspaceId, version]);

  const settings = (item: SettingMenuItem) => {
    onClose();
    setSearch((previous) => {
      const next = new URLSearchParams(previous);

      next.set('setting', item);
      return next;
    });
  };

  const open = async (event?: CalendarEvent, meetingId?: string) => {
    if (launch.current) return;
    const request = new AbortController();
    const { signal } = request;

    launch.current = request;
    setBusy(true);
    try {
      if (profile && profile.uuid !== userId) throw new Error('Meeting account changed');
      let page = meetingId ? await getMeetingPage(workspaceId, meetingId, signal) : undefined;

      if (!page) {
        const latest = event && (await fetchCalendarEvent(event, signal));

        throwIfAborted(signal);
        if (event && (!latest || calendarReminderKey(latest) !== calendarReminderKey(event))) {
          refresh();
          throw new Error('Calendar event changed');
        }

        const source: MeetingSource = latest ?? { workspaceId, start: Date.now(), attendees: [] };
        const title = [
          latest?.summary || t('document.aiMeeting.titleDefault'),
          new Date(source.start).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }),
        ].join(' - ');
        const create = (beforeCreate?: () => void, refreshCoordination?: () => Promise<void>) =>
          fileCalendarMeeting(
            operations,
            source,
            profile?.attributionUid,
            calendarMeetingPage(source, title, t('document.aiMeeting.attendees')),
            t('document.aiMeeting.meetingSpace'),
            signal,
            () => {
              beforeCreate?.();
              // Once a write starts, closing the dialog could cancel history publication
              // even though the server has already committed the page or row.
              onSavingChange(true);
            },
            refreshCoordination
          );

        if (latest) {
          const result = await openCalendarMeeting(latest, signal, create, operations);

          throwIfAborted(signal);
          if (result.status === 'busy') return notify.warning(t('document.aiMeeting.creatingElsewhere'));
          if (result.status === 'unpublished') notify.warning(t('meetings.linkFailed'));
          page = result.page;
        } else {
          page = await create();
          if (supported && !signal.aborted) {
            try {
              await publishMeeting(operations, workspaceId, page, signal);
            } catch {
              if (!signal.aborted) notify.warning(t('meetings.linkFailed'));
            }
          }
        }
      }

      throwIfAborted(signal);
      await operations.toView(page.viewId, page.rowId ?? page.blockId);
      if (!signal.aborted) onClose();
    } catch {
      if (!signal.aborted) {
        if (meetingId) refresh();
        notify.error(t('meetings.actionError'));
      }
    } finally {
      onSavingChange(false);
      if (launch.current === request) {
        launch.current = undefined;
        setBusy(false);
      }
    }
  };

  const events = schedule?.events ?? [];
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className='appflowy-scroller min-h-0 min-w-0 space-y-6 overflow-y-auto text-sm text-text-primary'>
      <section className='space-y-2'>
        <div className='flex items-center justify-between gap-2'>
          <h3 className='flex items-center gap-2 font-semibold text-text-secondary'>
            <CalendarIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />
            {t('meetings.upcoming')}
          </h3>
          <Tool label={t('meetings.refresh')} onClick={refresh}>
            <RefreshIcon aria-hidden='true' className='h-4 w-4' />
          </Tool>
        </div>
        {failed && (
          <div role='alert' className='flex flex-wrap items-center justify-between gap-2'>
            {t('meetings.calendarError')}
            <Button variant='outline' className={focus} onClick={refresh}>
              {t('button.retry')}
            </Button>
          </div>
        )}
        {!failed && !schedule && <Progress variant='primary' />}
        {schedule && !schedule.connected && (
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <p className='min-w-32 flex-1 text-text-secondary'>{t('meetings.connect')}</p>
            <Button
              variant='outline'
              className={focus}
              disabled={busy}
              onClick={() => settings(SettingMenuItem.CONNECTIONS)}
            >
              {t('settings.connections.menuLabel')}
            </Button>
          </div>
        )}
        {schedule?.connected && !events.length && !failed && (
          <p className='text-text-secondary'>{t('meetings.noUpcoming')}</p>
        )}
        {!!events.length && (
          <ul className='divide-y divide-border-primary rounded-500 bg-surface-container-layer-01 px-3 py-1'>
            {(expanded ? events : events.slice(0, 4)).map((event) => (
              <li key={calendarReminderKey(event)} className='flex flex-wrap items-center gap-2 py-2'>
                <TimeIcon aria-hidden='true' className='h-4 w-4 shrink-0 text-text-secondary' />
                <div className='min-w-32 flex-1 break-words'>
                  <p className='font-medium'>{event.summary || t('document.aiMeeting.titleDefault')}</p>
                  <p className='mt-1 text-xs text-text-secondary'>{date.format(event.start)}</p>
                </div>
                <div className='ml-auto flex flex-wrap justify-end gap-2'>
                  <Button asChild variant='ghost' className={focus}>
                    <a href={event.meetUrl} target='_blank' rel='noopener noreferrer'>
                      {t('meetings.join')}
                    </a>
                  </Button>
                  <Button variant='outline' className={focus} disabled={busy} onClick={() => void open(event)}>
                    {t('meetings.prepare')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {events.length > 4 && (
          <Button variant='ghost' className={focus} onClick={() => setExpanded(!expanded)}>
            {t(expanded ? 'button.seeLess' : 'button.seeMore')}
          </Button>
        )}
      </section>
      <MeetingNotes
        workspaceId={workspaceId}
        supported={supported}
        refresh={version}
        busy={busy}
        onOpen={(note) => void open(undefined, note.meeting_id)}
        onCreate={() => void open()}
        onSettings={noSettings || busy ? undefined : () => settings(SettingMenuItem.MEETING_NOTES)}
      />
    </div>
  );
}
