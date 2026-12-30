import { useTranslation } from 'react-i18next';

import { useDatabaseContext } from '@/application/database-yjs';
import { ReactComponent as InfoIcon } from '@/assets/icons/info.svg';
import { cn } from '@/lib/utils';

/** In place of the groups of a view when none of their statuses could be read. The toolbar stays. */
export function VerificationGroupsUnavailable() {
  const { t } = useTranslation();
  const { isDashboardWidget } = useDatabaseContext();

  return (
    <div
      className={cn(
        'flex w-full flex-col items-center gap-2 text-center',
        isDashboardWidget ? 'h-full min-h-0 flex-1 justify-center' : 'px-6 py-12'
      )}
      data-testid='verification-groups-unavailable'
      role='status'
    >
      <InfoIcon aria-hidden='true' className='h-5 w-5 text-icon-tertiary' />
      <span className='text-sm text-text-secondary'>{t('grid.verification.unavailable')}</span>
    </div>
  );
}
