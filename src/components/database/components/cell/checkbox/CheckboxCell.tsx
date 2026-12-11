import { useEffect, useRef } from 'react';

import { CellProps, CheckboxCell as CheckboxCellType } from '@/application/database-yjs/cell.type';
import { useUpdateCellDispatch } from '@/application/database-yjs/dispatch';
import { getChecked } from '@/application/database-yjs/fields/checkbox/utils';
import { CheckboxIndicator } from '@/components/ui/checkbox-indicator';
import { cn } from '@/lib/utils';

export function CheckboxCell({
  cell,
  style,
  fieldId,
  rowId,
  readOnly,
  editing,
  setEditing,
}: CellProps<CheckboxCellType>) {
  const onUpdateCell = useUpdateCellDispatch(rowId, fieldId);
  const checked = getChecked(cell?.data);
  const checkedRef = useRef<boolean>(checked);

  useEffect(() => {
    checkedRef.current = checked;
  }, [checked]);

  useEffect(() => {
    if (readOnly) return;
    if (editing) {
      if (checkedRef.current) {
        void onUpdateCell('No');
      } else {
        void onUpdateCell('Yes');
      }

      setEditing?.(false);
    }
  }, [editing, onUpdateCell, setEditing, readOnly]);
  return (
    <div
      style={style}
      data-testid={`checkbox-cell-${rowId}-${fieldId}`}
      data-checked={checked}
      className={cn('relative flex h-full w-full text-lg text-text-action', readOnly ? '' : 'cursor-pointer')}
    >
      <CheckboxIndicator checked={checked} />
    </div>
  );
}
