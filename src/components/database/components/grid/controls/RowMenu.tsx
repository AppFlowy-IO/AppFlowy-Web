import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as UpIcon } from '@/assets/icons/arrow_up.svg';
import { ReactComponent as DeleteIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as DuplicateIcon } from '@/assets/icons/duplicate.svg';
import { ReactComponent as MoveToIcon } from '@/assets/icons/move_to.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import type { useHoverControlsActions } from '@/components/database/components/grid/controls/HoverControls.hooks';
import { useHoverControlsContext } from '@/components/database/components/grid/controls/HoverControlsContext';
import { useGridOptions } from '@/components/database/grid/useGridContext';

import { GridRowMenuContent, type RowMenuAction } from './GridRowMenuContent';
import { useGridRowMove } from './GridRowMoveProvider';

/**
 * The row's menu. Its row mounts it only while it is open, so a closed menu
 * costs nothing; the delete confirm it opens lives with the row's controls,
 * which outlive the menu (W8).
 */
function RowMenu({
  rowId,
  actions: rowActions,
  onClose,
  onDelete,
}: {
  rowId: string;
  actions: ReturnType<typeof useHoverControlsActions>;
  onClose: () => void;
  /** Asks to delete the row: the row's controls show the confirm. */
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const move = useGridRowMove();
  const { rows } = useGridOptions();
  const deleteRowConfirmation = rows?.deleteConfirmation;
  const { onAddRowBelow, onDuplicateRow, onAddRowAbove, addAboveLoading, addBelowLoading, duplicateLoading } =
    rowActions;

  const { showPreventDialog } = useHoverControlsContext();

  const actions = useMemo(
    (): RowMenuAction[] => [
      {
        action: 'insertAbove',
        visible: rowActions.canInsert,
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
        visible: rowActions.canInsert,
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
        action: 'moveTo',
        visible: !!move,
        testId: 'row-menu-move-to',
        label: t('disclosureAction.moveTo'),
        icon: MoveToIcon,
        onSelect: () => move?.(rowId),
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
      rowActions.canInsert,
      move,
      rowId,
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

  return <GridRowMenuContent actions={actions} onClose={onClose} menu={rows?.menu} />;
}

export default RowMenu;
