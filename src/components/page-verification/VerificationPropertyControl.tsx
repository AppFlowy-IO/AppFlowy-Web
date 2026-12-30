import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useDatabaseVerification } from '@/application/page-verification/database';
import { getWorkspacePlanPolicy } from '@/application/workspace-plan-policy';
import { ReactComponent as VerifyIcon } from '@/assets/icons/verify.svg';
import { useServerHostingMode } from '@/components/app/hooks/useServerInfo';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { getErrorMessage } from '@/utils/errors';

import { useCanUpgrade, VerificationUpgrade } from './VerificationUpgrade';

const OpenSetupContext = createContext<(() => void) | null>(null);

/** Holds the setup dialog. It outlives the menu that opens it, so it belongs to the database. */
export function VerificationSetupHost({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const openSetup = useCallback(() => setOpen(true), []);
  const onClose = useCallback(() => setOpen(false), []);

  return (
    <OpenSetupContext.Provider value={openSetup}>
      {children}
      {open && <VerificationSetup onClose={onClose} />}
    </OpenSetupContext.Provider>
  );
}

/** Setup, reconnecting and retry only. A connected property is a row of the list like any other. */
export function VerificationPropertyControl() {
  const { t } = useTranslation();
  const { state, store, nativeField, fieldId, isColumnCopy } = useDatabaseVerification();
  const openSetup = useContext(OpenSetupContext);

  if (fieldId || isColumnCopy || !openSetup || !store || !(state || nativeField)) return null;

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem data-testid='verification-setup' onSelect={openSetup}>
        <VerifyIcon aria-hidden='true' />
        {!nativeField
          ? t('grid.verification.addProperty')
          : state
          ? t('grid.verification.reconnect')
          : t('grid.field.verificationFieldName')}
        {!state && <span className='ml-auto text-xs text-text-tertiary'>{t('button.tryAgain')}</span>}
      </DropdownMenuItem>
    </>
  );
}

function VerificationSetup({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { state, store, nativeField, fieldId, create, readOnly } = useDatabaseVerification();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const locked = !!state && (!state.can_edit || readOnly);
  const planPolicy = getWorkspacePlanPolicy(useServerHostingMode());
  const upgrade = !!state && planPolicy.verificationRequiresUpgrade(state.eligible);
  const canUpgrade = useCanUpgrade();
  const name = t('grid.field.verificationFieldName');
  const [title, description, action] = !state
    ? [name, t('grid.verification.unavailable'), t('button.tryAgain')]
    : locked
    ? [name, t('grid.verification.editPermissionRequired')]
    : upgrade
    ? [
        t('grid.verification.upgradeTitle'),
        t('grid.verification.upgradePageDescription'),
        canUpgrade ? t('grid.verification.upgrade') : undefined,
      ]
    : nativeField
    ? [t('grid.verification.reconnect'), t('grid.verification.reconnectDescription'), t('grid.verification.reconnect')]
    : [
        t('grid.verification.addProperty'),
        // The records of an earlier column come back with the property.
        t(state.property ? 'grid.verification.addPropertyAgainDescription' : 'grid.verification.addPropertyDescription'),
        t('grid.verification.addProperty'),
      ];

  // The connection can also come back by itself.
  useEffect(() => {
    if (fieldId) onClose();
  }, [fieldId, onClose]);

  const run = async () => {
    setPending(true);
    setError('');
    try {
      await (state ? create() : store?.refresh());
      onClose();
    } catch (cause) {
      setError(getErrorMessage(cause, t('grid.verification.updateFailed')));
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
      <DialogContent size='sm' closeLabel={t('button.close')} showCloseButton={!pending} aria-busy={pending}>
        <DialogHeader>
          <DialogTitle className='pr-8'>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
          {upgrade && !canUpgrade && <p className='text-sm text-text-primary'>{t('presentationErrors.askOwner')}</p>}
        </DialogHeader>
        {error && (
          <p role='alert' className='text-sm text-text-error [overflow-wrap:anywhere]'>
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant='outline' disabled={pending} onClick={onClose}>
            {t(action ? 'button.cancel' : 'button.close')}
          </Button>
          {action && (
            <Button autoFocus loading={pending} onClick={() => (upgrade ? setUpgradeOpen(true) : void run())}>
              {pending && <Progress variant='inherit' className='absolute' />}
              <span className={cn(pending && 'opacity-0')}>{action}</span>
            </Button>
          )}
        </DialogFooter>
        {upgradeOpen && <VerificationUpgrade onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
