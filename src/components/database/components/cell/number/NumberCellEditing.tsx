import React, { forwardRef, memo, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useUpdateCellDispatch } from '@/application/database-yjs/dispatch';
import { NumberFormat } from '@/application/database-yjs/fields/number/number.type';
import { parseNumberInput } from '@/application/database-yjs/fields/number/parse';
import { FieldId } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { useSaveOnRemoval } from '@/components/database/components/cell/useSaveOnRemoval';
import { TextareaAutosize } from '@/components/ui/textarea-autosize';
import { createHotkey, HOT_KEY_NAME } from '@/utils/hotkeys';

function NumberCellEditing ({
  defaultValue,
  format,
  rowId,
  fieldId,
  onExit,
}: {
  /** The plain number, without the signs of its format. */
  defaultValue: string;
  format?: NumberFormat;
  rowId: string;
  fieldId: FieldId;
  onExit?: () => void;
}, ref: React.Ref<HTMLTextAreaElement>) {
  const { t } = useTranslation();
  const onUpdateCell = useUpdateCellDispatch(rowId, fieldId);

  const [inputValue, setInputValue] = useState<string>(defaultValue);
  // The number can change elsewhere while the editor is open. Only what was typed here is saved over it.
  const isTyped = useRef(false);
  const rejectedInput = useRef<string>();

  /** Returns whether the editor is done with what was typed. */
  const save = useCallback((keepInvalidInput: boolean) => {
    if (isTyped.current && inputValue !== defaultValue) {
      const decimal = inputValue.trim() === '' ? '' : parseNumberInput(inputValue, format);

      if (decimal === null) {
        // Enter has already explained an input that is then given up.
        if (keepInvalidInput || rejectedInput.current !== inputValue) {
          notify.error(t('board.numberGrouping.invalidNumber', 'Enter a number. Decimals are allowed.'));
        }

        rejectedInput.current = inputValue;
        if (keepInvalidInput) return false;
      } else {
        void onUpdateCell(decimal);
      }
    }

    isTyped.current = false;
    return true;
  }, [defaultValue, format, inputValue, onUpdateCell, t]);

  const commit = (keepInvalidInput: boolean) => {
    if (save(keepInvalidInput)) onExit?.();
  };

  useSaveOnRemoval(rowId, fieldId, () => save(false));

  return (
    <TextareaAutosize
      ref={ref}
      onMouseDown={e => {
        e.stopPropagation();
      }}
      value={inputValue}
      onChange={e => {
        isTyped.current = e.target.value !== defaultValue;
        setInputValue(e.target.value);
      }}
      onKeyDown={e => {
        if (createHotkey(HOT_KEY_NAME.ENTER)(e.nativeEvent)) {
          e.stopPropagation();
          e.preventDefault();
          commit(true);
        } else if (createHotkey(HOT_KEY_NAME.ESCAPE)(e.nativeEvent)) {
          e.stopPropagation();
          commit(false);
        }
      }}
      onBlur={() => commit(false)}
      data-unsaved={(isTyped.current && inputValue !== defaultValue) || undefined}
      variant={'ghost'}
      size={'sm'}
      className={'w-full px-0 rounded-none'}
    />
  );
}

export default memo(forwardRef(NumberCellEditing));
