import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';

import { useUserWorkspaceInfoOptional } from '@/components/app/app.hooks';
import { useIsOfficialHosted } from '@/components/app/hooks/useServerInfo';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { canManageWorkspaceBilling } from '@/utils/subscription';

/**
 * Starts the upgrade once it is mounted. `Workspaces` shows the plan comparison only to those who
 * can manage the billing of the workspace; everybody else is told that an upgrade is needed.
 *
 * A component and not a hook, so that the badges of a large table do not follow the address.
 */
export function VerificationUpgrade({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const isHosted = useIsOfficialHosted();
  const workspace = useUserWorkspaceInfoOptional()?.selectedWorkspace;
  const user = useCurrentUserOptional();
  const [, setSearch] = useSearchParams();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (canManageWorkspaceBilling(workspace, user?.uid, isHosted)) {
      setSearch((previous) => {
        previous.set('action', 'change_plan');
        return previous;
      });
    } else {
      toast.error(t('billingLimits.workspaceProRequired'));
    }

    onDone();
  }, [isHosted, onDone, setSearch, t, user?.uid, workspace]);

  return null;
}
