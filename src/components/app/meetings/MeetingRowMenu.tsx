import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as DeleteIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as DragIcon } from '@/assets/icons/drag.svg';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export function MeetingRowMenu({ busy, onMoveToTrash }: { busy: boolean; onMoveToTrash: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip disableHoverableContent>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type='button'
              size='icon-sm'
              variant='ghost'
              disabled={busy}
              aria-label={t('tooltip.openMenu')}
              className={cn(
                'absolute left-0 text-icon-secondary focus-visible:ring-1 focus-visible:ring-fill-theme-thick',
                !open && '[@media(hover:hover)]:opacity-0 group-focus-within/meeting:opacity-100 group-hover/meeting:opacity-100'
              )}
            >
              <DragIcon aria-hidden='true' className='h-5 w-5' />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        {!open && <TooltipContent>{t('tooltip.openMenu')}</TooltipContent>}
      </Tooltip>
      {open && (
        <DropdownMenuContent side='bottom' align='start' sideOffset={4}>
          <DropdownMenuItem variant='destructive' disabled={busy} onSelect={onMoveToTrash}>
            <DeleteIcon className='h-5 w-5' />
            {t('meetings.moveToTrash')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  );
}
