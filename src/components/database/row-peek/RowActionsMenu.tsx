import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { useRowTemplateMenu } from '@/components/database/components/template/RowTemplateMenu';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export function RowActionsMenu({ rowId, children }: { rowId: string; children: ReactNode }) {
  const { t } = useTranslation();
  const template = useRowTemplateMenu(rowId);
  const label = t('grid.rowPage.moreRowActions');

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild ref={template.triggerRef}>
            <Button
              size='icon'
              variant='ghost'
              className='row-peek-icon-button'
              data-testid='row-detail-more-actions'
              aria-label={label}
            >
              <MoreIcon className='h-5 w-5' />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align='end'
        className='row-peek-menu w-60 rounded-xl'
        onCloseAutoFocus={template.onCloseAutoFocus}
      >
        <DropdownMenuGroup>
          {template.item}
          {children}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
