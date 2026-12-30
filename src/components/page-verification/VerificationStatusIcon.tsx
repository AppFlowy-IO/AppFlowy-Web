import { useTranslation } from 'react-i18next';

import { VerificationStatus } from '@/application/page-verification/types';
import { ReactComponent as ExpiredIcon } from '@/assets/icons/verification_expired.svg';
import { ReactComponent as VerifiedIcon } from '@/assets/icons/verified.svg';
import { ReactComponent as UnverifiedIcon } from '@/assets/icons/verify.svg';
import { cn } from '@/lib/utils';

const statuses = {
  unverified: { Icon: UnverifiedIcon, color: 'text-icon-tertiary', label: 'grid.verification.statusUnverified' },
  verified: { Icon: VerifiedIcon, color: 'text-icon-info-thick', label: 'grid.verification.statusVerified' },
  expired: { Icon: ExpiredIcon, color: 'text-icon-warning-thick', label: 'grid.verification.statusExpired' },
} as const;

/** Each status has its own shape, so that it also reads without the colour. */
export function VerificationStatusIcon({ status, className }: { status: VerificationStatus; className?: string }) {
  const { Icon, color } = statuses[status];

  return <Icon aria-hidden='true' className={cn('h-5 w-5 shrink-0', color, className)} />;
}

/** A status with its name, for group titles and filter values. */
export function VerificationStatusLabel({ status }: { status: VerificationStatus }) {
  const { t } = useTranslation();

  return (
    <span className='flex min-w-0 items-center gap-2'>
      <VerificationStatusIcon status={status} />
      <span className='truncate'>{t(statuses[status].label)}</span>
    </span>
  );
}
