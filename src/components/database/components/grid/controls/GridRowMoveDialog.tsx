import { useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { DatabaseRowDestination } from '@/application/database-row-destination';
import { useDatabase, useDatabaseContext } from '@/application/database-yjs';
import { YjsDatabaseKey } from '@/application/types';
import { useOnline } from '@/components/_shared/hooks/useOnline';
import { notify } from '@/components/_shared/notify';
import { DatabaseDestinationOptions } from '@/components/database/components/database-row/DatabaseDestinationOptions';
import { useRowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import { MeetingRecorderContext } from '@/components/editor/components/blocks/ai-meeting/MeetingRecorderContext';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';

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
      <DialogContent size='sm' showCloseButton={!busy} data-testid='grid-row-move-dialog'>
        <DialogHeader>
          <DialogTitle>{t('grid.row.moveTitle')}</DialogTitle>
          <DialogDescription>{t('grid.row.moveWarning')}</DialogDescription>
        </DialogHeader>
        <DatabaseDestinationOptions excluding={databaseId} onSelect={select} disabled={busy || !online} />
        {busy && <Progress variant='primary' />}
      </DialogContent>
    </Dialog>
  );
}
