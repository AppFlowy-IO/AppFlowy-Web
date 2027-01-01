import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';

import { useDatabaseContext } from '@/application/database-yjs/context';
import { ReactComponent as ProBadgeIcon } from '@/assets/icons/pro_badge.svg';
import { useUserWorkspaceInfoOptional } from '@/components/app/app.hooks';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { isOfficialHostedServer } from '@/utils/server-info';
import { canManageWorkspaceBilling } from '@/utils/subscription';

import { ruleRowClassName } from './RuleRows';

import type { ColorRules } from './useColorRules';

interface Props {
  rules: ColorRules;
  label: string;
  onSelect: () => void;
  testId: string;
}

function UpgradeAction({ label, testId }: Pick<Props, 'label' | 'testId'>) {
  const { t } = useTranslation();
  const { workspaceId } = useDatabaseContext();
  const workspace = useUserWorkspaceInfoOptional()?.selectedWorkspace;
  const user = useCurrentUserOptional();
  const [search, setSearch] = useSearchParams();
  const upgrade = () => {
    if (!isOfficialHostedServer() || workspaceId !== workspace?.id || search.get('action') === 'change_plan') return;
    if (!canManageWorkspaceBilling(workspace, user?.uid, true)) {
      toast.error(t('grid.conditionalColor.askOwner'), { id: 'color-groups-upgrade' });
      return;
    }

    setSearch((previous) => {
      previous.set('action', 'change_plan');
      return previous;
    });
  };

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={`${label} (${t('grid.conditionalColor.requiresPro')})`}
          className={ruleRowClassName}
          data-testid={testId}
          onClick={upgrade}
          type='button'
        >
          {label}
          <ProBadgeIcon aria-hidden='true' className='ml-auto h-4 w-4 shrink-0' />
        </button>
      </TooltipTrigger>
      <TooltipContent>{t('grid.conditionalColor.proHint')}</TooltipContent>
    </Tooltip>
  );
}

/** Only an explicit denial on official hosting offers an upgrade. */
export function ColorGroupAction({ rules, label, testId, onSelect }: Props) {
  const { t } = useTranslation();

  if (rules.groupAccess === 'free') return <UpgradeAction label={label} testId={testId} />;
  const allowed = rules.groupAccess === 'allowed';
  const pending = rules.groupAccess === 'checking';

  return (
    <button
      className={ruleRowClassName}
      data-testid={testId}
      disabled={pending}
      onClick={allowed ? onSelect : rules.refreshAccess}
      type='button'
    >
      {allowed ? label : t(pending ? 'grid.conditionalColor.checking' : 'grid.conditionalColor.checkFailed')}
    </button>
  );
}
