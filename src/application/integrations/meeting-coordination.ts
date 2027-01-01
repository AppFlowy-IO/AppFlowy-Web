import { getServerInfo } from '@/application/services/js-services/http/auth-api';
import { throwIfAborted } from '@/application/utils/shared-request';
import { getServerInfoSnapshot } from '@/utils/server-info';

/** For new actions only. An existing owner always finishes on its original lease. */
export async function shouldCoordinateMeeting(
  signal: AbortSignal,
  previouslySupported = false,
  purpose: 'session' | 'calendar-note' = 'session'
): Promise<boolean> {
  const { info } = getServerInfoSnapshot();

  // A failed discovery request is not evidence of an older server.
  if (!info?.enable_meeting || info.ai_enabled === false) throw new Error('Meeting coordination unavailable');
  const cached = info.enable_meeting_coordination;

  // Current Cloud always coordinates. A cached false can survive a server
  // upgrade, so refresh it before taking the legacy path. Older Grid servers
  // also support calendar reservations independently of recording leases.
  if (cached === true || (purpose === 'calendar-note' && info.supports_meeting_grid === true)) return true;
  if (cached === undefined && !previouslySupported) return false;
  const latest = await getServerInfo(signal);

  throwIfAborted(signal);
  if (
    latest.enable_meeting !== true ||
    latest.ai_enabled === false ||
    typeof latest.enable_meeting_coordination !== 'boolean'
  ) {
    throw new Error('Meeting coordination unavailable');
  }

  const current = getServerInfoSnapshot().info;

  return (
    latest.enable_meeting_coordination ||
    current?.enable_meeting_coordination === true ||
    (purpose === 'calendar-note' && (latest.supports_meeting_grid === true || current?.supports_meeting_grid === true))
  );
}
