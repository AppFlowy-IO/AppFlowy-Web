import { ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { notify } from '@/components/_shared/notify';
import { stopRepeatedPress, useOpeningPress } from '@/components/page-verification/useDoublePressGuard';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { getErrorMessage } from '@/utils/errors';

/** Asks before an action that removes data. It stays open until the action is done and shows its error. */
export function PropertyActionConfirm({
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  errorFallback,
  container,
  children,
}: {
  onClose: () => void;
  onConfirm: () => unknown;
  title: string;
  description: string;
  confirmLabel: string;
  errorFallback: string;
  /** Set when it is asked in a dialog that keeps the focus to itself. */
  container?: HTMLElement | null;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const isOpeningPress = useOpeningPress();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const confirm = async () => {
    setPending(true);
    setError('');
    try {
      await onConfirm();
      onClose();
    } catch (cause) {
      const message = getErrorMessage(cause, errorFallback);

      // The action goes on when the place that asked for it is gone, for example with its property.
      if (!mounted.current) return notify.error(message);
      setError(message);
      setPending(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
    >
      <DialogContent
        size='sm'
        container={container}
        closeLabel={t('button.close')}
        showCloseButton={!pending}
        aria-busy={pending}
        onCloseAutoFocus={(event) => event.preventDefault()}
        // Nobody has read the question yet.
        onClickCapture={(event) => {
          if (event.detail && isOpeningPress(event)) event.stopPropagation();
        }}
        onPointerDownOutside={(event) => {
          if (isOpeningPress(event.detail.originalEvent)) event.preventDefault();
        }}
        onKeyDownCapture={stopRepeatedPress}
      >
        <DialogHeader>
          <DialogTitle className='pr-8'>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        {error && (
          <p role='alert' className='text-sm text-text-error [overflow-wrap:anywhere]'>
            {error}
          </p>
        )}
        <DialogFooter>
          <Button autoFocus variant='outline' disabled={pending} onClick={onClose}>
            {t('button.cancel')}
          </Button>
          <Button variant='destructive' loading={pending} onClick={() => void confirm()}>
            {pending && <Progress variant='inherit' className='absolute' />}
            <span className={cn(pending && 'opacity-0')}>{confirmLabel}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
