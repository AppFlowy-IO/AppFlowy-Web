import { useCallback, useEffect, useState } from 'react';

import { useDatabaseContext } from '@/application/database-yjs/context';
import { getColorGroupAccess } from '@/application/services/js-services/http/conditional-color-api';
import { retryServerInfo, useServerHostingMode, useServerInfoState } from '@/components/app/hooks/useServerInfo';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { getCloudBaseURL } from '@/utils/cloud-base-url';

export type ColorGroupAccess = 'allowed' | 'free' | 'checking' | 'unavailable';

/** Keep access separate from the rules. A failed plan check must never disable ordinary edits. */
export function useColorGroupAccess(active: boolean) {
  const { workspaceId } = useDatabaseContext();
  const user = useAuthenticatedUserIdOptional();
  const hosting = useServerHostingMode();
  const { status } = useServerInfoState();
  const scope = JSON.stringify([getCloudBaseURL(), user, workspaceId, hosting]);
  const [answer, setAnswer] = useState<{ scope: string; access: ColorGroupAccess }>();
  const [revision, setRevision] = useState(0);
  const revalidate = useCallback(() => setRevision((value) => value + 1), []);
  const refresh = useCallback(() => {
    if (hosting === 'unknown') {
      retryServerInfo();
      return;
    }

    setAnswer(undefined);
    revalidate();
  }, [hosting, revalidate]);

  useEffect(() => {
    if (!active || !workspaceId || hosting !== 'cloud') {
      setAnswer(undefined);
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    const update = (access: ColorGroupAccess) => {
      if (!signal.aborted) setAnswer({ scope, access });
    };

    // A background recheck must not unmount an open picker or a field with unsaved text.
    // Every grouped edit is still authorized independently by the settings endpoint.
    setAnswer((current) =>
      current?.scope === scope && current.access === 'allowed' ? current : { scope, access: 'checking' }
    );
    void getColorGroupAccess(workspaceId, signal).then(
      (allowed) => update(allowed ? 'allowed' : 'free'),
      () => update('unavailable')
    );
    window.addEventListener('focus', revalidate);
    return () => {
      controller.abort();
      window.removeEventListener('focus', revalidate);
    };
  }, [active, hosting, scope, workspaceId, revalidate, revision]);

  function decision(): ColorGroupAccess {
    if (hosting === 'self-hosted') return 'allowed';
    if (hosting === 'unknown') return status === 'loading' ? 'checking' : 'unavailable';
    if (!workspaceId) return 'unavailable';
    return answer?.scope === scope ? answer.access : 'checking';
  }

  return { access: decision(), refresh };
}
