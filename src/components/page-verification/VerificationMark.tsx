import { useTranslation } from 'react-i18next';

import { verificationTooltip } from '@/application/page-verification/types';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { useDayFormat } from './useDayFormat';
import { usePageVerification } from './usePageVerification';
import { VerificationStatusIcon } from './VerificationStatusIcon';

/** The status beside the name of a page that is not open. A click opens the page, like one on its name. */
export function VerificationMark({
  targetId,
  workspaceId,
  className,
}: {
  targetId?: string;
  workspaceId?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const formatDay = useDayFormat();
  const { data } = usePageVerification(targetId, workspaceId);

  if (!data?.verification) return null;
  const label = verificationTooltip(data.verification, t, formatDay);

  return (
    <Tooltip delayDuration={500} disableHoverableContent>
      <TooltipTrigger asChild>
        <span
          role='img'
          aria-label={label}
          // It takes less height than a line of text, so that no line grows because of it.
          className={cn('-my-1.5 inline-flex h-6 w-6 shrink-0 items-center justify-center self-center align-middle', className)}
        >
          <VerificationStatusIcon status={data.status} />
        </span>
      </TooltipTrigger>
      <TooltipContent sideOffset={4} className='max-w-xs break-words'>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
