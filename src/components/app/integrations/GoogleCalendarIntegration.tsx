import { useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { onConnectionsChanged } from '@/application/integrations/connection-events';
import {
  CALENDAR_REMINDER_LEAD_MS,
  CalendarEvent,
  CalendarReminders,
  calendarReminderKey,
  fetchCalendarEvent,
  reminderWindowEnd,
} from '@/application/integrations/google-calendar';
import { openCalendarMeeting } from '@/application/integrations/meeting-calendar-launch';
import { calendarMeetingPage, fileCalendarMeeting } from '@/application/integrations/meeting-page';
import { requestMeetingStart } from '@/application/integrations/meeting-start';
import { captureTokenSession, isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';
import { Role } from '@/application/types';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { useAppOperations, useCurrentWorkspaceId, useUserWorkspaceInfo } from '@/components/app/app.hooks';
import { useMeetingAvailability } from '@/components/app/hooks/useMeetingEnabled';
import { canLeaveRowPeek, RowPeekGuardRefContext } from '@/components/database/row-peek/RowPeekGuards';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { getErrorMessage } from '@/utils/errors';

type FiledReminder = {
  result: Exclude<Awaited<ReturnType<typeof openCalendarMeeting>>, { status: 'busy' }>;
  account: TokenSessionWitness;
  server: string;
};

export function GoogleCalendarIntegration() {
  const workspaceId = useCurrentWorkspaceId();
  const available = useMeetingAvailability();
  const workspace = useUserWorkspaceInfo();

  return available !== false && workspaceId && workspace?.userId && workspace.selectedWorkspace.role !== Role.Guest ? (
    <WorkspaceCalendar
      key={`${workspaceId}:${workspace.userId}`}
      workspaceId={workspaceId}
      userId={workspace.userId}
      enabled={available === true}
    />
  ) : null;
}

function WorkspaceCalendar({ workspaceId, userId, enabled }: { workspaceId: string; userId: string; enabled: boolean }) {
  const { t } = useTranslation();
  const translate = useLatest(t);
  const available = useLatest(enabled);
  const profile = useCurrentUserOptional();
  const operations = useAppOperations();
  const guard = useContext(RowPeekGuardRefContext);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [now, setNow] = useState(Date.now);
  const [launching, setLaunching] = useState(false);
  const launchInFlight = useRef<AbortController>();
  const reminders = useRef<CalendarReminders>();
  const filed = useRef(new Map<string, FiledReminder>());

  useEffect(() => {
    const controller = new AbortController();
    const notifications = new Map<string, Notification>();
    const service = new CalendarReminders(
      workspaceId,
      userId,
      (event, replace) => {
        setNow(Date.now());
        const key = calendarReminderKey(event);

        if (replace) {
          setEvents((current) => current.map((value) => calendarReminderKey(value) === key ? event : value));
          return;
        }

        setEvents((current) => [
          ...current.filter((value) => calendarReminderKey(value) !== key),
          event,
        ]);
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          const started = event.start <= Date.now();
          const notification = new Notification(
            translate.current(started ? 'document.aiMeeting.calendarStarted' : 'document.aiMeeting.calendarReminder'),
            {
              body: translate.current(
                started ? 'document.aiMeeting.calendarStartedBody' : 'document.aiMeeting.calendarReminderBody',
                {
                  summary: event.summary || translate.current('document.aiMeeting.titleDefault'),
                }
              ),
              tag: key,
            }
          );

          notification.onclick = () => {
            window.focus();
            notification.close();
          };

          notifications.set(key, notification);
        }
      },
      (key) => {
        filed.current.delete(key);
        setEvents((current) => current.filter((event) => calendarReminderKey(event) !== key));
        notifications.get(key)?.close();
        notifications.delete(key);
      }
    );

    reminders.current = service;
    service.setAvailable(available.current);
    const unsubscribe = onConnectionsChanged(workspaceId, () => {
      // A disconnected account must not file attendees from a late event response.
      filed.current.clear();
      launchInFlight.current?.abort();
      launchInFlight.current = undefined;
      setLaunching(false);
      service.connectionsChanged();
    });
    const focus = () => service.focus();
    const start = () =>
      new Promise<void>((resolve) => {
        if (controller.signal.aborted) {
          resolve();
          return;
        }

        service.start();
        controller.signal.addEventListener(
          'abort',
          () => {
            service.dispose();
            resolve();
          },
          { once: true }
        );
      });

    // One tab owns polling and reminders. The next tab takes over when it closes.
    if (navigator.locks) {
      void navigator.locks
        .request(`appflowy-calendar-${workspaceId}`, { signal: controller.signal }, start)
        .catch(() => undefined);
    } else {
      void start();
    }

    window.addEventListener('focus', focus);
    return () => {
      launchInFlight.current?.abort();
      controller.abort();
      service.dispose();
      unsubscribe();
      window.removeEventListener('focus', focus);
      notifications.forEach((notification) => notification.close());
    };
  }, [workspaceId, userId, translate, available]);

  useEffect(() => {
    reminders.current?.setAvailable(enabled);
  }, [enabled]);

  // Polling may be several minutes away or offline when the meeting starts or expires.
  useEffect(() => {
    let next = Infinity;

    for (const event of events) {
      const end = reminderWindowEnd(event);

      if (end <= now) reminders.current?.dismiss(event);
      else next = Math.min(next, event.start > now ? event.start : end);
    }

    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()));

    return () => clearTimeout(timer);
  }, [events, now]);

  const launch = async (event: CalendarEvent) => {
    if (launchInFlight.current || !available.current) return;
    const request = new AbortController();
    const { signal } = request;
    const account = captureTokenSession();
    const server = getCloudBaseURL();
    const current = () =>
      launchInFlight.current === request && !signal.aborted && available.current &&
      isTokenSessionCurrent(account) && getCloudBaseURL() === server;

    launchInFlight.current = request;
    setLaunching(true);
    // Reserve the window during the click so browser popup blockers do not eat the Meet link.
    const meetWindow = window.open('about:blank', '_blank');

    if (meetWindow) meetWindow.opener = null;
    let cancelStart: (() => void) | undefined;

    try {
      const latest = await fetchCalendarEvent(event, signal);

      if (!current()) {
        meetWindow?.close();
        return;
      }

      if (
        !latest ||
        calendarReminderKey(latest) !== calendarReminderKey(event) ||
        latest.start - CALENDAR_REMINDER_LEAD_MS > Date.now() ||
        reminderWindowEnd(latest) <= Date.now()
      ) {
        reminders.current?.dismiss(event);
        if (latest) void reminders.current?.refresh();
        meetWindow?.close();
        return;
      }

      if (!(await canLeaveRowPeek(guard)) || !current()) {
        meetWindow?.close();
        return;
      }

      const title = `${latest.summary || translate.current('document.aiMeeting.titleDefault')} - ${new Date(
        latest.start
      ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

      if (profile && profile.uuid !== userId) throw new Error('Meeting account changed');
      // A draft can open during filing. A second click on this reminder must
      // reuse its note even on a server without occurrence reservations.
      const key = calendarReminderKey(latest);
      const prior = filed.current.get(key);
      const resume = prior && prior.server === server && isTokenSessionCurrent(prior.account) ? prior.result : undefined;
      const result = resume ?? await openCalendarMeeting(
        latest,
        signal,
        (beforeCreate, refreshCoordination) =>
          fileCalendarMeeting(
            operations,
            latest,
            profile?.attributionUid,
            calendarMeetingPage(latest, title, translate.current('document.aiMeeting.attendees')),
            translate.current('document.aiMeeting.meetingSpace'),
            signal,
            beforeCreate,
            refreshCoordination
          )
      );

      if (!current()) {
        meetWindow?.close();
        return;
      }

      if (result.status === 'busy') {
        meetWindow?.close();
        toast.info(translate.current('document.aiMeeting.creatingElsewhere'));
        return;
      }

      const { page } = result;
      const saved = await canLeaveRowPeek(guard);

      if (!current() || !saved) {
        if (current() && result.status !== 'existing') {
          filed.current.set(key, { result, account, server });
          toast.warning(
            translate.current(result.status === 'unpublished' ? 'document.aiMeeting.publishFailed' : 'meetings.savedWithoutOpening')
          );
        }

        meetWindow?.close();
        return;
      }

      filed.current.delete(key);
      reminders.current?.dismiss(event);
      if (meetWindow) meetWindow.location.replace(latest.meetUrl);
      if (result.status === 'created') {
        cancelStart = requestMeetingStart({ workspaceId, userId, documentId: page.documentId });
      }

      if (result.status === 'unpublished') toast.warning(translate.current('document.aiMeeting.publishFailed'));
      await operations.toView(page.viewId, page.rowId);
    } catch (error) {
      cancelStart?.();
      meetWindow?.close();
      if (!signal.aborted) toast.error(getErrorMessage(error, translate.current('document.aiMeeting.launchFailed')));
    } finally {
      if (launchInFlight.current === request) {
        launchInFlight.current = undefined;
        if (!signal.aborted) setLaunching(false);
      }
    }
  };

  return (
    <div className='fixed bottom-5 right-5 z-[1400] flex w-[calc(100vw-2.5rem)] max-w-sm flex-col gap-3'>
      {events.map((event) => (
        <div
          key={calendarReminderKey(event)}
          role='status'
          className='rounded-xl border border-border-primary bg-surface-primary p-4 text-sm text-text-primary shadow-lg'
        >
          <p className='font-medium'>
            {t(event.start <= now ? 'document.aiMeeting.calendarStarted' : 'document.aiMeeting.calendarReminder')}
          </p>
          <p className='my-2 break-words text-xs text-text-secondary'>
            {t(
              event.start <= now ? 'document.aiMeeting.calendarStartedBody' : 'document.aiMeeting.calendarReminderBody',
              { summary: event.summary || t('document.aiMeeting.titleDefault') }
            )}
          </p>
          <div className='flex flex-wrap gap-2'>
            <Button className='rounded-full' disabled={launching || !enabled} onClick={() => void launch(event)}>
              {t('document.aiMeeting.startTranscribing')}
            </Button>
            <Button variant='ghost' disabled={launching} onClick={() => reminders.current?.dismiss(event)}>
              {t('document.aiMeeting.dismiss')}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
