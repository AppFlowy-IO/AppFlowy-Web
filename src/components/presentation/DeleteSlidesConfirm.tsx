import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';

import { deletionProblem } from './slide-history';

/** After this time, a click is not the second one of a double click any more. */
const DOUBLE_CLICK_MS = 500;

interface Props {
  title: string;
  date: string;
  /** The dialog around the list. */
  container?: Element | null;
  /** Deletes the slides and closes this question. */
  onDelete: () => Promise<void>;
  onClose: () => void;
  onCloseAutoFocus: () => void;
}

/** Asks before a version is deleted from the history. A failure stays here, with its reason. */
export default function DeleteSlidesConfirm({ title, date, container, onDelete, onClose, onCloseAutoFocus }: Props) {
  const { t } = useTranslation();
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState('');
  const button = useRef<HTMLButtonElement>(null);
  const [clickable, setClickable] = useState(false);

  useEffect(() => {
    // The pointer is still where the menu was, and "Delete" can open right below it. After a double click in the menu,
    // the second click must not answer or close this question.
    const timer = window.setTimeout(() => setClickable(true), DOUBLE_CLICK_MS);

    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    // The disabled button loses the focus. The dialog behind this question would take it, and close with the next Escape.
    if (deleting) button.current?.closest<HTMLElement>('[role="dialog"]')?.focus();
    else if (problem) button.current?.focus();
  }, [deleting, problem]);

  async function confirm() {
    setDeleting(true);
    setProblem('');
    try {
      await onDelete();
    } catch (error) {
      setProblem(deletionProblem(error));
      setDeleting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !deleting && onClose()}>
      <DialogContent
        size='sm'
        container={container}
        className='ps-delete-slides z-[1500] overflow-y-auto'
        overlayClassName='z-[1500]'
        closeLabel={t('button.close')}
        showCloseButton={!deleting}
        aria-busy={deleting}
        style={clickable ? undefined : { pointerEvents: 'none' }}
        onPointerDownOutside={(event) => {
          if (!clickable) event.preventDefault();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{t('presentation.history.deleteTitle')}</DialogTitle>
          <DialogDescription className='[overflow-wrap:anywhere]'>
            {t('presentation.history.deleteText', { title, date, interpolation: { escapeValue: false } })}
          </DialogDescription>
        </DialogHeader>
        {problem && <p role='alert' className='text-sm text-text-error'>{problem}</p>}
        <DialogFooter>
          <Button variant='outline' disabled={deleting} onClick={onClose}>{t('button.cancel')}</Button>
          <Button ref={button} variant='destructive' loading={deleting} onClick={() => void confirm()}>
            {deleting && <Progress variant='inherit' />}
            {t('button.delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
