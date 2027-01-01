import { useServerInfoState } from './useServerInfo';

/** A failed refresh cannot confirm that the server disabled a live session. */
export function useMeetingAvailability(): boolean | undefined {
  const { info, status } = useServerInfoState();

  if (status === 'loading' || status === 'unavailable') return undefined;
  return info?.enable_meeting === true && info.ai_enabled !== false;
}

/** New meeting actions require a confirmed server opt-in and server-backed AI. */
export function useMeetingEnabled(): boolean {
  return useMeetingAvailability() === true;
}
