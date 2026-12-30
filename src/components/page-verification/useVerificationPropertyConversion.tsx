import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { FieldType, useFieldSelector } from '@/application/database-yjs';
import { useSwitchPropertyType } from '@/application/database-yjs/dispatch';
import { useDatabaseVerification } from '@/application/page-verification/database';
import { getVerificationPropertyId, VerificationColumn } from '@/application/page-verification/native';
import { YjsDatabaseKey } from '@/application/types';
import { getWorkspacePlanPolicy } from '@/application/workspace-plan-policy';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import { VerificationUpgrade } from './VerificationUpgrade';

export function useVerificationPropertyConversion(fieldId: string, onConverted: () => void) {
  const { t } = useTranslation();
  const { state, store, nativeField, readOnly, isColumnCopy, assertEditable, readColumn, releaseRecords } =
    useDatabaseVerification();
  const { field } = useFieldSelector(fieldId);
  const switchType = useSwitchPropertyType();
  const sourceType = Number(field?.get(YjsDatabaseKey.type)) as FieldType;
  const sourcePropertyId = getVerificationPropertyId(field);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Kept while the dialog closes, so that its text does not change on the way out.
  const [confirmedColumn, setConfirmedColumn] = useState<VerificationColumn>();
  const confirmation = useRef<((confirmed: boolean) => void) | undefined>();

  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      confirmation.current?.(false);
    };
  }, []);
  const confirmConversion = (confirmed: boolean) => {
    setConfirmOpen(false);
    confirmation.current?.(confirmed);
    confirmation.current = undefined;
  };

  const canChange = !!store && !!state?.can_edit && !readOnly && !!field && !field.get(YjsDatabaseKey.is_primary);

  const convert = async (targetType: FieldType = FieldType.Verification): Promise<boolean> => {
    if (!canChange || pending) return false;
    if (targetType === FieldType.Verification && (isColumnCopy || (nativeField && nativeField !== field))) return false;
    if (targetType === FieldType.Verification && getWorkspacePlanPolicy().verificationRequiresUpgrade(state.eligible)) {
      setUpgradeOpen(true);
      return false;
    }

    setPending(true);
    setError('');
    try {
      assertEditable();
      if (sourceType === FieldType.Verification && targetType !== FieldType.Verification) {
        const column = readColumn(fieldId);

        if (!column) return false;
        const confirmed = await new Promise<boolean>((resolve) => {
          confirmation.current = resolve;
          setConfirmedColumn(column);
          setConfirmOpen(true);
        });

        if (!confirmed) return false;
        // The records are deleted last, when nothing but the change itself is left to do. Loading the rows can
        // take a while, and the menu goes away as soon as the user scrolls or opens another view.
        await switchType(fieldId, targetType, {
          expectedFieldType: sourceType,
          assertEditable: () => assertEditable(true),
          expectedVerificationPropertyId: column.propertyId,
          beforeChange: () => releaseRecords(column),
          undoable: column.keepsRecords,
        });
      } else if (targetType === FieldType.Verification) {
        const property = await store.create();

        assertEditable();
        await switchType(fieldId, targetType, {
          expectedFieldType: sourceType,
          assertEditable,
          expectedVerificationPropertyId: sourceType === FieldType.Verification ? sourcePropertyId : undefined,
          verificationPropertyId: property.id,
        });
      } else {
        await switchType(fieldId, targetType, { expectedFieldType: sourceType, assertEditable });
      }

      onConverted();
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : t('grid.verification.conversionError');

      if (mounted.current) setError(message);
      else toast.error(message);
      return false;
    } finally {
      setPending(false);
    }
  };

  const feedback = (
    <>
      <Dialog open={confirmOpen} onOpenChange={(open) => !open && confirmConversion(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('grid.verification.conversionTitle')}</DialogTitle>
          </DialogHeader>
          <DialogDescription>
            {t(
              confirmedColumn?.keepsRecords
                ? 'grid.verification.conversionPropertyOnlyDescription'
                : 'grid.verification.conversionDescription'
            )}
          </DialogDescription>
          <DialogFooter>
            <Button variant='outline' onClick={() => confirmConversion(false)}>
              {t('button.cancel')}
            </Button>
            <Button onClick={() => confirmConversion(true)}>{t('grid.verification.conversionConfirm')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!error} onOpenChange={(open) => !open && setError('')}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('grid.verification.conversionErrorTitle')}</DialogTitle>
          </DialogHeader>
          <DialogDescription role='alert'>{error}</DialogDescription>
          <DialogFooter>
            <Button onClick={() => setError('')}>{t('button.close')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {upgradeOpen && <VerificationUpgrade onDone={() => setUpgradeOpen(false)} />}
    </>
  );

  return { convert, pending, feedback };
}
