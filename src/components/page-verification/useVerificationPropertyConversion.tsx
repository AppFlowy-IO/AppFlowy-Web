import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType, useFieldSelector } from '@/application/database-yjs';
import { useSwitchPropertyType } from '@/application/database-yjs/dispatch';
import { useDatabaseVerification } from '@/application/page-verification/database';
import { getVerificationPropertyId, VerificationColumn } from '@/application/page-verification/native';
import { YjsDatabaseKey } from '@/application/types';
import { getWorkspacePlanPolicy } from '@/application/workspace-plan-policy';
import { notify } from '@/components/_shared/notify';
import { PropertyActionConfirm } from '@/components/database/components/property/PropertyActionConfirm';
import { getErrorMessage } from '@/utils/errors';

import { VerificationUpgrade } from './VerificationUpgrade';

/** Changes a property to or from Verification. `convert` resolves to whether the property has changed. */
export function useVerificationPropertyConversion(fieldId: string, onConverted: () => void) {
  const { t } = useTranslation();
  const { state, store, nativeField, readOnly, isColumnCopy, assertEditable, readColumn, releaseRecords } =
    useDatabaseVerification();
  const { field } = useFieldSelector(fieldId);
  const switchType = useSwitchPropertyType();
  const sourceType = Number(field?.get(YjsDatabaseKey.type)) as FieldType;
  const sourcePropertyId = getVerificationPropertyId(field);
  const creating = useRef(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<{
    column: VerificationColumn;
    change: () => Promise<void>;
    close: () => void;
  }>();

  const canChange = !!store && !!state?.can_edit && !readOnly && !!field && !field.get(YjsDatabaseKey.is_primary);

  const convert = async (targetType: FieldType = FieldType.Verification): Promise<boolean> => {
    if (creating.current) return false;
    if (
      !canChange ||
      (targetType === FieldType.Verification && (isColumnCopy || (nativeField && nativeField !== field)))
    ) {
      notify.error(
        t(state && !state.can_edit ? 'grid.verification.editPermissionRequired' : 'grid.verification.conversionError')
      );
      return false;
    }

    // Verification records can be lost, so the person confirms first.
    if (targetType !== FieldType.Verification) {
      const column = readColumn(fieldId);

      if (!column) return false;
      return new Promise((resolve) => {
        setConfirmation({
          column,
          change: async () => {
            // The records are deleted last, when nothing but the change itself is left to do. Loading the rows
            // can take a while, and the menu may be gone by then.
            await switchType(fieldId, targetType, {
              expectedFieldType: sourceType,
              assertEditable: () => assertEditable(true),
              expectedVerificationPropertyId: column.propertyId,
              beforeChange: () => releaseRecords(column),
              undoable: column.keepsRecords,
            });
            onConverted();
            resolve(true);
          },
          close: () => {
            setConfirmation(undefined);
            resolve(false);
          },
        });
      });
    }

    if (getWorkspacePlanPolicy().verificationRequiresUpgrade(state.eligible)) {
      setUpgradeOpen(true);
      return false;
    }

    creating.current = true;
    try {
      assertEditable();
      const property = await store.create();

      assertEditable();
      await switchType(fieldId, targetType, {
        expectedFieldType: sourceType,
        assertEditable,
        expectedVerificationPropertyId: sourceType === FieldType.Verification ? sourcePropertyId : undefined,
        verificationPropertyId: property.id,
      });
      onConverted();
      return true;
    } catch (error) {
      notify.error(getErrorMessage(error, t('grid.verification.conversionError')));
      return false;
    } finally {
      creating.current = false;
    }
  };

  const feedback = (
    <>
      {confirmation && (
        <PropertyActionConfirm
          title={t('grid.verification.conversionTitle')}
          description={t(
            confirmation.column.keepsRecords
              ? 'grid.verification.conversionPropertyOnlyDescription'
              : 'grid.verification.conversionDescription'
          )}
          confirmLabel={t('grid.verification.conversionConfirm')}
          errorFallback={t('grid.verification.conversionError')}
          onConfirm={confirmation.change}
          onClose={confirmation.close}
        />
      )}
      {upgradeOpen && <VerificationUpgrade onDone={() => setUpgradeOpen(false)} />}
    </>
  );

  return { convert, feedback };
}
