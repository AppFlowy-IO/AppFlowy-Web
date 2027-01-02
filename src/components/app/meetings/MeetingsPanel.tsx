import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';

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
import {
  findMeetingTrashItem,
  MeetingDestinationUnavailable,
  type NamedMeetingDestination,
} from '@/application/integrations/meeting-destination-trash';
import { calendarMeetingPage, fileCalendarMeeting } from '@/application/integrations/meeting-page';
import type { MeetingSource } from '@/application/integrations/meeting-page-payload';
import {
  isMeetingSettingsUnsupported,
  subscribeMeetingSettingsSupport,
} from '@/application/integrations/meeting-settings';
import type { MeetingChatSource } from '@/application/services/js-services/http/meeting-chat-api';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { DateFormat, SettingMenuItem, TimeFormat } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { throwIfAborted } from '@/application/utils/shared-request';
import { ReactComponent as CalendarIcon } from '@/assets/icons/calendar.svg';
import { ReactComponent as MeetingsCalendar } from '@/assets/icons/meetings_calendar.svg';
import { ReactComponent as RefreshIcon } from '@/assets/icons/reload.svg';
import { ReactComponent as TimeIcon } from '@/assets/icons/time.svg';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { notify } from '@/components/_shared/notify';
import { useAppOperations } from '@/components/app/app.hooks';
import { AppEventEmitterContext } from '@/components/app/contexts/AppEventEmitterContext';
import { onMeetingFocus } from '@/components/app/hooks/meeting-focus';
import { useRowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import { PageEva } from '@/components/editor/components/blocks/ai-meeting/PageEva';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { getDateFormat, getTimeFormat, renderDate } from '@/utils/time';

import { MeetingNotes } from './MeetingNotes';
import {
  focus,
  MeetingError,
  MeetingLabel,
  MeetingSection,
  MeetingSectionSkeleton,
  useMeetingEventTime,
} from './MeetingSection';
import { UpcomingEventsPreview } from './upcoming-events-preview';

type Schedule = Awaited<ReturnType<typeof loadUpcomingMeetings>> & { cached?: boolean };
type FilingRecovery = {
  destination: NamedMeetingDestination;
  event?: CalendarEvent;
  item?: { view_id: string; name: string };
  isCurrent: () => boolean;
  failed?: boolean;
};
type Props = {
  workspaceId: string;
  userId: string;
  canCreate: boolean;
  onSavingChange: (saving: boolean) => void;
};

export default function MeetingsPanel({ workspaceId, userId, canCreate, onSavingChange }: Props) {
  const { t, i18n } = useTranslation();
  const formatStart = useMeetingEventTime();
  const profile = useCurrentUserOptional();
  const upcomingPreview = useContext(UpcomingEventsPreview);
  const operations = useAppOperations();
  const peekLayout = useRowPeekLayout();
  const [, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const noSettings = useSyncExternalStore(subscribeMeetingSettingsSupport, isMeetingSettingsUnsupported);
  const updates = useContext(AppEventEmitterContext);
  const [schedule, setSchedule] = useState<Schedule>();
  const [calendarRevision, reloadCalendar] = useState(0);
  const calendarRequest = useRef<AbortController>();
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState<CalendarEvent[]>([]);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<FilingRecovery>();
  const launch = useRef<AbortController>();
  const publishing = useRef(false);
  const refresh = () => reloadCalendar((n) => n + 1);

  useEffect(() => {
    const stopFocus = onMeetingFocus(() => {
      if (!launch.current) refresh();
    });
    const unsubscribe = onConnectionsChanged(workspaceId, () => {
      launch.current?.abort();
      setRecovery(undefined);
      calendarRequest.current?.abort();
      setPreview([]);
      setSchedule(undefined);
      refresh();
    });

    return () => {
      stopFocus();
      unsubscribe();
      // A committed calendar write still needs to finish its reservation.
      // Navigation cancels lookups and prevents late navigation back to the note.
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
      setSchedule((current) => {
        if (!current) return current;
        const next = previewUpcomingChange(current, change);

        // A push describes just one account. Wait for the other copies before filing.
        return next === current ? current : { ...next, cached: true };
      });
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
    setSchedule(upcomingPreview?.readUpcoming(workspaceId));
  }, [upcomingPreview, workspaceId, userId]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    calendarRequest.current = controller;
    setLoading(true);
    setFailed(false);
    setPreview([]);
    void loadUpcomingMeetings(workspaceId, signal, setPreview)
      .then(
        (result) => {
          if (signal.aborted) return;
          setPreview([]);
          upcomingPreview?.replaceUpcoming(result);
          setSchedule(result);
          setFailed(result.incomplete);
        },
        () => {
          if (signal.aborted) return;
          setPreview([]);
          upcomingPreview?.clearUpcoming();
          setSchedule(undefined);
          setFailed(true);
        }
      )
      .finally(() => {
        if (calendarRequest.current === controller) {
          calendarRequest.current = undefined;
          if (!signal.aborted) setLoading(false);
        }
      });
    return () => controller.abort();
  }, [workspaceId, userId, calendarRevision, upcomingPreview]);

  const settings = (item: SettingMenuItem) => {
    setSearch((previous) => {
      const next = new URLSearchParams(previous);

      next.set('setting', item);
      return next;
    });
  };

  const open = async (event?: CalendarEvent, retry?: FilingRecovery) => {
    if (!canCreate || launch.current) return;
    const request = new AbortController();
    const { signal } = request;
    const account = captureTokenSession();
    const server = getCloudBaseURL();
    const isCurrent = () => !signal.aborted && isTokenSessionCurrent(account) && server === getCloudBaseURL();

    launch.current = request;
    setBusy(true);
    try {
      // Avoid filing an extra note for each click on a draft that can't close.
      if (peekLayout && !(await peekLayout.prepareNavigation())) return;
      if (launch.current !== request || !isCurrent()) return;
      if (profile && profile.uuid !== userId) throw new Error('Meeting account changed');
      if (retry) {
        // An omitted id restores the whole Trash. Only submit the confirmed root.
        if (!retry.isCurrent() || !retry.item?.view_id || !operations.restorePage) {
          setRecovery(undefined);
          return notify.error(t('meetings.filingFailed'));
        }

        try {
          await operations.restorePage(retry.item.view_id);
        } catch {
          if (launch.current === request && isCurrent()) setRecovery({ ...retry, failed: true });
          return;
        }

        if (launch.current !== request || !isCurrent()) return;
        setRecovery(undefined);
      }

      let page: Awaited<ReturnType<typeof fileCalendarMeeting>>;
      let created = !event;
      const latest = event && (await fetchCalendarEvent(event, signal));

      throwIfAborted(signal);
      if (event && (!latest || calendarReminderKey(latest) !== calendarReminderKey(event))) {
        refresh();
        throw new Error('Calendar event changed');
      }

      const source: MeetingSource = latest ?? { workspaceId, start: Date.now(), attendees: [] };
      // Match Desktop's date and time preferences for ad hoc notes. Event
      // titles already identify the meeting and use its scheduled start.
      const timestamp = latest
        ? new Date(source.start).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })
        : renderDate(
            source.start,
            [
              getDateFormat(Number(profile?.metadata?.[MetadataKey.DateFormat] ?? DateFormat.Friendly)),
              getTimeFormat(Number(profile?.metadata?.[MetadataKey.TimeFormat] ?? TimeFormat.TwentyFourHour)),
            ].join(' ')
          );
      const title = [latest?.summary || t('document.aiMeeting.titleDefault'), timestamp].join(' - ');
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
            if (publishing.current) return;
            publishing.current = true;
            onSavingChange(true);
          },
          refreshCoordination,
          retry?.destination
        );

      if (latest) {
        const result = await openCalendarMeeting(latest, signal, create);

        throwIfAborted(signal);
        if (launch.current !== request) return;
        if (result.status === 'busy') return notify.warning(t('document.aiMeeting.creatingElsewhere'));
        if (result.status === 'unpublished') notify.warning(t('meetings.linkFailed'));
        created = result.status === 'created';
        page = result.page;
      } else {
        page = await create();
      }

      if (launch.current !== request || !isCurrent()) return;
      if (peekLayout) {
        const saved = await peekLayout.prepareNavigation();

        if (launch.current !== request || signal.aborted) return;
        if (!saved) {
          if (created) notify.warning(t('meetings.savedWithoutOpening'));
          return;
        }
      }

      if (!isCurrent()) return;
      await operations.toView(page.viewId, page.rowId);
    } catch (error) {
      if (launch.current !== request || !isCurrent()) return;
      if (error instanceof MeetingDestinationUnavailable && !publishing.current) {
        if (retry) return notify.error(t('meetings.filingFailed'));
        // Calendar coordination has released its reservation by this point.
        const trash = error.checkTrash && operations.loadTrashViews
          ? await operations.loadTrashViews().catch(() => [])
          : [];

        if (launch.current !== request || !isCurrent()) return;
        const item = findMeetingTrashItem(workspaceId, error.destination, trash);

        setRecovery({ destination: error.destination, event, item, isCurrent });
      } else {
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

  // The citation has passed /source. Preserve the row draft guard and use
  // the editor's existing row + paragraph deep link without copying private text.
  async function openMeetingSource(source: MeetingChatSource, signal: AbortSignal) {
    if (!source.view_id || !source.source_id) return false;
    const session = captureTokenSession();

    if (peekLayout && !(await peekLayout.prepareNavigation())) return true;
    if (signal.aborted || !isTokenSessionCurrent(session)) return false;

    const params = new URLSearchParams({ r: source.source_id });

    if (source.meeting_section !== 'database') params.set('blockId', source.block_id);
    navigate({ pathname: `/app/${workspaceId}/${source.view_id}`, search: params.toString() });
    return true;
  }

  const events = schedule?.events ?? (failed ? [] : preview);
  const showPlaceholder = loading && !schedule && !events.length;
  const refreshing = loading && !showPlaceholder;
  // A cancellation or a changed link may still be in flight.
  const calendarBusy = busy || !!schedule?.cached;

  // Calendar previews arrive in batches. Keep the grid out of those renders
  // while its actions still see the latest account and navigation state.
  const actions = useLatest({ open, settings });
  const notes = useMemo(
    () => (
      <MeetingNotes
        workspaceId={workspaceId}
        busy={busy || !canCreate}
        onCreate={() => void actions.current.open()}
        onSettings={noSettings || busy ? undefined : () => actions.current.settings(SettingMenuItem.MEETING_NOTES)}
      />
    ),
    [actions, busy, canCreate, noSettings, workspaceId]
  );

  return (
    <div className='flex min-w-0 flex-col gap-5 text-sm text-text-primary'>
      <PageEva
        readOnly
        workspaceId={workspaceId}
        sourceId={workspaceId}
        title={t('meetings.title')}
        openMeetingSource={openMeetingSource}
      />
      <MeetingSection
        title={t('meetings.upcoming')}
        icon={<CalendarIcon aria-hidden='true' className='h-5 w-5' />}
        actions={
          <Tooltip delayDuration={500}>
            <TooltipTrigger asChild>
              <Button
                type='button'
                variant='ghost'
                aria-label={t('meetings.refresh')}
                loading={refreshing}
                disabled={busy || loading}
                className={cn(focus, 'ml-auto h-9 w-9 p-2 text-text-secondary')}
                onClick={refresh}
              >
                {refreshing ? (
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
        {failed && <MeetingError message={t('meetings.calendarError')} retry={refresh} />}
        {showPlaceholder && <MeetingSectionSkeleton section='events' />}
        {schedule && !schedule.connected && (
          <div className='flex flex-col items-center py-3 text-center'>
            <MeetingsCalendar aria-hidden='true' className='h-10 w-10 text-[color:var(--semantic-icon-secondary)]' />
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
                    <MeetingLabel title={event.summary || t('document.aiMeeting.titleDefault')} />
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
                    disabled={calendarBusy || !schedule || !canCreate}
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
      {notes}
      {recovery && (
        <Dialog open onOpenChange={(open) => !open && !busy && setRecovery(undefined)}>
          <DialogContent size='md' showCloseButton={!busy} className='overflow-y-auto'>
            <DialogHeader>
              <DialogTitle>{t('meetings.restoreTitle')}</DialogTitle>
              <DialogDescription className='break-words'>
                {recovery.item
                  ? t('meetings.restoreLocation', { name: recovery.item.name || recovery.destination.name || t('untitled') })
                  : t('meetings.filingFailed')}
              </DialogDescription>
            </DialogHeader>
            {recovery.failed && (
              <p role='alert' className='text-text-error'>
                {t('meetings.restoreFailed')}
              </p>
            )}
            <DialogFooter className='sm:flex-wrap'>
              <Button variant='ghost' disabled={busy} onClick={() => setRecovery(undefined)}>
                {t('button.cancel')}
              </Button>
              {!noSettings && (
                <Button
                  variant='outline'
                  disabled={busy}
                  onClick={() => {
                    setRecovery(undefined);
                    settings(SettingMenuItem.MEETING_NOTES);
                  }}
                >
                  {t('meetings.settings')}
                </Button>
              )}
              {recovery.item && operations.restorePage && (
                <Button disabled={busy || !canCreate} loading={busy} onClick={() => void open(recovery.event, recovery)}>
                  {t('meetings.restoreAndRetry')}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
