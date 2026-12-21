import { getServerInfo } from '@/application/services/js-services/http/auth-api';
import { throwIfAborted } from '@/application/utils/shared-request';
import { getServerInfoSnapshot } from '@/utils/server-info';

/** For new actions only. An existing owner always finishes on its original lease. */
export async function shouldCoordinateMeeting(signal: AbortSignal, previouslySupported = false): Promise<boolean> {
  const { info } = getServerInfoSnapshot();

  // A failed discovery request is not evidence of an older server.
  if (!info?.enable_meeting || info.ai_enabled === false) throw new Error('Meeting coordination unavailable');
  const cached = info.enable_meeting_coordination;

  // Legacy servers omit the flag. An explicit off can change to active or
  // drain while a tab is asleep, before the normal five-minute refresh.
  if (cached === true) return true;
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

  return latest.enable_meeting_coordination || getServerInfoSnapshot().info?.enable_meeting_coordination === true;
}
