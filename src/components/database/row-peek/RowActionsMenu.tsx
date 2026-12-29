import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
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

const CloseMenuContext = createContext<(() => void) | null>(null);

/** For an entry that shows its dialog in front of the open menu, and closes both together. */
export const useCloseRowActionsMenu = () => useContext(CloseMenuContext);

/**
 * `reader` stands in for the menu on a read-only page. An open menu stays, with the dialog in front of it: the page is
 * read-only for a moment each time somebody's permissions change.
 */
export function RowActionsMenu({ rowId, reader, children }: { rowId: string; reader?: ReactNode; children: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const template = useRowTemplateMenu(rowId);
  const label = t('grid.rowPage.moreRowActions');

  if (reader && !open) return <>{reader}</>;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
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
          <CloseMenuContext.Provider value={close}>{children}</CloseMenuContext.Provider>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
