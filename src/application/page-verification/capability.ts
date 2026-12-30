import { useSyncExternalStore } from 'react';

import { getLastServerInfo, getServerInfoSnapshot, subscribeToServerInfo } from '@/utils/server-info';

/** False once the server has said that it does not know verification. It is not asked about it then. */
function mayKnowVerification(): boolean {
  const { status, info = getLastServerInfo() } = getServerInfoSnapshot();

  return status !== 'unsupported' && (info === undefined || info.enable_page_verification === true);
}

export function useMayKnowVerification(): boolean {
  return useSyncExternalStore(subscribeToServerInfo, mayKnowVerification, () => false);
}
