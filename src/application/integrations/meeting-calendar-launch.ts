import { v4 as uuid, v5 as uuidv5, validate } from 'uuid';

import { coordinateMeeting } from '@/application/services/js-services/http/meeting-api';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { abortableDelay, throwIfAborted } from '@/application/utils/shared-request';
import type { AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { isUnsupportedRouteError } from '@/utils/errors';
import { getServerInfoSnapshot } from '@/utils/server-info';

import { type CalendarEvent, calendarReminderKey } from './google-calendar';
import { shouldCoordinateMeeting } from './meeting-coordination';

import type { MeetingPage } from './meeting-history';

type Create = (beforeCreate: () => void, refreshCoordination?: () => Promise<void>) => Promise<MeetingPage>;
type Launch = { status: 'created' | 'existing' | 'unpublished'; page: MeetingPage } | { status: 'busy' };

export async function openCalendarMeeting(
  event: CalendarEvent,
  signal: AbortSignal,
  create: Create,
  operations?: AppOperationsContextType
): Promise<Launch> {
  const account = captureTokenSession();
  const server = getCloudBaseURL();
  const current = () => isTokenSessionCurrent(account) && server === getCloudBaseURL();
  const checkLaunch = () => {
    throwIfAborted(signal);
    if (!current()) throw new Error('Meeting account changed');
  };

  const coordinate = () => coordinateLaunch(event, signal, create, current, checkLaunch);

  if (!operations || !getServerInfoSnapshot().info?.supports_meeting_notes) {
    return coordinate();
  }

  const { resolveOccurrence, publishMeeting } = await import('./meeting-history');

  checkLaunch();
  try {
    const existing = await resolveOccurrence(event, signal);

    checkLaunch();
    if (existing) return { status: 'existing', page: existing };
  } catch (error) {
    // During rolling upgrades an older replica can still serve coordination.
    // A failed lookup on a supported route must never create a second note.
    if (!signal.aborted && isUnsupportedRouteError(error)) return coordinate();
    throw error;
  }

  const launch = await coordinate();

  if (launch.status === 'busy') return launch;
  checkLaunch();
  try {
    const saved = await publishMeeting(operations, event.workspaceId, launch.page, signal);

    checkLaunch();

    const winner = await resolveOccurrence(event, signal, saved.meeting_id);

    checkLaunch();

    if (winner && winner.documentId !== launch.page.documentId) return { status: 'existing', page: winner };
    return winner ? launch : { status: 'unpublished', page: launch.page };
  } catch {
    checkLaunch();
    // The note was committed already. Open it even when indexing failed.
    return { status: 'unpublished', page: launch.page };
  }
}

async function coordinateLaunch(
  event: CalendarEvent,
  signal: AbortSignal,
  create: Create,
  current: () => boolean,
  checkLaunch: () => void
): Promise<Launch> {
  checkLaunch();
  const supported = getServerInfoSnapshot().info?.enable_meeting_coordination !== undefined;
  const coordinate = await shouldCoordinateMeeting(signal);

  checkLaunch();
  if (!coordinate) {
    // A slow destination lookup can outlive the server's explicit off flag
    // while this tab still caches it. Refresh before the last policy check.
    const refreshCoordination = async () => {
      checkLaunch();
      if (await shouldCoordinateMeeting(signal, supported)) throw new Error('Meeting coordination changed');
      checkLaunch();
    };

    const page = await create(() => {
      checkLaunch();
      const { info } = getServerInfoSnapshot();

      if (!info?.enable_meeting || info.ai_enabled === false || info.enable_meeting_coordination) {
        throw new Error('Meeting coordination changed');
      }
    }, refreshCoordination);

    return { status: 'created', page };
  }

  const session = uuid();
  const occurrence_id = calendarReminderKey(event);
  const { workspaceId } = event;
  const cancelReservation = () => {
    if (current()) {
      void coordinateMeeting(workspaceId, session, { action: 'cancel', occurrence_id }).catch(() => undefined);
    }
  };

  // A competing device may still be filing its note. Wait briefly for the page reference.
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await abortableDelay(500, signal);
    checkLaunch();
    const started = Date.now();
    const tick = performance.now();
    // Let the bounded request finish after navigation so a late grant can
    // be returned. A lost response may also have reserved this occurrence.
    const decision = await coordinateMeeting(workspaceId, session, { action: 'reserve', occurrence_id }).catch(
      (error) => {
        cancelReservation();
        throw error;
      }
    );

    if (decision.status === 'busy') continue;
    if (decision.status === 'existing') {
      checkLaunch();
      const { view_id: viewId, document_id: documentId, row_id: rowId } = decision;

      if (
        !validate(viewId) ||
        !validate(documentId) ||
        (rowId === undefined || rowId === null
          ? viewId !== documentId
          : !validate(rowId) || uuidv5('document_id', rowId) !== documentId)
      ) {
        throw new Error('Invalid meeting page reference');
      }

      return { status: 'existing', page: { viewId, documentId, rowId: rowId ?? undefined } };
    }

    if (decision.status !== 'granted' || !decision.ttl_seconds) return { status: 'busy' };

    const duration = Math.min(decision.ttl_seconds, 120) * 1000 - 5000;
    let dispatched = false;
    let page: MeetingPage;

    try {
      checkLaunch();
      page = await create(() => {
        checkLaunch();
        if (Date.now() - started >= duration || performance.now() - tick >= duration) {
          throw new Error('Meeting creation timed out');
        }

        dispatched = true;
      });
    } catch (error) {
      // A network error after dispatch does not prove that the write failed.
      if (!dispatched) cancelReservation();

      throw error;
    }

    // A committed page outlives the component. Finish publishing on the original
    // account with the API's own timeout, even when navigation aborted the UI.
    for (let retry = 0; retry < 2 && current(); retry++) {
      try {
        const published = await coordinateMeeting(workspaceId, session, {
          action: 'publish',
          occurrence_id,
          view_id: page.viewId,
          document_id: page.documentId,
          row_id: page.rowId,
        });

        if (published.status === 'granted') return { status: 'created', page };
        break;
      } catch {
        // A lost response can be retried using the same session.
      }
    }

    return { status: 'unpublished', page };
  }

  return { status: 'busy' };
}
