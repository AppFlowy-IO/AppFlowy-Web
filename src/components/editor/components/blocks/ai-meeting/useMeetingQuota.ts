import { useCallback, useContext } from 'react';
import { useTranslation } from 'react-i18next';

import { canUpgradeTranscriptionToPro } from '@/application/integrations/transcription-usage';
import { SubscriptionPlan } from '@/application/types';
import { AuthInternalContext } from '@/components/app/contexts/AuthInternalContext';
import { useIsOfficialHosted } from '@/components/app/hooks/useServerInfo';
import { useSubscriptionPlan } from '@/components/app/hooks/useSubscriptionPlan';
import { useEditorContext } from '@/components/editor/EditorContext';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { canManageWorkspaceBilling } from '@/utils/subscription';

export function useMeetingQuota(workspaceId: string, needsMoreMinutes: boolean) {
  const { t } = useTranslation();
  const { getSubscriptions } = useEditorContext();
  const hosted = useIsOfficialHosted();
  const workspace = useContext(AuthInternalContext)?.userWorkspaceInfo?.selectedWorkspace;
  const user = useCurrentUserOptional();

  // AI Max grants the Pro allowance for transcription only. Keep this result
  // out of the cache used for unrelated workspace features.
  const getMeetingSubscriptions = useCallback(async () => {
    const subscriptions = await getSubscriptions?.();

    if (!subscriptions) throw new Error('Workspace subscription details are unavailable');
    return subscriptions.map((subscription) =>
      subscription.plan === SubscriptionPlan.AIMax ? { ...subscription, plan: SubscriptionPlan.Pro } : subscription
    );
  }, [getSubscriptions]);
  const { activeSubscriptionPlan } = useSubscriptionPlan(getSubscriptions ? getMeetingSubscriptions : undefined, {
    cacheKey: `meeting-quota:${workspaceId}`,
    enabled: needsMoreMinutes && hosted,
  });

  if (!needsMoreMinutes || !getSubscriptions || !canUpgradeTranscriptionToPro(hosted, activeSubscriptionPlan)) {
    return { canUpgrade: false, freeLimitMessage: undefined };
  }

  // The editor can still belong to the previous workspace during navigation.
  const canUpgrade = workspace?.id === workspaceId && canManageWorkspaceBilling(workspace, user?.uid, hosted);
  const freeLimitMessage = canUpgrade
    ? t('document.aiMeeting.import.limitFree')
    : t('billingLimits.freeTranscriptionLimit', {
        defaultValue:
          'This workspace has reached its free transcription limit. Ask the workspace owner to upgrade to Pro for more transcription time.',
      });

  return { canUpgrade, freeLimitMessage };
}
