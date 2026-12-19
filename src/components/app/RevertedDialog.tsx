import Dialog from '@mui/material/Dialog';
import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import type { PageRestoreReason } from '@/application/services/js-services/http/collab-api';
import { ReactComponent as RestoreIcon } from '@/assets/icons/restore.svg';
import { Button } from '@/components/ui/button';

const messages = {
  database: ['versionHistory.databaseRestoredTitle', 'versionHistory.databaseRestoredDescription'],
  history: ['versionHistory.revertedDialogTitle', 'versionHistory.revertedDialogDescription'],
  repair: ['versionHistory.repairedDialogTitle', 'versionHistory.repairedDialogDescription'],
  unknown: ['versionHistory.updatedDialogTitle', 'versionHistory.updatedDialogDescription'],
} as const;

interface RevertedDialogProps {
  open: boolean;
  onDismiss: () => void;
  kind?: PageRestoreReason | 'database';
}

export function RevertedDialog({ open, onDismiss, kind = 'unknown' }: RevertedDialogProps) {
  const { t } = useTranslation();
  const [title, description] = messages[kind];
  const titleId = useId();
  const descriptionId = useId();
  const confirmRef = useRef<HTMLButtonElement>(null);

  return (
    // Row editors, history and page modals share MUI's focus manager. Joining
    // that stack lets the notice take focus without per-editor exceptions.
    <Dialog
      open={open}
      onClose={onDismiss}
      onFocus={(event) => {
        const confirm = confirmRef.current;
        const target: Node = event.target;

        // A restore can remount an interrupted editor that autofocuses after this
        // notice opens. The focus trap then returns focus to its frame, not to
        // the acknowledgement, so forward it to keep Enter dismissing the notice.
        if (confirm && target !== confirm && target.contains(confirm)) confirm.focus();
      }}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      maxWidth={false}
      PaperProps={{
        'data-testid': 'reverted-dialog',
        className: 'w-[400px] rounded-500 border border-border-primary bg-surface-primary px-5 py-4 shadow-dialog',
      }}
    >
      <div className='mb-3 flex items-center gap-2'>
        <RestoreIcon className='h-5 w-5 shrink-0 text-text-tertiary' />
        <h2 id={titleId} className='text-base font-bold'>
          {t(title)}
        </h2>
      </div>
      <p id={descriptionId} className='text-sm font-normal text-text-primary'>
        {t(description)}
      </p>
      <div className='mt-5 flex justify-end'>
        <Button ref={confirmRef} autoFocus data-testid='reverted-dialog-confirm' onClick={onDismiss}>
          {t('versionHistory.revertedDismiss')}
        </Button>
      </div>
    </Dialog>
  );
}
