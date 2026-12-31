import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as UpIcon } from '@/assets/icons/arrow_up.svg';
import { ReactComponent as DeleteIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as DuplicateIcon } from '@/assets/icons/duplicate.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import type { useHoverControlsActions } from '@/components/database/components/grid/controls/HoverControls.hooks';
import { useHoverControlsContext } from '@/components/database/components/grid/controls/HoverControlsContext';
import { useGridOptions } from '@/components/database/grid/useGridContext';
import { GridRowMenuContent, type RowMenuAction } from './GridRowMenuContent';

/**
 * The row's menu. Its row mounts it only while it is open, so a closed menu
 * costs nothing; the delete confirm it opens lives with the row's controls,
 * which outlive the menu (W8).
 */
function RowMenu({
  actions: rowActions,
  onClose,
  onDelete,
}: {
  actions: ReturnType<typeof useHoverControlsActions>;
  onClose: () => void;
  /** Asks to delete the row: the row's controls show the confirm. */
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const { rows } = useGridOptions();
  const deleteRowConfirmation = rows?.deleteConfirmation;
  const { onAddRowBelow, onDuplicateRow, onAddRowAbove, addAboveLoading, addBelowLoading, duplicateLoading } =
    rowActions;

  const { showPreventDialog } = useHoverControlsContext();

  const actions = useMemo(
    (): RowMenuAction[] => [
      {
        action: 'insertAbove',
        testId: 'row-menu-insert-above',
        label: t('grid.row.insertRecordAbove'),
        icon: UpIcon,
        loading: addAboveLoading,
        onSelect: () => {
          showPreventDialog(() => {
            void onAddRowAbove();
          });
        },
      },
      {
        action: 'insertBelow',
        testId: 'row-menu-insert-below',
        label: t('grid.row.insertRecordBelow'),
        icon: PlusIcon,
        loading: addBelowLoading,
        onSelect: () => {
          showPreventDialog(() => {
            void onAddRowBelow();
          });
        },
      },
      {
        action: 'duplicate',
        testId: 'row-menu-duplicate',
        label: t('grid.row.duplicate'),
        icon: DuplicateIcon,
        loading: duplicateLoading,
        onSelect: onDuplicateRow,
      },
      {
        action: 'delete',
        testId: 'row-menu-delete',
        label: deleteRowConfirmation?.label ?? t('grid.row.delete'),
        icon: DeleteIcon,
        onSelect: () => {
          onDelete();
          onClose();
        },
      },
    ],
    [
      t,
      deleteRowConfirmation,
      addAboveLoading,
      addBelowLoading,
      duplicateLoading,
      onDuplicateRow,
      showPreventDialog,
      onAddRowAbove,
      onAddRowBelow,
      onClose,
      onDelete,
    ]
  );

  const available = rowActions.canInsert
    ? actions
    : actions.filter(({ action }) => action !== 'insertAbove' && action !== 'insertBelow');

  return <GridRowMenuContent actions={available} onClose={onClose} menu={rows?.menu} />;
}

export default RowMenu;
