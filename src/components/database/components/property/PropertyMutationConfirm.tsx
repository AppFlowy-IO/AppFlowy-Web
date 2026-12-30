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
  const deleting = kind === 'delete';
  const description = column
    ? t(
        !deleting
          ? 'grid.verification.clearPropertyDescription'
          : column.keepsRecords
          ? 'grid.verification.deletePropertyOnlyDescription'
          : 'grid.verification.deletePropertyDescription'
      )
    : t(deleting ? 'grid.field.deleteFieldPromptMessage' : 'grid.field.clearFieldPromptMessage');

  return (
    <PropertyActionConfirm
      onClose={onClose}
      onConfirm={action}
      title={
        column
          ? t(deleting ? 'grid.verification.deleteTitle' : 'grid.verification.clearTitle')
          : t(deleting ? 'grid.field.delete' : 'grid.field.clear')
      }
      description={description}
      confirmLabel={t(deleting ? 'button.delete' : 'button.clear')}
      errorFallback={t(column ? 'grid.verification.updateFailed' : 'grid.verification.conversionError')}
    >
      {children}
    </PropertyActionConfirm>
  );
}
