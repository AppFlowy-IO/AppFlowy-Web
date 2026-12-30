import { ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useClearCellsWithFieldDispatch, useDeletePropertyDispatch } from '@/application/database-yjs/dispatch';
import { useDatabaseVerification } from '@/application/page-verification/database';
import { PropertyActionConfirm } from '@/components/database/components/property/PropertyActionConfirm';

/** Mount only while open: the confirmation owns the column and the generation shown to the user. */
export function PropertyMutationConfirm({
  fieldId,
  kind,
  onClose,
  children,
}: {
  fieldId: string;
  kind: 'delete' | 'clear';
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const verification = useDatabaseVerification();
  const deleteProperty = useDeletePropertyDispatch();
  const clearCells = useClearCellsWithFieldDispatch();
  const [{ column, action }] = useState(() => {
    const column = verification.readColumn(fieldId);

    if (!column) return { action: () => (kind === 'delete' ? deleteProperty(fieldId) : clearCells(fieldId)) };
    return { column, action: () => (kind === 'delete' ? verification.remove(column) : verification.clear(column)) };
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const deleting = kind === 'delete';
  const description = column
    ? deleting
      ? column.keepsRecords
        ? t('grid.verification.deletePropertyOnlyDescription', {
            defaultValue: 'Only this property will be deleted. All pages keep their verification.',
          })
        : t('grid.verification.deletePropertyDescription', {
            defaultValue:
              'Deleting this property removes verification, verifier details, and expiration dates from every row in this database. Your rows and other properties remain.',
          })
      : t('grid.verification.clearPropertyDescription', {
          defaultValue:
            'Remove verification from all pages in this database? The property and its settings will remain.',
        })
    : t(deleting ? 'grid.field.deleteFieldPromptMessage' : 'grid.field.clearFieldPromptMessage');

  return (
    <PropertyActionConfirm
      open
      onClose={onClose}
      title={t(deleting ? 'grid.field.delete' : 'grid.field.clear')}
      description={description}
      confirmLabel={t(deleting ? 'button.delete' : 'button.clear')}
      pending={pending}
      error={error}
      onConfirm={() => {
        if (pending) return;
        setPending(true);
        setError('');
        void Promise.resolve()
          .then(action)
          .then(onClose)
          .catch((cause: unknown) => {
            setError(
              cause instanceof Error
                ? cause.message
                : t('grid.verification.updateFailed', { defaultValue: 'Could not update Verification.' })
            );
          })
          .finally(() => setPending(false));
      }}
    >
      {children}
    </PropertyActionConfirm>
  );
}
