import { useTranslation } from 'react-i18next';

import { ReactComponent as CenterPeekIcon } from '@/assets/icons/center_peek.svg';
import { ReactComponent as SidePeekIcon } from '@/assets/icons/side_peek.svg';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

interface Props {
  side: boolean;
  disabled?: boolean;
  onOpen: () => void;
}

export function RowPeekButton({ side, disabled, onOpen }: Props) {
  const { t } = useTranslation();
  const label = t(side ? 'grid.rowPage.openAsSidePeekPanel' : 'grid.rowPage.openAsCenterPeekPanel');

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type='button'
          disabled={disabled}
          size={'icon-sm'}
          variant={'outline'}
          data-testid='row-expand-button'
          aria-label={label}
          className={
            'h-[26px] w-[26px] rounded-[6px] bg-surface-primary text-icon-primary hover:bg-surface-primary-hover focus-visible:ring-2 focus-visible:ring-border-theme-thick'
          }
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
        >
          {side ? <SidePeekIcon aria-hidden className='h-5 w-5' /> : <CenterPeekIcon aria-hidden className='h-5 w-5' />}
        </Button>
      </TooltipTrigger>
      <TooltipContent side='top' className='rounded-lg'>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
