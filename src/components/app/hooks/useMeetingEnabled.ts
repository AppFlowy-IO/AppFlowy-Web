import type { ServerInfoState } from '@/utils/server-info';

import { useServerInfoState } from './useServerInfo';

/** A failed refresh cannot confirm that the server disabled a live session. */
function meetingAvailability({ info, status }: ServerInfoState): boolean | undefined {
  if (status === 'loading' || status === 'unavailable') return undefined;
  return info?.enable_meeting === true && info.ai_enabled !== false;
}

export function useMeetingAvailability(): boolean | undefined {
  return meetingAvailability(useServerInfoState());
}

/** Older servers can transcribe audio without understanding a summary prompt. */
export function useMeetingCapabilities() {
  const state = useServerInfoState();
  const meetingEnabled = meetingAvailability(state) === true;

  return { meetingEnabled, summaryEnabled: meetingEnabled && state.info?.enable_server_prompts === true };
}

/** New meeting actions require a confirmed server opt-in and server-backed AI. */
export function useMeetingEnabled(): boolean {
  return useMeetingAvailability() === true;
}
