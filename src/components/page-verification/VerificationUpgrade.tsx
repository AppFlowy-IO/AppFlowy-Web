import { useContext, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import { notify } from '@/components/_shared/notify';
import { useUserWorkspaceInfoOptional } from '@/components/app/app.hooks';
import { useIsOfficialHosted } from '@/components/app/hooks/useServerInfo';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { canManageWorkspaceBilling } from '@/utils/subscription';

import { VerificationSheetContext } from './VerificationPanels';

/** `Workspaces` shows the plan comparison only to those who can manage the billing of the workspace. */
export function useCanUpgrade() {
  const isHosted = useIsOfficialHosted();
  const workspace = useUserWorkspaceInfoOptional()?.selectedWorkspace;
  const user = useCurrentUserOptional();

  return canManageWorkspaceBilling(workspace, user?.uid, isHosted);
}

/** The button that starts the upgrade, or whom to ask for one. */
export function VerificationUpgradeAction({ onUpgrade }: { onUpgrade: () => void }) {
  const { t } = useTranslation();
  const inSheet = useContext(VerificationSheetContext);

  if (!useCanUpgrade()) return <p className='text-sm text-text-primary'>{t('presentationErrors.askOwner')}</p>;
  return (
    <Button size={inSheet ? 'lg' : 'default'} onClick={onUpgrade}>
      {t('sideBar.upgradeToPro')}
    </Button>
  );
}

/**
 * Starts the upgrade once it is mounted. Those who cannot upgrade are told whom to ask.
 *
 * A component and not a hook, so that the badges of a large table do not follow the address.
 */
export function VerificationUpgrade({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const canUpgrade = useCanUpgrade();
  const [, setSearch] = useSearchParams();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (canUpgrade) {
      setSearch((previous) => {
        previous.set('action', 'change_plan');
        return previous;
      });
    } else {
      notify.error(t('presentationErrors.askOwner'));
    }

    onDone();
  }, [canUpgrade, onDone, setSearch, t]);

  return null;
}
