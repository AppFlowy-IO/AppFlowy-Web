import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import { APP_EVENTS } from '@/application/constants';
import type { UpcomingChange } from '@/application/integrations/calendar-events';
import { onConnectionsChanged } from '@/application/integrations/connection-events';
import {
  type CalendarEvent,
  calendarReminderKey,
  fetchCalendarEvent,
  loadUpcomingMeetings,
  previewUpcomingChange,
} from '@/application/integrations/google-calendar';
import { openCalendarMeeting } from '@/application/integrations/meeting-calendar-launch';
import { getMeetingPage, type MeetingNote, publishMeeting } from '@/application/integrations/meeting-history';
import { calendarMeetingPage, fileCalendarMeeting } from '@/application/integrations/meeting-page';
import type { MeetingSource } from '@/application/integrations/meeting-page-payload';
import {
  isMeetingSettingsUnsupported,
  subscribeMeetingSettingsSupport,
} from '@/application/integrations/meeting-settings';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { SettingMenuItem } from '@/application/types';
import { throwIfAborted } from '@/application/utils/shared-request';
import { ReactComponent as CalendarIcon } from '@/assets/icons/calendar.svg';
import { ReactComponent as RefreshIcon } from '@/assets/icons/reload.svg';
import { ReactComponent as TimeIcon } from '@/assets/icons/time.svg';
import { notify } from '@/components/_shared/notify';
import { useAppOperations, useOpenPageModal, useScheduleDeferredCleanup } from '@/components/app/app.hooks';
import { AppEventEmitterContext } from '@/components/app/contexts/AppEventEmitterContext';
import { onMeetingFocus } from '@/components/app/hooks/meeting-focus';
import { useRowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import { MeetingRecorderContext } from '@/components/editor/components/blocks/ai-meeting/MeetingRecorderContext';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { getCloudBaseURL } from '@/utils/cloud-base-url';

import { MeetingHistoryPreview } from './meeting-history-preview';
import { MeetingNotes } from './MeetingNotes';
import { focus, MeetingLoading, MeetingRetry, MeetingSection, useMeetingDateTime } from './MeetingSection';

type Schedule = Awaited<ReturnType<typeof loadUpcomingMeetings>> & { cached?: boolean };
type Props = {
  workspaceId: string;
  userId: string;
  supported: boolean;
  onSavingChange: (saving: boolean) => void;
};

export default function MeetingsPanel({ workspaceId, userId, supported, onSavingChange }: Props) {
  const { t, i18n } = useTranslation();
  const formatStart = useMeetingDateTime('event');
  const profile = useCurrentUserOptional();
  const historyPreview = useContext(MeetingHistoryPreview);
  const operations = useAppOperations();
  const openPageModal = useOpenPageModal();
  const peekLayout = useRowPeekLayout();
  const scheduleDeferredCleanup = useScheduleDeferredCleanup();
  const recorder = useContext(MeetingRecorderContext);
  const [, setSearch] = useSearchParams();
  const noSettings = useSyncExternalStore(subscribeMeetingSettingsSupport, isMeetingSettingsUnsupported);
  const updates = useContext(AppEventEmitterContext);
  const [schedule, setSchedule] = useState<Schedule>();
  const [calendarRevision, reloadCalendar] = useState(0);
  const calendarRequest = useRef<AbortController>();
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState<CalendarEvent[]>([]);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [version, setVersion] = useState(0);
  const [historyReset, setHistoryReset] = useState(0);
  const [busy, setBusy] = useState(false);
  const launch = useRef<AbortController>();
  const publishing = useRef(false);
  const refresh = () => setVersion((n) => n + 1);

  useEffect(() => {
    // A note may have been published on Desktop while this tab was away.
    const stopFocus = onMeetingFocus(() => {
      if (!launch.current) setVersion((value) => value + 1);
    });
    const unsubscribe = onConnectionsChanged(workspaceId, () => {
      launch.current?.abort();
      calendarRequest.current?.abort();
      setPreview([]);
      setSchedule(undefined);
      refresh();
    });

    return () => {
      stopFocus();
      unsubscribe();
      // Navigation cancels lookups. A dispatched creation still has to publish
      // its history entry, but loses permission to navigate when the page leaves.
      if (!publishing.current) launch.current?.abort();
      launch.current = undefined;
      onSavingChange(false);
    };
  }, [workspaceId, userId, onSavingChange]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ready = updates?.webSocketReadyState;
    const reconcile = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        reloadCalendar((value) => value + 1);
      }, 200);
    };

    const changed = (change: UpcomingChange) => {
      if (change.workspaceId !== workspaceId) return;
      calendarRequest.current?.abort();
      setSchedule((current) => current && previewUpcomingChange(current, change));
      reconcile();
    };

    const status = (state: number) => {
      if (state === 1 && ready !== undefined && ready !== 1) reconcile();
      ready = state;
    };

    // A provider edit may happen while all other devices are offline.
    const interval = setInterval(() => {
      if (!document.hidden && !calendarRequest.current) reconcile();
    }, 120_000);

    updates?.on(APP_EVENTS.UPCOMING_EVENTS_CHANGED, changed);
    updates?.on(APP_EVENTS.WEBSOCKET_STATUS, status);
    return () => {
      updates?.off(APP_EVENTS.UPCOMING_EVENTS_CHANGED, changed);
      updates?.off(APP_EVENTS.WEBSOCKET_STATUS, status);
      clearInterval(interval);
      clearTimeout(timer);
    };
  }, [updates, workspaceId]);

  useLayoutEffect(() => {
    setPreview([]);
    setSchedule(historyPreview?.readUpcoming(workspaceId));
  }, [historyPreview, workspaceId, userId]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    calendarRequest.current = controller;
    setLoading(true);
    setFailed(false);
    setPreview([]);
    void loadUpcomingMeetings(workspaceId, signal, setPreview).then(
      (result) => {
        if (signal.aborted) return;
        setPreview([]);
        historyPreview?.replaceUpcoming(result);
        setSchedule(result);
        setFailed(result.incomplete);
      },
      () => {
        if (signal.aborted) return;
        setPreview([]);
        historyPreview?.clearUpcoming();
        setSchedule(undefined);
        setFailed(true);
      }
    ).finally(() => {
      if (calendarRequest.current === controller) {
        calendarRequest.current = undefined;
        if (!signal.aborted) setLoading(false);
      }
    });
    return () => controller.abort();
  }, [workspaceId, userId, version, calendarRevision, historyPreview]);

  const settings = (item: SettingMenuItem) => {
    setSearch((previous) => {
      const next = new URLSearchParams(previous);

      next.set('setting', item);
      return next;
    });
  };

  const invalidateNotes = () => {
    historyPreview?.clear();
    setHistoryReset((n) => n + 1);
    refresh();
  };

  const moveToTrash = async (note: MeetingNote) => {
    if (launch.current || !note.target?.row_id) return;
    const request = new AbortController();

    launch.current = request;
    setBusy(true);
    onSavingChange(true);
    try {
      const { moveMeetingRowToTrash } = await import('@/application/integrations/meeting-row-trash');

      await moveMeetingRowToTrash({
        operations,
        workspaceId,
        userId,
        note,
        signal: request.signal,
        scheduleDeferredCleanup,
        isRecording: () => {
          const active = recorder?.getSnapshot().active;

          return active?.viewId === note.target.document_id || active?.blockId === note.target.block_id;
        },
      });
    } catch {
      if (!request.signal.aborted) notify.error(t('meetings.trashError'));
    } finally {
      // A moved note or a revoked permission invalidates the old result too.
      if (!request.signal.aborted) invalidateNotes();
      if (launch.current === request) {
        onSavingChange(false);
        launch.current = undefined;
        setBusy(false);
      }
    }
  };

  const open = async (event?: CalendarEvent, meetingId?: string, peek = false) => {
    if (launch.current) return;
    const request = new AbortController();
    const { signal } = request;
    const account = captureTokenSession();
    const server = getCloudBaseURL();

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
              publishing.current = true;
              onSavingChange(true);
            },
            refreshCoordination
          );

        if (latest) {
          const result = await openCalendarMeeting(latest, signal, create, operations);

          throwIfAborted(signal);
          if (launch.current !== request) return;
          if (result.status === 'busy') return notify.warning(t('document.aiMeeting.creatingElsewhere'));
          if (result.status === 'unpublished') notify.warning(t('meetings.linkFailed'));
          page = result.page;
        } else {
          page = await create();
          if (!isTokenSessionCurrent(account) || server !== getCloudBaseURL()) return;
          if (supported && !signal.aborted) {
            try {
              await publishMeeting(operations, workspaceId, page, signal);
            } catch {
              if (launch.current === request && !signal.aborted) notify.warning(t('meetings.linkFailed'));
            }
          }
        }
      }

      if (launch.current !== request || signal.aborted) return;
      if (peekLayout?.owner) {
        const saved = await peekLayout.prepareNavigation();

        if (!saved || launch.current !== request || signal.aborted) return;
      }

      if (peek && openPageModal) {
        openPageModal(
          page.viewId,
          page.rowId && peekLayout
            ? { placement: 'side', rowId: page.rowId, rowPeek: true }
            : { placement: 'side', rowId: page.rowId }
        );
        return;
      }

      await operations.toView(page.viewId, page.rowId ?? page.blockId);
    } catch {
      if (launch.current === request && !signal.aborted) {
        if (meetingId) {
          // The note may no longer be shared. Drop the titles before checking again.
          invalidateNotes();
        }

        notify.error(t('meetings.actionError'));
      }
    } finally {
      publishing.current = false;
      if (launch.current === request) {
        onSavingChange(false);
        launch.current = undefined;
        setBusy(false);
      }
    }
  };

  const events = schedule?.events ?? (failed ? [] : preview);
  // A cancellation or a changed link may still be in flight.
  const calendarBusy = busy || !!schedule?.cached;

  return (
    <div className='min-w-0 space-y-5 text-sm text-text-primary'>
      <MeetingSection
        title={t('meetings.upcoming')}
        icon={<CalendarIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />}
        actions={
          <Tooltip delayDuration={500}>
            <TooltipTrigger asChild>
              <Button
                type='button'
                variant='ghost'
                aria-label={t('meetings.refresh')}
                loading={loading}
                disabled={busy}
                className={cn(focus, 'ml-auto h-9 w-9 p-2 text-text-secondary')}
                onClick={refresh}
              >
                {loading ? (
                  <Progress variant='primary' aria-hidden='true' />
                ) : (
                  <RefreshIcon aria-hidden='true' className='h-5 w-5' />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side='left' sideOffset={4} collisionPadding={8} className='break-words'>
              {t('meetings.refresh')}
            </TooltipContent>
          </Tooltip>
        }
      >
        {failed && <MeetingRetry message={t('meetings.calendarError')} retry={refresh} />}
        {loading && !schedule && !events.length && <MeetingLoading />}
        {schedule && !schedule.connected && (
          <div className='flex flex-col items-center py-4 text-center'>
            <CalendarIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />
            <p className='py-3 text-text-secondary'>{t('meetings.connect')}</p>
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
          <p className='py-3 text-text-secondary'>{t('meetings.noUpcoming')}</p>
        )}
        {!!events.length && (
          <ul className='divide-y divide-border-primary'>
            {(expanded ? events : events.slice(0, 4)).map((event) => (
              <li key={calendarReminderKey(event)} className='flex flex-wrap items-center gap-x-2 gap-y-1.5 py-2'>
                <div className='flex min-w-0 grow basis-64 items-center gap-3'>
                  <TimeIcon aria-hidden='true' className='h-5 w-5 shrink-0 text-text-secondary' />
                  <div className='min-w-0 flex-1'>
                    <EventTitle title={event.summary || t('document.aiMeeting.titleDefault')} />
                    <time
                      className='mt-1 block text-xs text-text-secondary'
                      dateTime={new Date(event.start).toISOString()}
                    >
                      {formatStart(event.start)}
                    </time>
                  </div>
                </div>
                <div className='ml-auto flex flex-wrap items-center justify-end gap-1.5'>
                  <Button asChild variant='ghost' disabled={calendarBusy} className={cn(focus, 'px-4 font-medium')}>
                    <a href={calendarBusy ? undefined : event.meetUrl} target='_blank' rel='noopener noreferrer'>
                      {t('meetings.join')}
                    </a>
                  </Button>
                  <Button
                    variant='outline'
                    className={cn(focus, 'h-8 px-4 font-medium')}
                    disabled={calendarBusy}
                    onClick={() => void open(event)}
                  >
                    {t('meetings.prepare')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {events.length > 4 && (
          <Button variant='ghost' className={focus} onClick={() => setExpanded(!expanded)}>
            {expanded ? t('button.seeLess') : t('dashboard.picker.showMore', { count: events.length - 4 })}
          </Button>
        )}
      </MeetingSection>
      <MeetingNotes
        key={JSON.stringify([workspaceId, userId, supported])}
        workspaceId={workspaceId}
        supported={supported}
        refresh={historyReset}
        revalidate={version}
        busy={busy}
        onOpen={(note) => void open(undefined, note.meeting_id)}
        onPeek={(note) => void open(undefined, note.meeting_id, true)}
        onMoveToTrash={(note) => void moveToTrash(note)}
        onCreate={() => void open()}
        onSettings={noSettings || busy ? undefined : () => settings(SettingMenuItem.MEETING_NOTES)}
      />
    </div>
  );
}

function EventTitle({ title }: { title: string }) {
  const label = useRef<HTMLParagraphElement>(null);
  const [clipped, setClipped] = useState(false);
  const [open, setOpen] = useState(false);

  // Only add a tab stop when the title needs a tooltip to be read in full.
  useLayoutEffect(() => {
    const text = label.current;

    if (!text) return;
    const measure = () => {
      const truncated = text.scrollWidth > text.clientWidth;

      setClipped(truncated);
      if (!truncated) setOpen(false);
    };

    measure();
    const observer = new ResizeObserver(measure);

    observer.observe(text);
    return () => observer.disconnect();
  }, [title]);

  return (
    <Tooltip delayDuration={500} open={open} onOpenChange={(next) => setOpen(next && clipped)}>
      <TooltipTrigger asChild>
        <p ref={label} className={cn(focus, 'truncate font-medium')} tabIndex={clipped ? 0 : undefined}>
          {title}
        </p>
      </TooltipTrigger>
      <TooltipContent sideOffset={4} collisionPadding={8} className='max-w-xs break-words'>
        {title}
      </TooltipContent>
    </Tooltip>
  );
}
