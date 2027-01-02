import { useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { DatabaseRowDestination } from '@/application/database-row-destination';
import { useDatabase, useDatabaseContext } from '@/application/database-yjs';
import { YjsDatabaseKey } from '@/application/types';
import { ReactComponent as HelpIcon } from '@/assets/icons/help.svg';
import { useOnline } from '@/components/_shared/hooks/useOnline';
import { notify } from '@/components/_shared/notify';
import { DatabaseDestinationOptions } from '@/components/database/components/database-row/DatabaseDestinationOptions';
import { useRowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import { MeetingRecorderContext } from '@/components/editor/components/blocks/ai-meeting/MeetingRecorderContext';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { GridRowMove } from './grid-row-move';

export default function GridRowMoveDialog({ rowId, onClose }: { rowId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { workspaceId, activeViewId, databaseDoc, loadViewMeta } = useDatabaseContext();
  const databaseId = useDatabase()?.get(YjsDatabaseKey.id) || databaseDoc.guid;
  const peek = useRowPeekLayout();
  const recorder = useContext(MeetingRecorderContext);
  const online = useOnline();
  const [move] = useState(() => new GridRowMove());
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController>();

  useEffect(() => () => pending.current?.abort(), []);

  const select = async (destination: DatabaseRowDestination) => {
    if (pending.current || !loadViewMeta) return;
    const controller = new AbortController();
    const { signal } = controller;

    pending.current = controller;
    setBusy(true);
    try {
      if (peek && !(await peek.prepareNavigation())) return;
      const result = await move.submit(
        { workspaceId, databaseId, rowId, viewId: activeViewId, loadViewMeta },
        destination,
        signal,
        (documentId) => recorder?.getSnapshot().active?.viewId === documentId
      );

      if (signal.aborted || !move.isCurrent()) return;
      const name = destination.name;

      switch (result) {
        case 'moved':
          notify.success(t('grid.row.moveSuccess', { name }));
          break;
        case 'omitted':
          notify.warning(t('grid.row.moveOmitted', { name }));
          break;
        case 'unconfirmed':
          notify.warning(t('grid.row.moveUnconfirmed'));
          break;
        case 'failed':
          notify.error(t('grid.row.moveFailed'));
      }
    } catch {
      if (!signal.aborted && move.isCurrent()) notify.error(t('grid.row.moveFailed'));
    } finally {
      if (!signal.aborted) onClose();
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        size='sm'
        className='flex flex-col overflow-y-auto'
        showCloseButton={!busy}
        data-testid='grid-row-move-dialog'
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          const search = event.target instanceof HTMLElement && event.target.querySelector('input:enabled');

          if (!(search instanceof HTMLInputElement)) return;
          event.preventDefault();
          search.focus();
        }}
      >
        <DialogHeader className='flex-row items-center gap-1.5'>
          <DialogTitle>{t('grid.row.moveTitle')}</DialogTitle>
          <Tooltip delayDuration={500}>
            <TooltipTrigger
              type='button'
              aria-label={t('grid.row.moveWarning')}
              className='cursor-help rounded-full text-text-secondary hover:text-text-primary focus-visible:ring-1 focus-visible:ring-border-theme-thick'
            >
              <HelpIcon aria-hidden='true' className='h-4 w-4' />
            </TooltipTrigger>
            <TooltipContent side='top' sideOffset={6} collisionPadding={8} className='break-words'>
              {t('grid.row.moveWarning')}
            </TooltipContent>
          </Tooltip>
        </DialogHeader>
        <DatabaseDestinationOptions excluding={databaseId} onSelect={select} disabled={busy || !online} />
        {busy && <Progress variant='primary' />}
      </DialogContent>
    </Dialog>
  );
}
